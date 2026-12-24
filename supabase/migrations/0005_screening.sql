-- Event album: screening, guest approval, blocking, the venue code and the bot check.
-- Run once in the Supabase SQL editor, after 0004_release_early.sql.

-- Lets the database ask Cloudflare whether a guest is a person.
do $$ begin
  create extension if not exists http with schema extensions;
exception when others then
  raise notice 'The http extension could not be added: %', sqlerrm;
end $$;

-- Per event: whether items are checked before they show, the host's own blocked
-- words, and the code carried by the venue QR link.
alter table public.events
  add column screening boolean not null default true,
  add column blocked_words text not null default '' check (char_length(blocked_words) <= 2000),
  add column join_code text not null default substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);

-- Guests wait for the host once. Those already here stay approved.
alter table public.guests
  add column status text not null default 'approved' check (status in ('waiting', 'approved', 'blocked')),
  add column ip text,
  add column user_agent text;
alter table public.guests alter column status set default 'waiting';

-- New photos and videos start unchecked. What is already on screen stays there.
alter table public.media
  add column screen_status text not null default 'passed' check (screen_status in ('pending', 'passed', 'held')),
  add column screen_note text check (char_length(screen_note) <= 200);
alter table public.media alter column screen_status set default 'pending';

-- Words -----------------------------------------------------------------------

-- Whether the text holds one of the words, including common disguises:
-- digits for letters, stretched letters, spaced-out letters and stars.
create function public.text_has_words(p_text text, p_words text[])
returns boolean language plpgsql immutable set search_path = public as $$
declare base text; leet text; joined text; v text; w text;
begin
  base := lower(coalesce(p_text, ''));
  if base = '' then return false; end if;
  leet := regexp_replace(translate(base, '013457@$', 'oieastas'), '!(?=[a-z])', 'i', 'g');
  joined := regexp_replace(leet, '\m(\w)\M[ ._-]+(?=\w\M)', '\1', 'g');
  foreach w in array coalesce(p_words, '{}'::text[]) loop
    foreach v in array array[base, leet, joined,
                             regexp_replace(joined, '(\w)\1{2,}', '\1', 'g'),
                             regexp_replace(joined, '(\w)\1{2,}', '\1\1', 'g')] loop
      if w ~ '^[a-z0-9 ]+$' then
        if v ~ ('\m' || w || '\M') then return true; end if;
      elsif position(w in v) > 0 then
        return true;
      end if;
    end loop;
  end loop;
  return exists (
    select 1
    from regexp_split_to_table(base, '[^a-z0-9*]+') t, unnest(coalesce(p_words, '{}'::text[])) x
    where t ~ '^[a-z].*\*' and char_length(replace(t, '*', '')) >= 2
      and char_length(t) = char_length(x) and x like replace(t, '*', '_'));
end $$;

create or replace function public.has_profanity(p_text text)
returns boolean language sql immutable set search_path = public as $$
  select public.text_has_words(p_text, array[
    'fuck', 'fucking', 'fucked', 'fucker', 'motherfucker', 'fuk', 'fck', 'fcuk', 'shit', 'shitty', 'bullshit',
    'bitch', 'bitches', 'asshole', 'bastard', 'cunt', 'dick', 'pussy', 'slut', 'whore', 'wanker',
    'porn', 'porno', 'nudes',
    'babi', 'sial', 'pukimak', 'puki', 'kimak', 'lancau', 'cibai', 'pantat', 'pepek', 'butoh', 'anjing',
    'bangsat', 'celaka', 'haramjadah', 'kanina', 'knn', 'ccb'
  ])
$$;

-- The standard list plus this event's own words.
create function public.event_flags(p_event uuid, p_text text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.has_profanity(p_text) or public.text_has_words(p_text, array(
    select w from (
      select btrim(regexp_replace(lower(x), '[^[:alnum:] ]', '', 'g')) as w
      from public.events e, regexp_split_to_table(e.blocked_words, '[,\n]+') x
      where e.id = p_event) s
    where w <> ''))
$$;

create or replace function public.hold_flagged_wish()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.event_flags(new.event_id, new.body) then
    new.hidden := true;
    new.flagged := true;
  end if;
  return new;
end $$;

create or replace function public.hold_flagged_words()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.transcript is distinct from old.transcript and public.event_flags(new.event_id, new.transcript) then
    new.hidden := true;
    new.flagged := true;
    new.screen_status := 'held';
    new.screen_note := 'Words said in the video';
  end if;
  return new;
end $$;

-- A held video wish gives its slot back.
create function public.hold_wish_of_video()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  update public.wishes set hidden = true, flagged = true where media_id = new.id;
  return null;
end $$;

create trigger hold_wish_of_video after update on public.media
  for each row when (new.is_wish and new.screen_status = 'held' and old.screen_status is distinct from 'held')
  execute function public.hold_wish_of_video();

-- Bot check -------------------------------------------------------------------

-- The two Cloudflare Turnstile keys. No row means the check is off.
-- Nobody can read this table through the API; the secret never leaves the database
-- except to Cloudflare.
create table public.bot_check (
  id boolean primary key default true check (id),
  site_key text not null,
  secret text not null
);
alter table public.bot_check enable row level security;
revoke all on public.bot_check from public, anon, authenticated;

-- Cloudflare's answer, or null when it could not be asked.
create function public.turnstile_verify(p_secret text, p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_content text;
begin
  begin
    perform extensions.http_set_curlopt('CURLOPT_TIMEOUT_MS', '2500');
  exception when others then null;
  end;
  select r.content into v_content from extensions.http_post(
    'https://challenges.cloudflare.com/turnstile/v0/siteverify',
    json_build_object('secret', p_secret, 'response', p_token)::text,
    'application/json') r;
  return v_content::jsonb;
exception when others then
  return null;
end $$;

create function public.host_set_bot_check(p_site text, p_secret text)
returns text language plpgsql security definer set search_path = public as $$
declare v_site text := btrim(coalesce(p_site, '')); v_secret text := btrim(coalesce(p_secret, '')); v jsonb;
begin
  if not exists (select 1 from public.events where owner_id = auth.uid()) then raise exception 'EA_BAD'; end if;
  if v_site = '' and v_secret = '' then
    delete from public.bot_check where id;
    return 'off';
  end if;
  if v_site !~ '^[A-Za-z0-9_-]{10,100}$' or v_secret !~ '^[A-Za-z0-9_-]{10,100}$' or v_site = v_secret then
    raise exception 'EA_KEYS';
  end if;
  v := public.turnstile_verify(v_secret, 'key-test');
  if v is null then raise exception 'EA_BOT_DOWN'; end if;
  if coalesce(v -> 'error-codes', '[]'::jsonb) ? 'invalid-input-secret' then raise exception 'EA_SECRET'; end if;
  insert into public.bot_check (id, site_key, secret) values (true, v_site, v_secret)
  on conflict (id) do update set site_key = excluded.site_key, secret = excluded.secret;
  return 'on';
end $$;

create function public.host_bot_check()
returns json language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.events where owner_id = auth.uid()) then raise exception 'EA_BAD'; end if;
  return (select json_build_object('site_key', b.site_key) from public.bot_check b);
end $$;

-- Joining ---------------------------------------------------------------------

-- What the guest page needs before it asks for a name.
create function public.join_requirements(p_slug text, p_code text)
returns json language plpgsql stable security definer set search_path = public as $$
declare e public.events;
begin
  e := public.live_event(p_slug);
  return json_build_object(
    'code_ok', coalesce(p_code = e.join_code, false),
    'site_key', (select b.site_key from public.bot_check b));
end $$;

drop function public.guest_join(text, text, text);

-- A new guest needs the venue code and, when it is on, to pass the bot check.
-- The time, internet address and browser are kept with the guest.
create function public.guest_join(p_slug text, p_device text, p_name text,
                                  p_code text default null, p_token text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare e public.events; g public.guests; k public.bot_check; v jsonb; v_headers json;
        v_id uuid; v_name text := btrim(coalesce(p_name, ''));
begin
  e := public.live_event(p_slug);
  if char_length(coalesce(p_device, '')) < 20 or char_length(p_device) > 80 then raise exception 'EA_BAD'; end if;
  if char_length(v_name) < 1 or char_length(v_name) > 40 then raise exception 'EA_BAD_NAME'; end if;
  if public.event_flags(e.id, v_name) then raise exception 'EA_NAME_WORDS'; end if;

  select * into g from public.guests where event_id = e.id and device_token = p_device;
  if found then
    if g.status = 'blocked' then raise exception 'EA_BLOCKED'; end if;
    update public.guests set display_name = v_name where id = g.id;
    return g.id;
  end if;

  if p_code is distinct from e.join_code then raise exception 'EA_CODE'; end if;
  select * into k from public.bot_check;
  if found then
    if coalesce(p_token, '') = '' or char_length(p_token) > 2048 then raise exception 'EA_BOT'; end if;
    v := public.turnstile_verify(k.secret, p_token);
    if v is null then raise exception 'EA_BOT_DOWN'; end if;
    if not coalesce((v ->> 'success')::boolean, false) then raise exception 'EA_BOT'; end if;
  end if;

  begin
    v_headers := nullif(current_setting('request.headers', true), '')::json;
  exception when others then
    v_headers := null;
  end;

  insert into public.guests (event_id, display_name, device_token, status, ip, user_agent)
  values (e.id, v_name, p_device,
          case when e.screening then 'waiting' else 'approved' end,
          nullif(left(btrim(coalesce(v_headers ->> 'cf-connecting-ip',
                                     split_part(v_headers ->> 'x-forwarded-for', ',', 1))), 60), ''),
          left(v_headers ->> 'user-agent', 300))
  on conflict (event_id, device_token) do update set display_name = excluded.display_name
  returning id into v_id;
  return v_id;
end $$;

-- A blocked guest can do nothing more.
create or replace function public.find_guest(p_event uuid, p_device text)
returns public.guests language plpgsql stable security definer set search_path = public as $$
declare g public.guests;
begin
  select * into g from public.guests where event_id = p_event and device_token = p_device;
  if not found then raise exception 'EA_NO_GUEST'; end if;
  if g.status = 'blocked' then raise exception 'EA_BLOCKED'; end if;
  return g;
end $$;

-- Uploads stop for a blocked guest, and one guest's folder cannot be filled without end.
create or replace function public.upload_allowed(object_name text)
returns boolean language plpgsql stable security definer set search_path = public as $$
declare v_limit int; v_count int := 0;
begin
  select e.media_limit into v_limit
  from public.guests g join public.events e on e.id = g.event_id
  where e.status = 'live' and g.status <> 'blocked'
    and e.id::text = split_part(object_name, '/', 1)
    and g.id::text = split_part(object_name, '/', 2);
  if not found then return false; end if;
  begin
    select count(*) into v_count from storage.objects o
    where o.bucket_id = 'media'
      and o.name like split_part(object_name, '/', 1) || '/' || split_part(object_name, '/', 2) || '/%';
  exception when insufficient_privilege then
    v_count := 0;
  end;
  return v_count < v_limit * 2 + 12;
end $$;

-- The guest page shows which of their items are still waiting.
create or replace function public.guest_state(p_slug text, p_device text)
returns json language plpgsql stable security definer set search_path = public as $$
declare e public.events; g public.guests;
begin
  e := public.live_event(p_slug);
  select * into g from public.guests where event_id = e.id and device_token = p_device;
  return json_build_object(
    'guest_id', g.id,
    'name', g.display_name,
    'status', g.status,
    'screening', e.screening,
    'media', coalesce((select json_agg(json_build_object(
                 'id', m.id, 'kind', m.kind, 'storage_key', m.storage_key, 'poster_key', m.poster_key,
                 'waiting', m.hidden or (e.screening and (m.screen_status <> 'passed' or g.status <> 'approved')))
                 order by m.created_at)
               from public.media m where m.guest_id = g.id and not m.is_wish), '[]'::json),
    'has_wish', exists (select 1 from public.wishes w where w.guest_id = g.id),
    'taken', (select count(*) from public.wishes w where w.event_id = e.id and not w.hidden),
    'released', public.wish_slots_released(e, now()),
    'wish_limit', e.wish_limit,
    'now', now());
end $$;

-- Host decisions about a guest. Blocking also hides everything they sent.
create function public.host_set_guest(p_guest uuid, p_status text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_status is null or p_status not in ('waiting', 'approved', 'blocked') then raise exception 'EA_BAD'; end if;
  update public.guests g set status = p_status
  from public.events e
  where g.id = p_guest and e.id = g.event_id and e.owner_id = auth.uid();
  if not found then raise exception 'EA_BAD'; end if;
  if p_status = 'blocked' then
    update public.media set hidden = true where guest_id = p_guest;
    update public.wishes set hidden = true where guest_id = p_guest;
  end if;
end $$;

-- The main screen -------------------------------------------------------------

create or replace view public.media_public as
  select m.id, e.slug, m.kind, m.storage_key, m.poster_key, m.width, m.height, m.duration_seconds,
         m.transcript, m.created_at, g.display_name, m.transcript_cues
  from public.media m
  join public.events e on e.id = m.event_id
  join public.guests g on g.id = m.guest_id
  where not m.hidden and not m.is_wish and e.status = 'live' and g.status <> 'blocked'
    and (not e.screening or (m.screen_status = 'passed' and g.status = 'approved'));

create or replace view public.wishes_public as
  select w.id, e.slug, w.body, w.created_at, g.display_name,
         m.storage_key, m.poster_key, m.width, m.height, m.duration_seconds, m.transcript,
         m.transcript_cues
  from public.wishes w
  join public.events e on e.id = w.event_id
  join public.guests g on g.id = w.guest_id
  left join public.media m on m.id = w.media_id and not m.hidden
    and (m.screen_status = 'passed' or not e.screening)
  where not w.hidden and e.status = 'live' and g.status <> 'blocked'
    and (not e.screening or g.status = 'approved')
    and (w.media_id is null or m.id is not null);

-- Access ----------------------------------------------------------------------

revoke execute on function
  public.text_has_words(text, text[]),
  public.event_flags(uuid, text),
  public.hold_wish_of_video(),
  public.turnstile_verify(text, text),
  public.host_set_bot_check(text, text),
  public.host_bot_check(),
  public.join_requirements(text, text),
  public.guest_join(text, text, text, text, text),
  public.host_set_guest(uuid, text)
  from public, anon, authenticated;

grant execute on function
  public.join_requirements(text, text),
  public.guest_join(text, text, text, text, text)
  to anon, authenticated;

grant execute on function
  public.host_set_bot_check(text, text),
  public.host_bot_check(),
  public.host_set_guest(uuid, text)
  to authenticated;
