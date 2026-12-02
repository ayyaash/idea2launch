-- An intern can report to more than one member. interns.supervisor_id stays the main supervisor
-- (who added them); intern_supervisors lists the other members the intern is shared with.
-- Everyone sharing an intern has the same rights: see and add to their to-dos, rename them,
-- pick their login, transfer their work and remove them.
create table if not exists public.intern_supervisors (
  intern_id uuid not null references public.interns (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  added_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (intern_id, user_id)
);
create index if not exists intern_supervisors_user_idx on public.intern_supervisors (user_id);

/** Is the signed-in person one of this intern's supervisors (main or shared)? */
create or replace function public.supervises_intern(p_intern uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.interns i where i.id = p_intern and i.supervisor_id = auth.uid())
      or exists (select 1 from public.intern_supervisors s where s.intern_id = p_intern and s.user_id = auth.uid())
$$;

-- only people who add work (not Viewers or Intern logins) can be supervisors
create or replace function public.intern_supervisor_check()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles p where p.id = new.user_id and p.role::text in ('admin', 'manager', 'coordinator', 'member') and p.is_active) then
    raise exception 'Only members (not Viewers or Intern logins) can share an intern.';
  end if;
  if exists (select 1 from public.interns i where i.id = new.intern_id and i.supervisor_id = new.user_id) then
    raise exception 'That person already supervises this intern.';
  end if;
  return new;
end $$;
drop trigger if exists intern_supervisors_check on public.intern_supervisors;
create trigger intern_supervisors_check before insert or update on public.intern_supervisors
  for each row execute function public.intern_supervisor_check();

alter table public.intern_supervisors enable row level security;
drop policy if exists "read" on public.intern_supervisors;
drop policy if exists "share" on public.intern_supervisors;
drop policy if exists "unshare" on public.intern_supervisors;
create policy "read" on public.intern_supervisors for select to authenticated using (public.my_role() is not null);
create policy "share" on public.intern_supervisors for insert to authenticated
  with check (public.can_contribute() and (public.supervises_intern(intern_id) or public.sees_all_interns()));
-- a supervisor shares and unshares; anyone can take themselves off
create policy "unshare" on public.intern_supervisors for delete to authenticated
  using (user_id = auth.uid() or (public.can_contribute() and (public.supervises_intern(intern_id) or public.sees_all_interns())));
grant select, insert, delete on public.intern_supervisors to authenticated;
grant all on public.intern_supervisors to service_role;

-- every rule that named the supervisor now covers shared supervisors too
create or replace function public.can_see_intern(p_intern uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_intern is not null and exists (
    select 1 from public.interns i where i.id = p_intern and (
      (public.is_intern() and (i.login_id = auth.uid() or i.login_id is null))
      or public.sees_all_interns()
      or public.supervises_intern(i.id)))
$$;

drop policy if exists "edit" on public.interns;
create policy "edit" on public.interns for update to authenticated
  using (public.supervises_intern(id) or public.sees_all_interns())
  with check (public.can_contribute() and (public.supervises_intern(id) or public.sees_all_interns()));
drop policy if exists "remove" on public.interns;
create policy "remove" on public.interns for delete to authenticated
  using (public.can_contribute() and (public.supervises_intern(id) or public.sees_all_interns()));

create or replace function public.transfer_intern_work(p_from uuid, p_to uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  f public.interns; t public.interns; n_tasks int; n_trials int; n_todos int;
begin
  select * into f from public.interns where id = p_from;
  select * into t from public.interns where id = p_to;
  if f.id is null or t.id is null or f.id = t.id then raise exception 'Pick two different interns.'; end if;
  if not (public.can_contribute() and (public.supervises_intern(f.id) or public.sees_all_interns())) then
    raise exception 'Only the intern''s supervisors, or an Admin, Manager or Project Coordinator, can transfer their work.';
  end if;
  update public.tasks set intern_name = t.name, owner_id = coalesce(t.login_id, owner_id)
    where intern_name = f.name and status <> 'done';
  get diagnostics n_tasks = row_count;
  update public.trials set intern_name = t.name, owner_id = coalesce(t.login_id, owner_id)
    where intern_name = f.name and status in ('planned', 'postponed');
  get diagnostics n_trials = row_count;
  update public.todos set intern_id = t.id where intern_id = f.id and status <> 'done';
  get diagnostics n_todos = row_count;
  return jsonb_build_object('tasks', n_tasks, 'trials', n_trials, 'todos', n_todos);
end $$;
