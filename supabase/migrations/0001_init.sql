-- Event album: initial schema (M1).
-- Run once in the Supabase SQL editor for a new project.

create table public.events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]{1,58}[a-z0-9]$'),
  title text not null check (char_length(title) between 1 and 80),
  monogram text not null default '' check (char_length(monogram) <= 5),
  event_date date not null,
  starts_at timestamptz not null,
  duration_hours int not null check (duration_hours between 1 and 12),
  timezone text not null default 'Asia/Singapore',
  theme text not null default 'Marigold'
    check (theme in ('Marigold', 'Terracotta', 'Sunset', 'Saffron', 'Burgundy')),
  gallery_seconds int not null default 45 check (gallery_seconds between 5 and 600),
  wishes_seconds int not null default 20 check (wishes_seconds between 5 and 600),
  media_limit int not null default 15 check (media_limit between 1 and 50),
  video_max_seconds int not null default 30 check (video_max_seconds between 5 and 120),
  wish_video_max_seconds int not null default 30 check (wish_video_max_seconds between 5 and 120),
  wish_limit int not null default 30 check (wish_limit between 1 and 500),
  host_token text not null unique
    default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  status text not null default 'draft' check (status in ('draft', 'live', 'archived')),
  archive_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.guests (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  display_name text not null check (char_length(display_name) between 1 and 40),
  device_token text not null,
  created_at timestamptz not null default now(),
  unique (event_id, device_token)
);

create table public.media (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  guest_id uuid not null references public.guests (id) on delete cascade,
  kind text not null check (kind in ('photo', 'video')),
  storage_key text not null,
  poster_key text,
  width int not null check (width > 0),
  height int not null check (height > 0),
  duration_seconds numeric,
  transcript text,
  transcript_cues jsonb,
  transcript_status text not null default 'none'
    check (transcript_status in ('none', 'pending', 'ready', 'failed')),
  is_wish boolean not null default false,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index media_event_created on public.media (event_id, created_at desc);

create table public.wishes (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events (id) on delete cascade,
  guest_id uuid not null references public.guests (id) on delete cascade,
  body text not null default '' check (char_length(body) <= 2000),
  media_id uuid references public.media (id) on delete set null,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  unique (event_id, guest_id)
);
create index wishes_event_created on public.wishes (event_id, created_at desc);

-- Row-level security: the host who created an event can do everything with it.
-- Guests never touch these tables directly; from M2 they go through server routes.
alter table public.events enable row level security;
alter table public.guests enable row level security;
alter table public.media enable row level security;
alter table public.wishes enable row level security;

create policy "host manages own events" on public.events
  for all to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

create policy "host reads guests of own events" on public.guests
  for select to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and e.owner_id = (select auth.uid())));

create policy "host manages media of own events" on public.media
  for all to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and e.owner_id = (select auth.uid())))
  with check (exists (select 1 from public.events e where e.id = event_id and e.owner_id = (select auth.uid())));

create policy "host manages wishes of own events" on public.wishes
  for all to authenticated
  using (exists (select 1 from public.events e where e.id = event_id and e.owner_id = (select auth.uid())))
  with check (exists (select 1 from public.events e where e.id = event_id and e.owner_id = (select auth.uid())));

-- What the public guest page may see about an event: no owner, no host token.
-- The view runs with its owner's rights, so it is the only public window onto events.
create view public.event_public as
  select id, slug, title, monogram, event_date, starts_at, duration_hours, timezone, theme,
         media_limit, video_max_seconds, wish_video_max_seconds, wish_limit, status
  from public.events
  where status in ('draft', 'live');

revoke all on public.event_public from anon, authenticated;
grant select on public.event_public to anon, authenticated;

-- API access. The project does not expose new tables automatically, so each
-- role is granted only what it needs; row-level security then narrows it to
-- the host's own events. Signed-out visitors get the public view and nothing else.
revoke all on public.events, public.guests, public.media, public.wishes from anon;
grant select, insert, update, delete on public.events, public.media, public.wishes to authenticated;
grant select on public.guests to authenticated;
