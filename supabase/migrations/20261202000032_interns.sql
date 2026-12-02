-- Interns as people. Interns share Intern logins, so each intern is a named row here, added by a
-- member (or anyone who adds work). The member who adds an intern is their supervisor.
-- After an Intern login signs in, the app asks "Which intern are you?" and from then on that
-- intern has their own to-do list (todos.intern_id). Who sees an intern's to-dos:
--   - anyone signed in on an Intern login (shared logins can't tell interns apart),
--   - the intern's supervisor (who can also add and edit them),
--   - Admins, Managers and Project Coordinators (all interns).
-- Interns are never deleted: a supervisor marks them finished (active = false) and history stays.

create table if not exists public.interns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 60),
  supervisor_id uuid default auth.uid() references public.profiles (id) on delete set null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- one row per name (ignoring capitals and spaces), so "kasun" and "Kasun " are the same intern
create unique index if not exists interns_name_key on public.interns (lower(btrim(name)));
create index if not exists interns_supervisor_idx on public.interns (supervisor_id);

drop trigger if exists interns_touch on public.interns;
create trigger interns_touch before update on public.interns
  for each row execute function public.touch_updated_at();

create or replace function public.sees_all_interns()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role()::text in ('admin', 'manager', 'coordinator'), false)
$$;

/** Can the signed-in person see (and work on) this intern's to-dos? */
create or replace function public.can_see_intern(p_intern uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_intern is not null and (
    public.is_intern() or public.sees_all_interns()
    or exists (select 1 from public.interns i where i.id = p_intern and i.supervisor_id = auth.uid()))
$$;

alter table public.interns enable row level security;
drop policy if exists "read" on public.interns;
drop policy if exists "add" on public.interns;
drop policy if exists "edit" on public.interns;
create policy "read" on public.interns for select to authenticated using (public.my_role() is not null);
-- anyone who adds work can add an intern; they become the supervisor (Admins and Managers may name another)
create policy "add" on public.interns for insert to authenticated
  with check (public.can_contribute() and (supervisor_id = auth.uid() or public.is_manager()));
-- the supervisor, or an Admin / Manager / Project Coordinator, renames or finishes an intern
create policy "edit" on public.interns for update to authenticated
  using (supervisor_id = auth.uid() or public.sees_all_interns())
  with check (public.can_contribute() and (supervisor_id = auth.uid() or public.sees_all_interns()));
grant select, insert, update on public.interns to authenticated;
grant all on public.interns to service_role;

-- to-dos that belong to an intern
alter table public.todos add column if not exists intern_id uuid references public.interns (id) on delete cascade;
create index if not exists todos_intern_idx on public.todos (intern_id);

drop policy if exists "own read" on public.todos;
drop policy if exists "own create" on public.todos;
drop policy if exists "own edit" on public.todos;
drop policy if exists "own delete" on public.todos;
-- a to-do with no intern stays private to its owner, as before
create policy "own read" on public.todos for select to authenticated
  using ((intern_id is null and owner_id = auth.uid()) or public.can_see_intern(intern_id));
create policy "own create" on public.todos for insert to authenticated
  with check (owner_id = auth.uid() and (intern_id is null or public.can_see_intern(intern_id)));
create policy "own edit" on public.todos for update to authenticated
  using ((intern_id is null and owner_id = auth.uid()) or public.can_see_intern(intern_id))
  with check ((intern_id is null and owner_id = auth.uid()) or public.can_see_intern(intern_id));
create policy "own delete" on public.todos for delete to authenticated
  using ((intern_id is null and owner_id = auth.uid()) or public.can_see_intern(intern_id));

-- an intern's to-do stays a to-do: it can't be turned into a project task from here
create or replace function public.todo_intern_no_task()
returns trigger language plpgsql as $$
begin
  if new.intern_id is not null and new.task_id is not null then
    raise exception 'An intern''s to-do can''t be linked to a project task. Assign the task to the intern instead.';
  end if;
  return new;
end $$;
drop trigger if exists todos_intern_no_task on public.todos;
create trigger todos_intern_no_task before insert or update on public.todos
  for each row execute function public.todo_intern_no_task();

-- tasks and trials keep the intern's name as text: when an intern is renamed, follow the new name
create or replace function public.intern_renamed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.name is distinct from old.name then
    update public.tasks set intern_name = new.name where intern_name = old.name;
    update public.trials set intern_name = new.name where intern_name = old.name;
  end if;
  return new;
end $$;
drop trigger if exists interns_renamed on public.interns;
create trigger interns_renamed after update of name on public.interns
  for each row execute function public.intern_renamed();
