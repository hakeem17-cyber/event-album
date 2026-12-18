-- Event album: host panel support (M4 and M5).
-- Run once in the Supabase SQL editor, after 0002_guest_uploads.sql.

-- Items the word filter held back are hidden and flagged, so the host can review them.
alter table public.media add column flagged boolean not null default false;
alter table public.wishes add column flagged boolean not null default false;

-- A short list of English, Malay and Singlish swear words. A match holds the item
-- for the host; it never rejects the guest.
create function public.has_profanity(p_text text)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(lower(p_text) ~ ('\m(' || array_to_string(array[
    'fuck', 'fucking', 'fucker', 'motherfucker', 'shit', 'bullshit', 'bitch', 'asshole', 'bastard',
    'cunt', 'dick', 'pussy', 'slut', 'whore', 'wanker',
    'babi', 'sial', 'pukimak', 'puki', 'kimak', 'lancau', 'cibai', 'pantat', 'anjing', 'bangsat',
    'celaka', 'haramjadah', 'kanina', 'knn', 'ccb'
  ], '|') || ')\M'), false)
$$;

create function public.hold_flagged_wish()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.has_profanity(new.body) then
    new.hidden := true;
    new.flagged := true;
  end if;
  return new;
end $$;

create trigger hold_flagged_wish before insert on public.wishes
  for each row execute function public.hold_flagged_wish();

-- Video words are checked when they are first written or changed.
create function public.hold_flagged_words()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.transcript is distinct from old.transcript and public.has_profanity(new.transcript) then
    new.hidden := true;
    new.flagged := true;
  end if;
  return new;
end $$;

create trigger hold_flagged_words before update of transcript on public.media
  for each row execute function public.hold_flagged_words();

-- A video wish is hidden with its wish: the wish row decides what the Wishes tab shows,
-- and the video's own hidden flag is used when its words are held.
-- The main screen also gets the timed lines for the opened-video view.
create or replace view public.media_public as
  select m.id, e.slug, m.kind, m.storage_key, m.poster_key, m.width, m.height, m.duration_seconds,
         m.transcript, m.created_at, g.display_name, m.transcript_cues
  from public.media m
  join public.events e on e.id = m.event_id
  join public.guests g on g.id = m.guest_id
  where not m.hidden and not m.is_wish and e.status = 'live';

create or replace view public.wishes_public as
  select w.id, e.slug, w.body, w.created_at, g.display_name,
         m.storage_key, m.poster_key, m.width, m.height, m.duration_seconds, m.transcript,
         m.transcript_cues
  from public.wishes w
  join public.events e on e.id = w.event_id
  join public.guests g on g.id = w.guest_id
  left join public.media m on m.id = w.media_id and not m.hidden
  where not w.hidden and e.status = 'live'
    and (w.media_id is null or m.id is not null);

revoke execute on function public.has_profanity(text), public.hold_flagged_wish(), public.hold_flagged_words()
  from public, anon, authenticated;
