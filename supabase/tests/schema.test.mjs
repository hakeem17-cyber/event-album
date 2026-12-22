// Runs the migrations against an in-memory Postgres (PGlite) with small stand-ins
// for the parts Supabase provides, then exercises the guest functions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const HOST = "00000000-0000-0000-0000-0000000000aa";
const STUBS = `
  create role anon; create role authenticated;
  create schema auth;
  create table auth.users (id uuid primary key);
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated;
  create schema storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create table storage.objects (id uuid default gen_random_uuid(), bucket_id text, name text);
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated;
  grant insert on storage.objects to anon, authenticated;
  insert into auth.users values ('${HOST}');
`;

async function setup() {
  const db = new PGlite();
  await db.exec(STUBS);
  for (const f of ["0001_init.sql", "0002_guest_uploads.sql", "0003_host_panel.sql", "0004_release_early.sql"]) {
    await db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
  }
  return db;
}

async function addEvent(db, slug, startsAtSql, hours, extra = "") {
  await db.exec(`set test.uid = '${HOST}';
    insert into public.events (slug, title, event_date, starts_at, duration_hours, status ${extra ? ", " + extra.split("=")[0] : ""})
    values ('${slug}', 'A & F', (${startsAtSql})::date, ${startsAtSql}, ${hours}, 'live' ${extra ? ", " + extra.split("=")[1] : ""});`);
  const r = await db.query(`select id from public.events where slug = $1`, [slug]);
  return r.rows[0].id;
}

const device = (n) => `device-token-${n}-`.padEnd(32, "x");
const asAnon = async (db, fn) => { await db.exec("set role anon"); try { return await fn(); } finally { await db.exec("reset role"); } };
const rejects = (p, code) => assert.rejects(p, (e) => { assert.match(e.message, new RegExp(code)); return true; });

test("guests cannot read or write tables directly", async () => {
  const db = await setup();
  await addEvent(db, "evt", "now()", 3);
  await asAnon(db, async () => {
    await assert.rejects(db.query("select * from public.events"));
    await assert.rejects(db.query("select * from public.media"));
    await assert.rejects(db.query("insert into public.wishes (event_id, guest_id) values (gen_random_uuid(), gen_random_uuid())"));
    const pub = await db.query("select * from public.event_public");
    assert.equal(pub.rows.length, 1);
    assert.equal("host_token" in pub.rows[0], false);
  });
});

test("media allowance and upload paths", async () => {
  const db = await setup();
  const eventId = await addEvent(db, "evt", "now()", 3, "media_limit=2");
  await asAnon(db, async () => {
    const g = (await db.query("select public.guest_join('evt', $1, ' Nadia ') as id", [device(1)])).rows[0].id;
    const key = (n) => `${eventId}/${g}/${n}.jpg`;
    await db.query("select public.guest_add_media('evt', $1, 'photo', $2, null, 2000, 1500, null)", [device(1), key(1)]);
    await db.query("select public.guest_add_media('evt', $1, 'video', $2, null, 1080, 1920, 12.5)", [device(1), key(2)]);
    await rejects(db.query("select public.guest_add_media('evt', $1, 'photo', $2, null, 10, 10, null)", [device(1), key(3)]), "EA_LIMIT");
    await rejects(db.query("select public.guest_add_media('evt', $1, 'photo', 'someone/else/x.jpg', null, 10, 10, null)", [device(1)]), "EA_BAD");
    await rejects(db.query("select public.guest_add_media('evt', $1, 'photo', $2, null, 10, 10, null)", [device(9), key(4)]), "EA_NO_GUEST");
    const state = (await db.query("select public.guest_state('evt', $1) as s", [device(1)])).rows[0].s;
    assert.equal(state.name, "Nadia");
    assert.equal(state.media.length, 2);
    const shown = await db.query("select kind, display_name from public.media_public where slug = 'evt' order by created_at");
    assert.deepEqual(shown.rows.map((r) => r.kind), ["photo", "video"]);
    // storage policy: own folder only
    await db.query("insert into storage.objects (bucket_id, name) values ('media', $1)", [key(5)]);
    await assert.rejects(db.query("insert into storage.objects (bucket_id, name) values ('media', $1)", [`${eventId}/${eventId}/x.jpg`]));
    await assert.rejects(db.query("insert into storage.objects (bucket_id, name) values ('other', $1)", [key(6)]));
  });
});

test("video length limit", async () => {
  const db = await setup();
  const eventId = await addEvent(db, "evt", "now()", 3);
  await asAnon(db, async () => {
    const g = (await db.query("select public.guest_join('evt', $1, 'A') as id", [device(1)])).rows[0].id;
    await rejects(db.query("select public.guest_add_media('evt', $1, 'video', $2, null, 100, 100, 45)", [device(1), `${eventId}/${g}/v.mp4`]), "EA_TOO_LONG");
  });
});

test("wishes: one per guest, hourly slots, hidden frees a slot", async () => {
  const db = await setup();
  // 3-hour event with 6 wishes, started 10 minutes ago: 2 slots open now.
  const eventId = await addEvent(db, "evt", "now() - interval '10 minutes'", 3, "wish_limit=6");
  const join = (n) => db.query("select public.guest_join('evt', $1, $2) as id", [device(n), `Guest ${n}`]);
  const wish = (n, body = "Congrats") => db.query("select public.guest_add_wish('evt', $1, $2, null, null, null, null, null)", [device(n), body]);
  await asAnon(db, async () => {
    for (const n of [1, 2, 3]) await join(n);
    await wish(1);
    await rejects(wish(1), "EA_WISH_EXISTS");
    await wish(2);
    await rejects(wish(3), "EA_WISH_WAIT");
    const s = (await db.query("select public.event_wish_state('evt') as s")).rows[0].s;
    assert.equal(Number(s.taken), 2);
    assert.equal(s.released, 2);
    await rejects(wish(3, "x".repeat(281)), "EA_TOO_LONG");
  });
  await db.exec(`set test.uid = '${HOST}'; update public.wishes set hidden = true where guest_id = (select id from public.guests where device_token = '${device(1)}');`);
  await asAnon(db, async () => {
    await wish(3);
    const shown = await db.query("select display_name from public.wishes_public where slug = 'evt' order by created_at");
    assert.deepEqual(shown.rows.map((r) => r.display_name), ["Guest 2", "Guest 3"]);
    // a video wish carries its media and does not use the gallery allowance
    await join(4);
  });
  await db.exec(`update public.events set starts_at = now() - interval '2 hours 5 minutes' where slug = 'evt'`);
  await asAnon(db, async () => {
    const g4 = (await db.query("select id from public.event_public")).rows.length; assert.equal(g4, 1);
    const gid = (await db.query("select public.guest_join('evt', $1, 'Guest 4') as id", [device(4)])).rows[0].id;
    await db.query("select public.guest_add_wish('evt', $1, '', $2, null, 1080, 1920, 28)", [device(4), `${eventId}/${gid}/w.mp4`]);
    await rejects(db.query("select public.guest_add_wish('evt', $1, '', $2, null, 1080, 1920, 40)", [device(3), `${eventId}/${gid}/w2.mp4`]), "EA_");
    const w = await db.query("select storage_key, duration_seconds from public.wishes_public where display_name = 'Guest 4'");
    assert.equal(w.rows.length, 1);
    assert.equal(Number(w.rows[0].duration_seconds), 28);
    const gallery = await db.query("select count(*)::int as n from public.media_public");
    assert.equal(gallery.rows[0].n, 0);
  });
});

test("nothing is accepted before the start or for a draft", async () => {
  const db = await setup();
  await addEvent(db, "soon", "now() + interval '2 hours'", 3);
  await db.exec(`set test.uid = '${HOST}'; insert into public.events (slug, title, event_date, starts_at, duration_hours) values ('draft', 'D', now()::date, now(), 3);`);
  await asAnon(db, async () => {
    await db.query("select public.guest_join('soon', $1, 'A')", [device(1)]);
    await rejects(db.query("select public.guest_add_wish('soon', $1, 'hi', null, null, null, null, null)", [device(1)]), "EA_WISH_WAIT");
    await rejects(db.query("select public.guest_join('draft', $1, 'A')", [device(1)]), "EA_NOT_LIVE");
  });
});

test("word filter holds wishes and video words for the host", async () => {
  const db = await setup();
  // In the last hour, so every slot is open whatever time of day the test runs.
  const eventId = await addEvent(db, "evt", "now() - interval '2 hours 10 minutes'", 3);
  let gid;
  await asAnon(db, async () => {
    for (const n of [1, 2, 3]) await db.query("select public.guest_join('evt', $1, $2)", [device(n), `Guest ${n}`]);
    await db.query("select public.guest_add_wish('evt', $1, 'Congrats you two, so happy!', null, null, null, null, null)", [device(1)]);
    await db.query("select public.guest_add_wish('evt', $1, 'What the FUCK, congrats', null, null, null, null, null)", [device(2)]);
    await db.query("select public.guest_add_wish('evt', $1, 'Classic wedding, sialkot biryani please', null, null, null, null, null)", [device(3)]);
    const shown = await db.query("select display_name from public.wishes_public order by created_at");
    assert.deepEqual(shown.rows.map((r) => r.display_name), ["Guest 1", "Guest 3"]);
    gid = (await db.query("select public.guest_join('evt', $1, 'Guest 1') as id", [device(1)])).rows[0].id;
    await db.query("select public.guest_add_media('evt', $1, 'video', $2, null, 1920, 1080, 10)", [device(1), `${eventId}/${gid}/v.mp4`]);
    await assert.rejects(db.query("select public.has_profanity('x')"));
  });
  const held = await db.query("select flagged, hidden from public.wishes where flagged");
  assert.equal(held.rows.length, 1);
  assert.equal(held.rows[0].hidden, true);
  // The host, signed in, writes the words for the video.
  await db.exec(`set test.uid = '${HOST}'; set role authenticated;`);
  await db.query("update public.media set transcript = 'Selamat pengantin baru' where kind = 'video'");
  assert.equal((await db.query("select hidden from public.media where kind = 'video'")).rows[0].hidden, false);
  await db.query("update public.media set transcript = 'you bastard, congrats' where kind = 'video'");
  const m = (await db.query("select hidden, flagged from public.media where kind = 'video'")).rows[0];
  assert.deepEqual([m.hidden, m.flagged], [true, true]);
  // Hiding and restoring is the host's call.
  await db.query("update public.wishes set hidden = false where flagged");
  await db.exec("reset role");
  await asAnon(db, async () => {
    assert.equal((await db.query("select count(*)::int as n from public.wishes_public")).rows[0].n, 3);
    assert.equal((await db.query("select count(*)::int as n from public.media_public")).rows[0].n, 0);
    assert.ok("transcript_cues" in (await db.query("select * from public.wishes_public limit 1")).rows[0]);
  });
});

test("another host cannot see or change this host's event", async () => {
  const db = await setup();
  await addEvent(db, "evt", "now()", 3);
  const other = "00000000-0000-0000-0000-0000000000bb";
  await db.exec(`insert into auth.users values ('${other}'); set test.uid = '${other}'; set role authenticated;`);
  assert.equal((await db.query("select count(*)::int as n from public.events")).rows[0].n, 0);
  const r = await db.query("update public.events set title = 'x' where slug = 'evt'");
  assert.equal(r.affectedRows, 0);
  await db.exec("reset role");
});

test("the host can open the next batch of wish slots early", async () => {
  const db = await setup();
  await addEvent(db, "evt", "now()", 3);
  const released = async () => (await db.query(
    "select public.wish_slots_released(e, now()) as n from public.events e where slug = 'evt'")).rows[0].n;
  assert.equal(await released(), 10);
  // Guests cannot open slots.
  await asAnon(db, () => assert.rejects(db.query("select public.host_release_slots('evt')")));
  // Another signed-in host cannot either: the event is not theirs.
  await db.exec("set role authenticated; set test.uid = '00000000-0000-0000-0000-0000000000bb'");
  await rejects(db.query("select public.host_release_slots('evt')"), "EA_BAD");
  // The owner can, one batch at a time, up to the limit.
  await db.exec(`set test.uid = '${HOST}'`);
  assert.equal((await db.query("select public.host_release_slots('evt') as n")).rows[0].n, 20);
  assert.equal((await db.query("select public.host_release_slots('evt') as n")).rows[0].n, 30);
  assert.equal((await db.query("select public.host_release_slots('evt') as n")).rows[0].n, 30);
  await db.exec("reset role");
  assert.equal(await released(), 30);
});

test("early slots never pass the wish limit or reopen a closed event", async () => {
  const db = await setup();
  await addEvent(db, "evt", "now()", 3);
  await db.exec("update public.events set early_slots = 20, wish_limit = 12 where slug = 'evt'");
  const at = async (sql) => (await db.query(
    `select public.wish_slots_released(e, ${sql}) as n from public.events e where slug = 'evt'`)).rows[0].n;
  assert.equal(await at("now()"), 12);
  assert.equal(await at("now() + interval '3 days'"), 0);
});
