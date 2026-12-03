-- Collaborators on a shared Intern login record which intern it is (Yash, 2026-12-03),
-- the same way a task owner on an Intern login does (tasks.intern_name).
-- Two interns on the same login can both collaborate on one task, so intern_name joins the key.
alter table public.task_collaborators add column if not exists intern_name text not null default '';
alter table public.task_collaborators drop constraint if exists task_collaborators_pkey;
alter table public.task_collaborators add primary key (task_id, user_id, intern_name);

-- copying a task or a project keeps the collaborating intern's name
do $$
declare f record; d text; n text;
begin
  for f in select p.oid from pg_proc p join pg_namespace s on s.oid = p.pronamespace
           where s.nspname = 'public' and p.proname in ('copy_task', 'copy_project') loop
    d := pg_get_functiondef(f.oid);
    n := regexp_replace(d,
      'insert into public\.task_collaborators \(task_id, user_id\)(\s+)select (\w+), user_id from public\.task_collaborators',
      'insert into public.task_collaborators (task_id, user_id, intern_name)\1select \2, user_id, intern_name from public.task_collaborators', 'g');
    if n <> d then execute n; end if;
  end loop;
end $$;

-- renaming an intern follows on their collaborations too
create or replace function public.intern_renamed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.name is distinct from old.name then
    update public.tasks set intern_name = new.name where intern_name = old.name;
    update public.trials set intern_name = new.name where intern_name = old.name;
    update public.task_collaborators set intern_name = new.name where intern_name = old.name;
  end if;
  return new;
end $$;

-- Transfer also moves the intern's collaborations on open tasks
create or replace function public.transfer_intern_work(p_from uuid, p_to uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  f public.interns; t public.interns; n_tasks int; n_collabs int; n_trials int; n_todos int;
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
  -- where the new intern already collaborates on the task, just drop the old row
  delete from public.task_collaborators c
    using public.tasks k
    where k.id = c.task_id and k.status <> 'done' and c.intern_name = f.name
      and exists (select 1 from public.task_collaborators x
                  where x.task_id = c.task_id and x.intern_name = t.name and x.user_id = coalesce(t.login_id, c.user_id));
  update public.task_collaborators c set intern_name = t.name, user_id = coalesce(t.login_id, c.user_id)
    from public.tasks k
    where k.id = c.task_id and k.status <> 'done' and c.intern_name = f.name;
  get diagnostics n_collabs = row_count;
  update public.trials set intern_name = t.name, owner_id = coalesce(t.login_id, owner_id)
    where intern_name = f.name and status in ('planned', 'postponed');
  get diagnostics n_trials = row_count;
  update public.todos set intern_id = t.id where intern_id = f.id and status <> 'done';
  get diagnostics n_todos = row_count;
  return jsonb_build_object('tasks', n_tasks + n_collabs, 'trials', n_trials, 'todos', n_todos);
end $$;
