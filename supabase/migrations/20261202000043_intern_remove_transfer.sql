-- Interns are removed, not "finished": the supervisor (or Admin / Manager / Project Coordinator)
-- removes an intern. Their to-dos go with them; their tasks and trials keep the name as history.
drop policy if exists "remove" on public.interns;
create policy "remove" on public.interns for delete to authenticated
  using (public.can_contribute() and (supervisor_id = auth.uid() or public.sees_all_interns()));
grant delete on public.interns to authenticated;

/**
 * Hand a leaving intern's unfinished work to another intern: open tasks and subtasks, planned or
 * postponed trials, and to-dos not done. The tasks and trials move to the new intern's Intern
 * login. Finished work stays under the old name as history. Returns how much moved.
 */
create or replace function public.transfer_intern_work(p_from uuid, p_to uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  f public.interns; t public.interns; n_tasks int; n_trials int; n_todos int;
begin
  select * into f from public.interns where id = p_from;
  select * into t from public.interns where id = p_to;
  if f.id is null or t.id is null or f.id = t.id then raise exception 'Pick two different interns.'; end if;
  if not (public.can_contribute() and (f.supervisor_id = auth.uid() or public.sees_all_interns())) then
    raise exception 'Only the intern''s supervisor, or an Admin, Manager or Project Coordinator, can transfer their work.';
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
revoke all on function public.transfer_intern_work(uuid, uuid) from public, anon;
grant execute on function public.transfer_intern_work(uuid, uuid) to authenticated;
