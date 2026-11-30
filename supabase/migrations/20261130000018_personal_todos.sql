-- Personal to-do list. Each to-do belongs to one person and only that person can see it
-- (not even Admins see other people's to-dos).
-- A to-do can be linked to a project: it then becomes a real task in that project, or a real
-- subtask of one of its tasks (task_id points at it). From then on the task holds the title,
-- status, priority and dates, and everyone who can see the project sees that task as usual.
-- If the task is deleted, the to-do goes with it.
create table if not exists public.todos (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null check (length(btrim(title)) > 0),
  notes text not null default '',
  status text not null default 'todo' check (status in ('todo', 'doing', 'done')),
  priority text not null default 'medium' check (priority in ('high', 'medium', 'low')),
  due_date date,
  task_id uuid unique references public.tasks (id) on delete cascade,
  sort_order double precision not null default 0,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists todos_owner_idx on public.todos (owner_id);

create or replace function public.todo_completed_at()
returns trigger language plpgsql as $$
begin
  if new.status = 'done' and (tg_op = 'INSERT' or old.status is distinct from 'done') then new.completed_at := now(); end if;
  if new.status <> 'done' then new.completed_at := null; end if;
  return new;
end $$;
drop trigger if exists todos_completed_at on public.todos;
create trigger todos_completed_at before insert or update on public.todos
  for each row execute function public.todo_completed_at();
drop trigger if exists todos_touch on public.todos;
create trigger todos_touch before update on public.todos
  for each row execute function public.touch_updated_at();

alter table public.todos enable row level security;
drop policy if exists "own read" on public.todos;
drop policy if exists "own create" on public.todos;
drop policy if exists "own edit" on public.todos;
drop policy if exists "own delete" on public.todos;
create policy "own read" on public.todos for select to authenticated using (owner_id = auth.uid());
create policy "own create" on public.todos for insert to authenticated with check (owner_id = auth.uid());
create policy "own edit" on public.todos for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "own delete" on public.todos for delete to authenticated using (owner_id = auth.uid());
grant select, insert, update, delete on public.todos to authenticated;
grant all on public.todos to service_role;
