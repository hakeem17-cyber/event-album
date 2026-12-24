// Screening, approval, blocking, the venue code and the bot check (migration 0005).
import { test } from "node:test";
import assert from "node:assert/strict";
import { HOST, addEvent, asAnon, device, migrate, rejects, setup, BASE, STUBS } from "./helpers.mjs";
import { PGlite } from "@electric-sql/pglite";

const OTHER = "00000000-0000-0000-0000-0000000000bb";
const asHost = async (db, fn, uid = HOST) => {
  await db.exec(`set test.uid = '${uid}'; set role authenticated`);
  try { return await fn(); } finally { await db.exec("reset role"); }
};
const count = async (db, view) => asAnon(db, async () => (await db.query(`select count(*)::int as n from public.${view}`)).rows[0].n);
const join = async (db, n, extra = {}) => (await asAnon(db, () => db.query(
  "select public.guest_join('evt', $1, $2, $3, $4) as id",
  [device(n), extra.name ?? `Guest ${n}`, "code" in extra ? extra.code : "venue", extra.token ?? null]))).rows[0].id;
const photo = (db, n, eventId, guestId, file) => asAnon(db, () => db.query(
  "select public.guest_add_media('evt', $1, 'photo', $2, null, 800, 600, null) as id", [device(n), `${eventId}/${guestId}/${file}.jpg`]));
const wish = (db, n, body) => asAnon(db, () => db.query(
  "select public.guest_add_wish('evt', $1, $2, null, null, null, null, null)", [device(n), body]));
const state = async (db, n) => (await asAnon(db, () => db.query("select public.guest_state('evt', $1) as s", [device(n)]))).rows[0].s;
const pass = (db, id) => asHost(db, () => db.query("update public.media set screen_status = 'passed' where id = $1 and screen_status = 'pending'", [id]));

async function live() {
  const db = await setup({ screening: true });
  const eventId = await addEvent(db, "evt", "now() - interval '2 hours 10 minutes'", 3);
  return { db, eventId };
}

test("a new guest's items wait for the check and for the host once", async () => {
  const { db, eventId } = await live();
  const g = await join(db, 1);
  const first = (await photo(db, 1, eventId, g, "a")).rows[0].id;
  await wish(db, 1, "Congrats!");
  assert.equal(await count(db, "media_public"), 0);
  assert.equal(await count(db, "wishes_public"), 0);
  await pass(db, first);
  assert.equal(await count(db, "media_public"), 0, "checked but the guest is not approved yet");
  assert.equal((await state(db, 1)).media[0].waiting, true);
  await asHost(db, () => db.query("select public.host_set_guest($1, 'approved')", [g]));
  assert.equal(await count(db, "media_public"), 1);
  assert.equal(await count(db, "wishes_public"), 1);
  // Later items show as soon as they pass, without the host.
  const second = (await photo(db, 1, eventId, g, "b")).rows[0].id;
  assert.equal(await count(db, "media_public"), 1);
  await pass(db, second);
  assert.equal(await count(db, "media_public"), 2);
  assert.deepEqual((await state(db, 1)).media.map((m) => m.waiting), [false, false]);
});

test("guests cannot approve or check themselves", async () => {
  const { db, eventId } = await live();
  const g = await join(db, 1);
  await photo(db, 1, eventId, g, "a");
  await asAnon(db, async () => {
    await assert.rejects(db.query("update public.media set screen_status = 'passed'"));
    await assert.rejects(db.query("update public.guests set status = 'approved'"));
    await assert.rejects(db.query("select public.host_set_guest($1, 'approved')", [g]));
    await assert.rejects(db.query("select * from public.bot_check"));
    await assert.rejects(db.query("select public.host_set_bot_check('1x00000000000000000000AA', 'secretsecretsecret')"));
    await assert.rejects(db.query("select public.turnstile_verify('a', 'b')"));
    const pub = (await db.query("select * from public.event_public")).rows[0];
    assert.equal("join_code" in pub, false);
  });
  await db.exec(`insert into auth.users values ('${OTHER}')`);
  await asHost(db, () => rejects(db.query("select public.host_set_guest($1, 'approved')", [g]), "EA_BAD"), OTHER);
  await asHost(db, () => rejects(db.query("select public.host_set_bot_check('1x00000000000000000000AA', 'secretsecretsecret')"), "EA_BAD"), OTHER);
});

test("blocking hides everything and stops more uploads", async () => {
  const { db, eventId } = await live();
  const g = await join(db, 1);
  await asHost(db, () => db.query("select public.host_set_guest($1, 'approved')", [g]));
  const m = (await photo(db, 1, eventId, g, "a")).rows[0].id;
  await pass(db, m);
  await wish(db, 1, "Hello");
  assert.equal(await count(db, "media_public"), 1);
  await asHost(db, () => db.query("select public.host_set_guest($1, 'blocked')", [g]));
  assert.equal(await count(db, "media_public"), 0);
  assert.equal(await count(db, "wishes_public"), 0);
  await rejects(photo(db, 1, eventId, g, "b"), "EA_BLOCKED");
  await rejects(join(db, 1), "EA_BLOCKED");
  await asAnon(db, () => assert.rejects(
    db.query("insert into storage.objects (bucket_id, name) values ('media', $1)", [`${eventId}/${g}/c.jpg`])));
  assert.equal((await state(db, 1)).status, "blocked");
});

test("one guest folder cannot be filled without end", async () => {
  const { db, eventId } = await live();
  await db.exec("update public.events set media_limit = 1");
  const g = await join(db, 1);
  await asAnon(db, async () => {
    for (let i = 0; i < 14; i++) await db.query("insert into storage.objects (bucket_id, name) values ('media', $1)", [`${eventId}/${g}/${i}.jpg`]);
    await assert.rejects(db.query("insert into storage.objects (bucket_id, name) values ('media', $1)", [`${eventId}/${g}/x.jpg`]));
  });
});

test("joining needs the venue code, and records where from", async () => {
  const { db } = await live();
  await rejects(join(db, 1, { code: null }), "EA_CODE");
  await rejects(join(db, 1, { code: "wrong" }), "EA_CODE");
  const req = (await asAnon(db, () => db.query("select public.join_requirements('evt', 'venue') as r"))).rows[0].r;
  assert.deepEqual(req, { code_ok: true, site_key: null });
  await db.exec(`set request.headers = '{"x-forwarded-for":"203.0.113.7, 10.0.0.1","user-agent":"TestPhone/1.0"}'`);
  await join(db, 1);
  const row = (await db.query("select ip, user_agent, status from public.guests")).rows[0];
  assert.deepEqual(row, { ip: "203.0.113.7", user_agent: "TestPhone/1.0", status: "waiting" });
  // Someone already in does not need the code again.
  await join(db, 1, { code: null });
});

test("the bot check is enforced in the database", async () => {
  const { db } = await live();
  const site = "1x00000000000000000000AA";
  await asHost(db, async () => {
    await rejects(db.query("select public.host_set_bot_check('short', 'x')"), "EA_KEYS");
    await rejects(db.query("select public.host_set_bot_check($1, 'bad-secret-000000000')", [site]), "EA_SECRET");
    assert.equal((await db.query("select public.host_set_bot_check($1, 'good-secret-00000000') as r", [site])).rows[0].r, "on");
    const info = (await db.query("select public.host_bot_check() as r")).rows[0].r;
    assert.deepEqual(info, { site_key: site });
  });
  await rejects(join(db, 1), "EA_BOT");
  await rejects(join(db, 1, { token: "robot" }), "EA_BOT");
  await db.exec("set test.cloudflare = 'down'");
  await rejects(join(db, 1, { token: "person-1" }), "EA_BOT_DOWN");
  await db.exec("set test.cloudflare = ''");
  await join(db, 1, { token: "person-1" });
  await join(db, 1, { code: null }); // no second check for a guest already in
  await asHost(db, () => db.query("select public.host_set_bot_check('', '')"));
  await join(db, 2);
});

test("listed and disguised words are held, ordinary ones are not", async () => {
  const { db } = await live();
  const flags = async (t) => (await db.query("select public.has_profanity($1) as f", [t])).rows[0].f;
  for (const bad of ["f*ck this", "F**K", "sh1t", "fuuuuck", "f u c k you", "f.u.c.k", "b!tch", "p0rn", "a**hole", "asssshole", "you BABI", "$lut", "knn!"]) {
    assert.equal(await flags(bad), true, bad);
  }
  for (const fine of ["Congratulations to you both!", "Classic wedding", "Sialkot biryani", "*hugs* so happy", "Table 5 1 and 3",
    "I am so glad", "Wishing you a lifetime of love!!!", "Selamat pengantin baru", "Dickens fans unite", "Soooo beautiful", "See you at 7pm"]) {
    assert.equal(await flags(fine), false, fine);
  }
});

test("the host's own words and rude names are refused or held", async () => {
  const { db } = await live();
  await db.exec("update public.events set blocked_words = 'Banana Man, ex-boyfriend\n傻瓜'");
  await join(db, 1);
  await join(db, 2);
  await join(db, 3);
  await wish(db, 1, "Regards from the banana man");
  await wish(db, 2, "你这个傻瓜啊");
  await wish(db, 3, "So lovely");
  const held = (await db.query("select count(*)::int as n from public.wishes where hidden and flagged")).rows[0].n;
  assert.equal(held, 2);
  await rejects(join(db, 4, { name: "sh1t head" }), "EA_NAME_WORDS");
  await rejects(join(db, 1, { name: "Banana Man" }), "EA_NAME_WORDS");
});

test("a held video wish gives back its slot, and words in videos are held", async () => {
  const { db, eventId } = await live();
  const g = await join(db, 1);
  await asAnon(db, () => db.query("select public.guest_add_wish('evt', $1, '', $2, null, 1080, 1920, 12)", [device(1), `${eventId}/${g}/w.mp4`]));
  await asHost(db, () => db.query("update public.media set screen_status = 'held', hidden = true, flagged = true, screen_note = 'x'"));
  assert.equal((await db.query("select hidden from public.wishes")).rows[0].hidden, true);
  const g2 = await join(db, 2);
  const m = (await asAnon(db, () => db.query("select public.guest_add_media('evt', $1, 'video', $2, null, 100, 100, 5) as id", [device(2), `${eventId}/${g2}/v.mp4`]))).rows[0].id;
  await asHost(db, () => db.query("update public.media set transcript = 'you b1tch' where id = $1", [m]));
  await pass(db, m); // a later pass does not undo the hold
  const row = (await db.query("select screen_status, hidden, screen_note from public.media where id = $1", [m])).rows[0];
  assert.deepEqual(row, { screen_status: "held", hidden: true, screen_note: "Words said in the video" });
});

test("switching screening off shows items at once but not held ones", async () => {
  const { db, eventId } = await live();
  const g = await join(db, 1);
  await photo(db, 1, eventId, g, "a");
  const bad = (await photo(db, 1, eventId, g, "b")).rows[0].id;
  await asHost(db, async () => {
    await db.query("update public.media set screen_status = 'held', hidden = true where id = $1", [bad]);
    await db.query("update public.events set screening = false");
  });
  assert.equal(await count(db, "media_public"), 1);
});

test("what was already on screen stays there after the update", async () => {
  const db = new PGlite();
  await db.exec(STUBS);
  await migrate(db, BASE);
  const eventId = await addEvent(db, "evt", "now()", 3);
  const g = (await asAnon(db, () => db.query("select public.guest_join('evt', $1, 'Old') as id", [device(1)]))).rows[0].id;
  await photo(db, 1, eventId, g, "a");
  await migrate(db, ["0005_screening.sql"]);
  assert.equal(await count(db, "media_public"), 1);
  const code = (await db.query("select join_code from public.events")).rows[0].join_code;
  assert.match(code, /^[0-9a-f]{10}$/);
});
