-- R&D Events: a simple shared team calendar. Anyone who adds work (not Viewers or Interns) can
-- add an event and invite people. Everyone signed in sees every event. Invitees get a bell
-- notification and an in-app popup (until they close it). Birthdays stay on the same calendar,
-- drawn from profiles, so they need nothing here.

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 200),
  description text not null default '',
  location text not null default '',
  event_date date not null,
  start_time time,               -- null = all day
  end_time time,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists events_date_idx on public.events (event_date);

create table if not exists public.event_invites (
  event_id uuid not null references public.events (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  seen_at timestamptz,           -- the invitee closed the popup or opened the event
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index if not exists event_invites_user_idx on public.event_invites (user_id);

-- Bell notifications can point at an event.
alter table public.notifications add column if not exists event_id uuid references public.events (id) on delete cascade;

drop trigger if exists events_touch on public.events;
create trigger events_touch before update on public.events for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Who can do what: the organiser, or an Admin, Manager or Project Coordinator, edits an event.
-- ---------------------------------------------------------------------------
create or replace function public.can_edit_event(p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.can_approve()
      or (public.can_contribute() and exists (select 1 from public.events e where e.id = p_event and e.created_by = auth.uid()))
$$;
revoke execute on function public.can_edit_event(uuid) from public, anon;
grant execute on function public.can_edit_event(uuid) to authenticated;

alter table public.events enable row level security;
alter table public.event_invites enable row level security;

drop policy if exists "read" on public.events;
drop policy if exists "create" on public.events;
drop policy if exists "change" on public.events;
drop policy if exists "remove" on public.events;
create policy "read" on public.events for select to authenticated using (public.my_role() is not null);
create policy "create" on public.events for insert to authenticated
  with check (public.can_contribute() and created_by = auth.uid());
create policy "change" on public.events for update to authenticated
  using (public.can_edit_event(id)) with check (public.can_edit_event(id));
create policy "remove" on public.events for delete to authenticated using (public.can_edit_event(id));

drop policy if exists "read" on public.event_invites;
drop policy if exists "invite" on public.event_invites;
drop policy if exists "seen" on public.event_invites;
drop policy if exists "uninvite" on public.event_invites;
create policy "read" on public.event_invites for select to authenticated using (public.my_role() is not null);
create policy "invite" on public.event_invites for insert to authenticated
  with check (public.can_edit_event(event_id) and seen_at is null);
-- Invitees mark their own invite as seen (only seen_at can change, see grants).
create policy "seen" on public.event_invites for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "uninvite" on public.event_invites for delete to authenticated using (public.can_edit_event(event_id));

revoke all on public.events, public.event_invites from anon, authenticated;
grant select, insert, delete on public.events to authenticated;
grant update (title, description, location, event_date, start_time, end_time) on public.events to authenticated;
grant select, insert, delete on public.event_invites to authenticated;
grant update (seen_at) on public.event_invites to authenticated;
grant all on public.events, public.event_invites to service_role;

-- ---------------------------------------------------------------------------
-- Notifications. Written only by these triggers (they run as the owner), never by a person directly.
-- ---------------------------------------------------------------------------
create or replace function public.notify_event(p_user uuid, p_kind text, p_title text, p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user = auth.uid() then
    return;
  end if;
  insert into public.notifications (user_id, actor_id, kind, title, event_id)
  values (p_user, auth.uid(), p_kind, p_title, p_event);
end $$;
revoke execute on function public.notify_event(uuid, text, text, uuid) from public, anon, authenticated;

create or replace function public.event_when(p_date date, p_time time)
returns text language sql stable set search_path = public as $$
  select to_char(p_date, 'FMDD Mon') || case when p_time is not null then ' at ' || to_char(p_time, 'HH24:MI') else '' end
$$;

-- New invite: tell the invitee.
create or replace function public.event_invite_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  e record;
begin
  select id, title, event_date, start_time into e from public.events where id = new.event_id;
  if e.id is not null then
    perform public.notify_event(new.user_id, 'event_invite',
      'invited you to "' || e.title || '" on ' || public.event_when(e.event_date, e.start_time), e.id);
  end if;
  return new;
end $$;
drop trigger if exists event_invites_notify on public.event_invites;
create trigger event_invites_notify after insert on public.event_invites
  for each row execute function public.event_invite_notify();

-- Moved, renamed or new place: tell everyone invited, and show them the popup again.
create or replace function public.event_change_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  if (new.event_date, new.start_time, new.end_time, new.title, new.location)
     is distinct from (old.event_date, old.start_time, old.end_time, old.title, old.location) then
    for r in select user_id from public.event_invites where event_id = new.id loop
      perform public.notify_event(r.user_id, 'event_change', 'changed "' || new.title || '": now '
        || public.event_when(new.event_date, new.start_time)
        || case when new.location <> '' then ', ' || new.location else '' end, new.id);
    end loop;
    update public.event_invites set seen_at = null where event_id = new.id and user_id is distinct from auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists events_change_notify on public.events;
create trigger events_change_notify after update on public.events
  for each row execute function public.event_change_notify();

-- Deleted: tell everyone invited that it's cancelled (the note stays after the event is gone).
create or replace function public.event_cancel_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  for r in select user_id from public.event_invites where event_id = old.id loop
    perform public.notify_event(r.user_id, 'event_cancel',
      'cancelled "' || old.title || '" (' || public.event_when(old.event_date, old.start_time) || ')', null);
  end loop;
  return old;
end $$;
drop trigger if exists events_cancel_notify on public.events;
create trigger events_cancel_notify before delete on public.events
  for each row execute function public.event_cancel_notify();

revoke execute on function public.event_invite_notify(), public.event_change_notify(), public.event_cancel_notify()
  from public, anon, authenticated;
