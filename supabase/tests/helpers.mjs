// Stand-ins for the parts Supabase provides, and small helpers shared by the database tests.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

export const HOST = "00000000-0000-0000-0000-0000000000aa";
export const STUBS = `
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
  -- Stand-in for the http extension: Cloudflare says yes to tokens starting "person".
  create schema extensions;
  create type extensions.http_response as (status int, content text);
  create function extensions.http_post(uri varchar, body varchar, ctype varchar)
  returns extensions.http_response language plpgsql as $$
  declare j jsonb := body::jsonb;
  begin
    if current_setting('test.cloudflare', true) = 'down' then raise exception 'timed out'; end if;
    if j ->> 'secret' like 'bad%' then return row(200, '{"success":false,"error-codes":["invalid-input-secret"]}')::extensions.http_response; end if;
    if j ->> 'response' like 'person%' then return row(200, '{"success":true}')::extensions.http_response; end if;
    return row(200, '{"success":false,"error-codes":["invalid-input-response"]}')::extensions.http_response;
  end $$;
`;

export const BASE = ["0001_init.sql", "0002_guest_uploads.sql", "0003_host_panel.sql", "0004_release_early.sql"];
export const migrate = async (db, files) => {
  for (const f of files) await db.exec(readFileSync(new URL(`../migrations/${f}`, import.meta.url), "utf8"));
};
// The earlier tests cover the guest functions with screening switched off.
export async function setup({ screening = false } = {}) {
  const db = new PGlite();
  await db.exec(STUBS);
  await migrate(db, [...BASE, "0005_screening.sql"]);
  if (!screening) await db.exec("alter table public.events alter column screening set default false");
  // Tests join with a fixed venue code.
  await db.exec("alter table public.events alter column join_code set default 'venue'");
  return db;
}

export async function addEvent(db, slug, startsAtSql, hours, extra = "") {
  await db.exec(`set test.uid = '${HOST}';
    insert into public.events (slug, title, event_date, starts_at, duration_hours, status ${extra ? ", " + extra.split("=")[0] : ""})
    values ('${slug}', 'A & F', (${startsAtSql})::date, ${startsAtSql}, ${hours}, 'live' ${extra ? ", " + extra.split("=")[1] : ""});`);
  const r = await db.query(`select id from public.events where slug = $1`, [slug]);
  return r.rows[0].id;
}

export const device = (n) => `device-token-${n}-`.padEnd(32, "x");
export const asAnon = async (db, fn) => { await db.exec("set role anon"); try { return await fn(); } finally { await db.exec("reset role"); } };
export const rejects = (p, code) => assert.rejects(p, (e) => { assert.match(e.message, new RegExp(code)); return true; });
