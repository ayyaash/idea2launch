-- Trial collaborators, and interns working on trials (Yash, 2026-12-07).
-- * A trial can have collaborators besides the person responsible. On a shared Intern login the
--   collaborator row names which intern (like task collaborators).
-- * Collaborators can do what the person responsible can: edit the trial, fill in its form,
--   complete it, add feedback and document links. They also get the trial reminders.
-- * Interns can add trials, and edit, fill in and complete the trials they are on.

create table if not exists public.trial_collaborators (
  trial_id uuid not null references public.trials (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  intern_name text not null default '',
  added_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (trial_id, user_id, intern_name)
);
create index if not exists trial_collaborators_user_idx on public.trial_collaborators (user_id);

create or replace function public.trial_collaborator(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trial_collaborators c where c.trial_id = p_trial and c.user_id = auth.uid())
$$;

-- who can change a trial: whoever added it, the person responsible, a collaborator,
-- or a Network Planner, Manager or Admin
create or replace function public.can_edit_trial(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trials t
    where t.id = p_trial
      and (t.created_by = auth.uid() or t.owner_id = auth.uid() or public.can_approve() or public.trial_collaborator(t.id))
  ) and public.my_role() is not null
$$;

-- interns add trials too (Viewers still can't)
drop policy if exists "create" on public.trials;
create policy "create" on public.trials for insert to authenticated
  with check ((public.can_contribute() or public.is_intern()) and created_by = auth.uid());
drop policy if exists "edit" on public.trials;
create policy "edit" on public.trials for update to authenticated
  using (created_by = auth.uid() or owner_id = auth.uid() or public.can_approve() or public.trial_collaborator(id))
  with check (public.can_contribute() or public.is_intern());

-- feedback and document links: members, and anyone on the trial (interns too)
drop policy if exists "create" on public.trial_notes;
create policy "create" on public.trial_notes for insert to authenticated
  with check (author_id = auth.uid() and (public.can_contribute() or public.can_edit_trial(trial_id)));
drop policy if exists "create" on public.trial_links;
create policy "create" on public.trial_links for insert to authenticated
  with check (added_by = auth.uid() and (public.can_contribute() or public.can_edit_trial(trial_id)));

alter table public.trial_collaborators enable row level security;
drop policy if exists "read" on public.trial_collaborators;
drop policy if exists "add" on public.trial_collaborators;
drop policy if exists "remove" on public.trial_collaborators;
create policy "read" on public.trial_collaborators for select to authenticated using (public.my_role() is not null);
create policy "add" on public.trial_collaborators for insert to authenticated
  with check (public.can_edit_trial(trial_id) and (public.can_contribute() or public.is_intern())
    and exists (select 1 from public.profiles p where p.id = user_id and p.is_active and p.role::text <> 'viewer'));
create policy "remove" on public.trial_collaborators for delete to authenticated
  using (public.can_edit_trial(trial_id) and (public.can_contribute() or public.is_intern()));
grant select, insert, delete on public.trial_collaborators to authenticated;
grant all on public.trial_collaborators to service_role;

-- a bell notification for the person added
create or replace function public.notify_trial_collaborator()
returns trigger language plpgsql security definer set search_path = public as $$
declare t record;
begin
  if new.user_id = auth.uid() then return new; end if;
  select trial_no, mould, project_id into t from public.trials where id = new.trial_id;
  insert into public.notifications (user_id, actor_id, kind, title, trial_id, project_id)
  values (new.user_id, auth.uid(), 'trial_collaborator',
    'added you to trial ' || coalesce(nullif(t.trial_no, ''), '') || coalesce(' · ' || nullif(t.mould, ''), '')
      || coalesce(' (for ' || nullif(new.intern_name, '') || ')', ''),
    new.trial_id, t.project_id);
  return new;
end $$;
revoke execute on function public.notify_trial_collaborator() from public, anon, authenticated;
drop trigger if exists trial_collaborators_notify on public.trial_collaborators;
create trigger trial_collaborators_notify after insert on public.trial_collaborators
  for each row execute function public.notify_trial_collaborator();

-- reminders (day before and day of) go to the collaborators too
create or replace function public.trial_reminders(p_today date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  d date;
  n integer;
begin
  if auth.uid() is null then return 0; end if;
  -- the browser's own date (time zones), but never more than a day from the server's
  d := least(greatest(coalesce(p_today, current_date), current_date - 1), current_date + 1);
  with mine as (
    select t.id, t.trial_no, t.mould, t.project_id, t.planned_date, t.intern_name as who
    from public.trials t
    where t.owner_id = auth.uid()
      and t.planned_date in (d, d + 1) and t.status not in ('done', 'cancelled', 'postponed')
    union all
    select t.id, t.trial_no, t.mould, t.project_id, t.planned_date, c.intern_name
    from public.trials t join public.trial_collaborators c on c.trial_id = t.id and c.user_id = auth.uid()
    where t.planned_date in (d, d + 1) and t.status not in ('done', 'cancelled', 'postponed')
  ), per_trial as (
    select id, trial_no, mould, project_id, planned_date, string_agg(distinct nullif(who, ''), ', ') as who
    from mine group by id, trial_no, mould, project_id, planned_date
  )
  insert into public.notifications (user_id, actor_id, kind, title, trial_id, project_id, remind_date)
  select auth.uid(), null,
         case when p.planned_date = d then 'trial_today' else 'trial_tomorrow' end,
         case when p.planned_date = d then 'Trial today: ' else 'Trial tomorrow: ' end
           || coalesce(nullif(p.trial_no, ''), 'trial')
           || coalesce(' · ' || nullif(p.mould, ''), '')
           || coalesce(' (' || p.who || ')', ''),
         p.id, p.project_id, p.planned_date
  from per_trial p
  on conflict (user_id, trial_id, kind, remind_date) where trial_id is not null and remind_date is not null do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.trial_reminders(date) from public, anon;
grant execute on function public.trial_reminders(date) to authenticated;
