-- Event album: guest uploads, wishes and the main screen (M2 to M4).
-- Run once in the Supabase SQL editor, after 0001_init.sql.
--
-- Guests have no account. Everything they do goes through the functions below,
-- which check the guest's device token and the event's limits on the server.

-- The public view gains the main-screen timers.
create or replace view public.event_public as
  select id, slug, title, monogram, event_date, starts_at, duration_hours, timezone, theme,
         media_limit, video_max_seconds, wish_video_max_seconds, wish_limit, status,
         gallery_seconds, wishes_seconds
  from public.events
  where status in ('draft', 'live');

-- Wish slots released so far: equal hourly batches, everything in the final hour.
-- Slots close at the later of the event's end and midnight after the event date.
create function public.wish_slots_released(e public.events, at timestamptz)
returns int language sql stable set search_path = public as $$
  select case
    when at < e.starts_at then 0
    when at >= greatest(e.starts_at + make_interval(hours => e.duration_hours),
                        ((e.event_date + 1)::timestamp at time zone e.timezone)) then 0
    when floor(extract(epoch from at - e.starts_at) / 3600)::int + 1 >= e.duration_hours then e.wish_limit
    else (e.wish_limit * (floor(extract(epoch from at - e.starts_at) / 3600)::int + 1)) / e.duration_hours
  end
$$;

create function public.live_event(p_slug text)
returns public.events language plpgsql stable security definer set search_path = public as $$
declare e public.events;
begin
  select * into e from public.events where slug = p_slug and status = 'live';
  if not found then raise exception 'EA_NOT_LIVE'; end if;
  return e;
end $$;

create function public.find_guest(p_event uuid, p_device text)
returns public.guests language plpgsql stable security definer set search_path = public as $$
declare g public.guests;
begin
  select * into g from public.guests where event_id = p_event and device_token = p_device;
  if not found then raise exception 'EA_NO_GUEST'; end if;
  return g;
end $$;

-- A guest joins (or renames themselves) with a random token kept on their phone.
create function public.guest_join(p_slug text, p_device text, p_name text)
returns uuid language plpgsql security definer set search_path = public as $$
declare e public.events; v_id uuid; v_name text := btrim(coalesce(p_name, ''));
begin
  e := public.live_event(p_slug);
  if char_length(coalesce(p_device, '')) < 20 or char_length(p_device) > 80 then raise exception 'EA_BAD'; end if;
  if char_length(v_name) < 1 or char_length(v_name) > 40 then raise exception 'EA_BAD_NAME'; end if;
  insert into public.guests (event_id, display_name, device_token)
  values (e.id, v_name, p_device)
  on conflict (event_id, device_token) do update set display_name = excluded.display_name
  returning id into v_id;
  return v_id;
end $$;

create function public.event_wish_state(p_slug text)
returns json language plpgsql stable security definer set search_path = public as $$
declare e public.events;
begin
  e := public.live_event(p_slug);
  return json_build_object(
    'taken', (select count(*) from public.wishes w where w.event_id = e.id and not w.hidden),
    'released', public.wish_slots_released(e, now()),
    'wish_limit', e.wish_limit,
    'now', now());
end $$;

-- What a returning guest needs to restore their page.
create function public.guest_state(p_slug text, p_device text)
returns json language plpgsql stable security definer set search_path = public as $$
declare e public.events; g public.guests;
begin
  e := public.live_event(p_slug);
  select * into g from public.guests where event_id = e.id and device_token = p_device;
  return json_build_object(
    'guest_id', g.id,
    'name', g.display_name,
    'media', coalesce((select json_agg(json_build_object(
                 'id', m.id, 'kind', m.kind, 'storage_key', m.storage_key, 'poster_key', m.poster_key)
                 order by m.created_at)
               from public.media m where m.guest_id = g.id and not m.is_wish), '[]'::json),
    'has_wish', exists (select 1 from public.wishes w where w.guest_id = g.id),
    'taken', (select count(*) from public.wishes w where w.event_id = e.id and not w.hidden),
    'released', public.wish_slots_released(e, now()),
    'wish_limit', e.wish_limit,
    'now', now());
end $$;

create function public.check_media(e public.events, g public.guests, p_kind text, p_key text,
                                   p_poster text, p_width int, p_height int, p_duration numeric, p_max numeric)
returns void language plpgsql immutable set search_path = public as $$
declare v_prefix text := e.id::text || '/' || g.id::text || '/';
begin
  if p_kind not in ('photo', 'video') then raise exception 'EA_BAD'; end if;
  if p_key is null or left(p_key, char_length(v_prefix)) <> v_prefix or char_length(p_key) > 200 then raise exception 'EA_BAD'; end if;
  if p_poster is not null and (left(p_poster, char_length(v_prefix)) <> v_prefix or char_length(p_poster) > 200) then raise exception 'EA_BAD'; end if;
  if coalesce(p_width, 0) < 1 or coalesce(p_height, 0) < 1 or p_width > 20000 or p_height > 20000 then raise exception 'EA_BAD'; end if;
  if p_kind = 'video' and (p_duration is null or p_duration <= 0 or p_duration > p_max + 1) then raise exception 'EA_TOO_LONG'; end if;
end $$;

-- Records an uploaded photo or video against the guest's allowance.
create function public.guest_add_media(p_slug text, p_device text, p_kind text, p_key text,
                                       p_poster text, p_width int, p_height int, p_duration numeric)
returns uuid language plpgsql security definer set search_path = public as $$
declare e public.events; g public.guests; v_id uuid;
begin
  e := public.live_event(p_slug);
  g := public.find_guest(e.id, p_device);
  perform public.check_media(e, g, p_kind, p_key, p_poster, p_width, p_height, p_duration, e.video_max_seconds);
  perform pg_advisory_xact_lock(hashtext(g.id::text));
  if (select count(*) from public.media m where m.guest_id = g.id and not m.is_wish) >= e.media_limit then
    raise exception 'EA_LIMIT';
  end if;
  insert into public.media (event_id, guest_id, kind, storage_key, poster_key, width, height, duration_seconds, transcript_status)
  values (e.id, g.id, p_kind, p_key, p_poster, p_width, p_height,
          case when p_kind = 'video' then p_duration end,
          case when p_kind = 'video' then 'pending' else 'none' end)
  returning id into v_id;
  return v_id;
end $$;

-- Saves the guest's one wish, written or video, if a slot is open right now.
create function public.guest_add_wish(p_slug text, p_device text, p_body text, p_key text,
                                      p_poster text, p_width int, p_height int, p_duration numeric)
returns uuid language plpgsql security definer set search_path = public as $$
declare e public.events; g public.guests; v_id uuid; v_media uuid; v_taken int; v_released int;
        v_body text := btrim(coalesce(p_body, ''));
begin
  e := public.live_event(p_slug);
  g := public.find_guest(e.id, p_device);
  if p_key is null and char_length(v_body) < 1 then raise exception 'EA_BAD'; end if;
  if char_length(v_body) > 280 then raise exception 'EA_TOO_LONG'; end if;
  if p_key is not null then
    perform public.check_media(e, g, 'video', p_key, p_poster, p_width, p_height, p_duration, e.wish_video_max_seconds);
  end if;
  -- One guest at a time per event, so two people cannot both take the last slot.
  perform pg_advisory_xact_lock(hashtext(e.id::text));
  if exists (select 1 from public.wishes w where w.guest_id = g.id) then raise exception 'EA_WISH_EXISTS'; end if;
  select count(*) into v_taken from public.wishes w where w.event_id = e.id and not w.hidden;
  v_released := public.wish_slots_released(e, now());
  if v_taken >= e.wish_limit then raise exception 'EA_WISH_FULL'; end if;
  if v_taken >= v_released then raise exception 'EA_WISH_WAIT'; end if;
  if p_key is not null then
    insert into public.media (event_id, guest_id, kind, storage_key, poster_key, width, height, duration_seconds, transcript_status, is_wish)
    values (e.id, g.id, 'video', p_key, p_poster, p_width, p_height, p_duration, 'pending', true)
    returning id into v_media;
  end if;
  insert into public.wishes (event_id, guest_id, body, media_id)
  values (e.id, g.id, v_body, v_media)
  returning id into v_id;
  return v_id;
end $$;

-- What the main screen may read: visible items of live events only.
create view public.media_public as
  select m.id, e.slug, m.kind, m.storage_key, m.poster_key, m.width, m.height, m.duration_seconds,
         m.transcript, m.created_at, g.display_name
  from public.media m
  join public.events e on e.id = m.event_id
  join public.guests g on g.id = m.guest_id
  where not m.hidden and not m.is_wish and e.status = 'live';

create view public.wishes_public as
  select w.id, e.slug, w.body, w.created_at, g.display_name,
         m.storage_key, m.poster_key, m.width, m.height, m.duration_seconds, m.transcript
  from public.wishes w
  join public.events e on e.id = w.event_id
  join public.guests g on g.id = w.guest_id
  left join public.media m on m.id = w.media_id and not m.hidden
  where not w.hidden and e.status = 'live';

revoke all on public.media_public, public.wishes_public from anon, authenticated;
grant select on public.event_public, public.media_public, public.wishes_public to anon, authenticated;

revoke execute on all functions in schema public from public, anon, authenticated;
grant execute on function public.guest_join(text, text, text),
                          public.guest_state(text, text),
                          public.event_wish_state(text),
                          public.guest_add_media(text, text, text, text, text, int, int, numeric),
                          public.guest_add_wish(text, text, text, text, text, int, int, numeric)
  to anon, authenticated;

-- File storage: one public-read bucket. A file may only be uploaded into
-- <event id>/<guest id>/ by a guest who has joined that live event.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 52428800, array['image/jpeg', 'video/mp4', 'video/quicktime', 'video/webm'])
on conflict (id) do nothing;

create function public.upload_allowed(object_name text)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.guests g join public.events e on e.id = g.event_id
    where e.status = 'live'
      and e.id::text = split_part(object_name, '/', 1)
      and g.id::text = split_part(object_name, '/', 2))
$$;
revoke execute on function public.upload_allowed(text) from public;
grant execute on function public.upload_allowed(text) to anon, authenticated;

create policy "guests upload into their own event folder" on storage.objects
  for insert to anon, authenticated
  with check (bucket_id = 'media' and public.upload_allowed(name));
