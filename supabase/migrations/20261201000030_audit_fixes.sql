-- Fixes from the code audit of 2026-12-01 (Yash: "fix everything").

-- 1. notify() writes a bell notification for anyone. Only the database's own triggers and functions
--    may call it (they run as the owner), never a signed-in person or the public key directly.
revoke execute on function public.notify(uuid, text, text, uuid, uuid) from public, anon, authenticated;

-- 2. The predecessor lock: removing an unfinished predecessor unlocks the task, so only an Admin,
--    Manager or Project Coordinator may do that. Anyone who edits the project may still add
--    predecessors, and remove ones that are already done.
drop policy if exists "manage" on public.task_dependencies;
drop policy if exists "create" on public.task_dependencies;
drop policy if exists "change" on public.task_dependencies;
drop policy if exists "remove" on public.task_dependencies;
create policy "create" on public.task_dependencies for insert to authenticated
  with check (public.can_edit_project(public.task_project(task_id)) and public.my_role() is not null);
create policy "change" on public.task_dependencies for update to authenticated
  using (public.can_approve() and public.can_edit_project(public.task_project(task_id)))
  with check (public.can_approve() and public.can_edit_project(public.task_project(task_id)));
create policy "remove" on public.task_dependencies for delete to authenticated
  using (public.can_edit_project(public.task_project(task_id))
         and (public.can_approve() or exists (select 1 from public.tasks p where p.id = depends_on_id and p.status = 'done')));

drop policy if exists "manage" on public.task_trials;
drop policy if exists "create" on public.task_trials;
drop policy if exists "change" on public.task_trials;
drop policy if exists "remove" on public.task_trials;
create policy "create" on public.task_trials for insert to authenticated
  with check (public.can_edit_project(public.task_project(task_id)) and public.my_role() is not null);
create policy "change" on public.task_trials for update to authenticated
  using (public.can_approve() and public.can_edit_project(public.task_project(task_id)))
  with check (public.can_approve() and public.can_edit_project(public.task_project(task_id)));
create policy "remove" on public.task_trials for delete to authenticated
  using (public.can_edit_project(public.task_project(task_id))
         and (kind = 'subtask' or public.can_approve()
              or exists (select 1 from public.trials t where t.id = trial_id and t.status = 'done')));

-- 5. Coordinators delete tasks, so they must be able to delete those tasks' files too.
drop policy if exists "attachments delete" on storage.objects;
create policy "attachments delete" on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and (owner = auth.uid() or public.can_approve()));

-- 4. Every project code in use, including pending and rejected projects a Member can't see,
--    so the New project form never suggests a code that is already taken.
create or replace function public.project_codes()
returns setof text language sql stable security definer set search_path = public as $$
  select code from public.projects where public.my_role() is not null
$$;
revoke execute on function public.project_codes() from public, anon;
grant execute on function public.project_codes() to authenticated;

-- 10. Pin the search path of the functions Supabase's security check flags.
do $$
declare
  r record;
begin
  for r in
    select p.oid::regprocedure as sig
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proconfig is null
      and p.proname in ('dependency_no_cycle', 'trial_status_from_dates', 'is_service_call', 'touch_updated_at',
                        'task_before_write', 'task_section_check', 'clamp_date', 'intern_status_only',
                        'name_initials', 'todo_completed_at', 'try_uuid')
  loop
    execute format('alter function %s set search_path = public', r.sig);
  end loop;
end $$;
