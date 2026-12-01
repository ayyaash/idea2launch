-- Link R&D Trials to tasks. A trial can be:
--   * a predecessor of a task: the task stays locked (can't be started, sent for review or
--     completed) until the trial is Done, the same as a task predecessor; or
--   * a subtask of a main task: it is listed with the task's subtasks.
-- The trial itself stays in R&D Trials; this table only links it.
-- A linked trial belongs to the task's project. A trial with no project is moved into it.
create table if not exists public.task_trials (
  task_id uuid not null references public.tasks (id) on delete cascade,
  trial_id uuid not null references public.trials (id) on delete cascade,
  kind text not null check (kind in ('predecessor', 'subtask')),
  created_at timestamptz not null default now(),
  primary key (task_id, trial_id)
);
create index if not exists task_trials_trial_idx on public.task_trials (trial_id);
-- a trial is a subtask of one task at most
create unique index if not exists task_trials_one_parent on public.task_trials (trial_id) where kind = 'subtask';

create or replace function public.task_trial_check()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_task public.tasks;
  v_trial_project uuid;
begin
  select * into v_task from public.tasks where id = new.task_id;
  select project_id into v_trial_project from public.trials where id = new.trial_id;
  if new.kind = 'subtask' and v_task.parent_id is not null then
    raise exception 'A trial can only be added under a main task, not under a subtask';
  end if;
  if v_trial_project is null then
    update public.trials set project_id = v_task.project_id where id = new.trial_id;
  elsif v_trial_project <> v_task.project_id then
    raise exception 'That trial belongs to another project';
  end if;
  return new;
end $$;
drop trigger if exists task_trials_check on public.task_trials;
create trigger task_trials_check before insert or update on public.task_trials
  for each row execute function public.task_trial_check();

alter table public.task_trials enable row level security;
drop policy if exists "read" on public.task_trials;
drop policy if exists "manage" on public.task_trials;
create policy "read" on public.task_trials for select to authenticated using (public.my_role() is not null);
create policy "manage" on public.task_trials for all to authenticated
  using (public.can_edit_project(public.task_project(task_id)))
  with check (public.can_edit_project(public.task_project(task_id)) and public.my_role() is not null);
grant select, insert, update, delete on public.task_trials to authenticated;
grant all on public.task_trials to service_role;

-- The predecessor lock now also waits for linked trials to be Done.
create or replace function public.task_check_predecessors()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_waiting text;
begin
  if new.status = old.status or new.status = 'todo' then
    return new;
  end if;
  if auth.uid() is null or public.can_approve() then
    return new;
  end if;
  select string_agg(name, ', ' order by name) into v_waiting from (
    select '"' || p.title || '"' as name
    from public.task_dependencies d
    join public.tasks p on p.id = d.depends_on_id
    where d.task_id = new.id and p.status <> 'done'
    union all
    select 'trial "' || coalesce(nullif(tr.mould, ''), 'untitled') || '"'
    from public.task_trials l
    join public.trials tr on tr.id = l.trial_id
    where l.task_id = new.id and l.kind = 'predecessor' and tr.status <> 'done'
  ) w;
  if v_waiting is not null then
    raise exception 'This task is locked until its predecessors are done: %. A Project Coordinator, Manager or Admin can unlock it.', v_waiting;
  end if;
  return new;
end $$;

-- When a trial is done, tell the owners of tasks that were waiting on it.
create or replace function public.trial_notify_done()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  if new.status = 'done' and old.status is distinct from 'done' then
    for r in
      select t.id, t.title, t.owner_id, t.project_id
      from public.task_trials l join public.tasks t on t.id = l.task_id
      where l.trial_id = new.id and l.kind = 'predecessor' and t.status <> 'done'
    loop
      perform public.notify(r.owner_id, 'unblocked',
        'finished trial "' || coalesce(nullif(new.mould, ''), 'untitled') || '", so "' || r.title || '" can start', r.project_id, r.id);
    end loop;
  end if;
  return new;
end $$;
drop trigger if exists trials_notify_done on public.trials;
create trigger trials_notify_done after update of status on public.trials
  for each row execute function public.trial_notify_done();
