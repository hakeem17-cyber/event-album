-- Event album: let the host open the next batch of wish slots early.
-- Run once in the Supabase SQL editor, after 0003_host_panel.sql.

-- The number of slots the host has opened ahead of the hourly schedule.
alter table public.events add column early_slots int not null default 0 check (early_slots >= 0);

-- Slots released so far: the hourly schedule, or what the host opened early if that is more.
-- Slots still close at the later of the event's end and midnight after the event date.
create or replace function public.wish_slots_released(e public.events, at timestamptz)
returns int language sql stable set search_path = public as $$
  select case
    when at >= greatest(e.starts_at + make_interval(hours => e.duration_hours),
                        ((e.event_date + 1)::timestamp at time zone e.timezone)) then 0
    else greatest(
      least(e.early_slots, e.wish_limit),
      case
        when at < e.starts_at then 0
        when floor(extract(epoch from at - e.starts_at) / 3600)::int + 1 >= e.duration_hours then e.wish_limit
        else (e.wish_limit * (floor(extract(epoch from at - e.starts_at) / 3600)::int + 1)) / e.duration_hours
      end)
  end
$$;

-- Opens the next scheduled batch now, for the signed-in host's own event only.
-- Returns the new number of open slots.
create function public.host_release_slots(p_slug text)
returns int language plpgsql security definer set search_path = public as $$
declare e public.events; v_open int; v_next int; h int;
begin
  select * into e from public.events where slug = p_slug and owner_id = auth.uid() for update;
  if not found then raise exception 'EA_BAD'; end if;
  if now() >= greatest(e.starts_at + make_interval(hours => e.duration_hours),
                       ((e.event_date + 1)::timestamp at time zone e.timezone)) then
    raise exception 'EA_CLOSED';
  end if;
  v_open := public.wish_slots_released(e, now());
  v_next := e.wish_limit;
  for h in 1..e.duration_hours loop
    v_next := case when h >= e.duration_hours then e.wish_limit else (e.wish_limit * h) / e.duration_hours end;
    exit when v_next > v_open;
  end loop;
  update public.events set early_slots = v_next where id = e.id;
  return v_next;
end $$;

revoke execute on function public.host_release_slots(text) from public, anon;
grant execute on function public.host_release_slots(text) to authenticated;
