-- Fixes from the second full-code audit (2026-12-06). Numbers match the audit report.

-- ---------------------------------------------------------------------------
-- 2. File upload rules must never throw on a folder name that isn't an id.
--    "attachments upload" cast the first folder to uuid, so a trial file (folder "trials")
--    only worked when Postgres happened to check the trial rule first.
-- ---------------------------------------------------------------------------
drop policy if exists "attachments upload" on storage.objects;
create policy "attachments upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and case
    when (storage.foldername(name))[1] = 'no-project' then public.can_contribute()
    when public.try_uuid((storage.foldername(name))[1]) is null then false
    else public.can_edit_project(public.try_uuid((storage.foldername(name))[1])) end);

drop policy if exists "trial photos upload" on storage.objects;
create policy "trial photos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments'
              and (storage.foldername(name))[1] = 'trials'
              and public.can_edit_trial(public.try_uuid((storage.foldername(name))[2])));

-- ---------------------------------------------------------------------------
-- 3. A file taken off an e-sign form is deleted from storage too. Anyone may delete an e-sign
--    upload that no form lists any more (it was removed, or its upload never got listed).
-- ---------------------------------------------------------------------------
create or replace function public.esign_file_unlisted(p_path text)
returns boolean language sql stable security definer set search_path = public as $$
  select not exists (select 1 from public.trial_form_files f where f.path = p_path)
$$;

drop policy if exists "esign unlisted delete" on storage.objects;
create policy "esign unlisted delete" on storage.objects for delete to anon, authenticated
  using (bucket_id = 'attachments'
         and (storage.foldername(name))[1] = 'trials'
         and (storage.foldername(name))[3] = 'esign'
         and public.esign_file_unlisted(name));

-- ---------------------------------------------------------------------------
-- 4. "Added by" on a purchase request never changes after it is added.
-- ---------------------------------------------------------------------------
create or replace function public.purchase_request_number()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.month := date_trunc('month', new.month)::date;
  new.fy := case when extract(month from new.month) >= 4 then extract(year from new.month)::int
                 else extract(year from new.month)::int - 1 end;
  if tg_op = 'UPDATE' then
    new.created_by := old.created_by;
  end if;
  if tg_op = 'INSERT' or new.fy <> old.fy then
    perform pg_advisory_xact_lock(hashtext('purchase_requests'), new.fy);
    new.seq := coalesce((select max(seq) from public.purchase_requests where fy = new.fy), 0) + 1;
  else
    new.seq := old.seq;
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- 9. Only password_changed() (after a real password change) clears "must change password".
-- ---------------------------------------------------------------------------
create or replace function public.guard_profile_update()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.is_service_call() or public.is_admin() then
    -- never leave the system without an active admin
    if (old.role = 'admin' and (new.role <> 'admin' or not new.is_active))
       and not exists (select 1 from public.profiles where role = 'admin' and is_active and id <> old.id) then
      raise exception 'At least one active admin is required';
    end if;
    return new;
  end if;
  if new.role is distinct from old.role
     or new.is_active is distinct from old.is_active
     or new.username is distinct from old.username then
    raise exception 'Only an admin can change role, status or username';
  end if;
  if new.must_change_password is distinct from old.must_change_password
     and not (old.must_change_password and not new.must_change_password
              and coalesce(current_setting('i2l.password_changed', true), '') = 'on') then
    raise exception 'Choose a new password to finish this';
  end if;
  return new;
end $$;

create or replace function public.password_changed()
returns void language plpgsql security definer set search_path = public as $$
begin
  perform set_config('i2l.password_changed', 'on', true);
  update public.profiles set must_change_password = false where id = auth.uid();
  perform set_config('i2l.password_changed', '', true);
end $$;

-- ---------------------------------------------------------------------------
-- 7. Time tracking and phases left the app long ago (no rows live): remove them.
-- ---------------------------------------------------------------------------
drop function if exists public.start_timer(uuid);
drop function if exists public.stop_timer(text);
drop trigger if exists tasks_move_time on public.tasks;
drop function if exists public.task_move_time();
drop table if exists public.time_entries;
drop function if exists public.time_entry_before_write();

drop trigger if exists tasks_section_check on public.tasks;
drop trigger if exists tasks_section_children on public.tasks;
drop trigger if exists projects_default_phases on public.projects;
drop function if exists public.task_section_check();
drop function if exists public.task_section_children();
drop function if exists public.project_default_phases();

-- copy_project and copy_task without the dropped columns (otherwise as in 20261204000062)
create or replace function public.copy_project(
  p_project uuid,
  p_code text,
  p_name text,
  p_start date default null,
  p_lead uuid default null,
  p_keep_people boolean default true,
  p_as_template boolean default false,
  p_category uuid default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  src public.projects;
  v_new uuid;
  v_shift integer := 0;
  t public.tasks;
  v_map jsonb := '{}'::jsonb;
  v_id uuid;
begin
  if not public.can_contribute() then
    raise exception 'You do not have permission to add projects';
  end if;
  select * into src from public.projects where id = p_project;
  if src.id is null or not (src.approval = 'approved' or public.can_approve()
                            or src.created_by = auth.uid() or src.lead_id = auth.uid()) then
    raise exception 'Project not found';
  end if;
  if coalesce(trim(p_code), '') = '' or coalesce(trim(p_name), '') = '' then
    raise exception 'Project code and name are required';
  end if;
  if exists (select 1 from public.projects where lower(code) = lower(trim(p_code))) then
    raise exception 'Project code % is already used', trim(p_code);
  end if;
  if p_start is not null and src.start_date is not null then
    v_shift := p_start - src.start_date;
  end if;

  perform set_config('i2l.copying_project', 'on', true);

  insert into public.projects (code, name, description, category_id, status, lead_id, start_date, end_date, is_template)
  values (upper(trim(p_code)), trim(p_name), src.description, coalesce(p_category, src.category_id), 'planning',
          coalesce(p_lead, case when p_keep_people then src.lead_id end),
          coalesce(p_start, src.start_date), src.end_date + v_shift, coalesce(p_as_template, false))
  returning id into v_new;

  if p_keep_people then
    insert into public.project_members (project_id, user_id)
    select v_new, user_id from public.project_members where project_id = src.id
    on conflict do nothing;
  end if;

  -- level by level (main tasks, then subtasks, then theirs), so each parent exists first
  for t in
    with recursive tree as (
      select x.id, 1 as lvl from public.tasks x where x.project_id = src.id and x.parent_id is null
      union all
      select x.id, tree.lvl + 1 from public.tasks x join tree on x.parent_id = tree.id where tree.lvl < 10
    )
    select x.* from tree join public.tasks x on x.id = tree.id
    order by tree.lvl, x.sort_order
  loop
    insert into public.tasks (project_id, parent_id, title, description, status, priority, owner_id,
                              start_date, due_date, sort_order)
    values (v_new,
            case when t.parent_id is null then null else (v_map ->> t.parent_id::text)::uuid end,
            t.title, t.description, 'todo', t.priority,
            case when p_keep_people then t.owner_id end,
            t.start_date + v_shift, t.due_date + v_shift, t.sort_order)
    returning id into v_id;
    v_map := v_map || jsonb_build_object(t.id::text, v_id);
    if p_keep_people then
      insert into public.task_collaborators (task_id, user_id, intern_name)
      select v_id, user_id, intern_name from public.task_collaborators where task_id = t.id
      on conflict do nothing;
    end if;
  end loop;

  insert into public.task_dependencies (task_id, depends_on_id)
  select (v_map ->> d.task_id::text)::uuid, (v_map ->> d.depends_on_id::text)::uuid
  from public.task_dependencies d
  join public.tasks x on x.id = d.task_id
  where x.project_id = src.id
    and v_map ? d.task_id::text and v_map ? d.depends_on_id::text
  on conflict do nothing;

  perform set_config('i2l.copying_project', 'off', true);
  return v_new;
end $$;

create or replace function public.copy_task(
  p_task uuid, p_target_project uuid default null, p_include_subtasks boolean default true,
  p_include_comments boolean default true, p_new_title text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  src public.tasks;
  v_project uuid;
  v_same boolean;
  v_new uuid;
  sub public.tasks;
  v_new_sub uuid;
  v_map jsonb := '{}'::jsonb;
begin
  select * into src from public.tasks where id = p_task;
  if src.id is null then
    raise exception 'Task not found';
  end if;
  v_project := coalesce(p_target_project, src.project_id);
  v_same := v_project is not distinct from src.project_id;
  if not public.can_edit_project(v_project) then
    raise exception 'You do not have permission to add tasks to that project';
  end if;
  -- copied comments and collaborators should not notify people again
  perform set_config('i2l.copying', 'on', true);

  insert into public.tasks (project_id, category_id, parent_id, title, description, status, priority, owner_id,
                            start_date, due_date, created_by)
  values (v_project, src.category_id,
          case when v_same then src.parent_id else null end,
          coalesce(nullif(trim(p_new_title), ''), src.title || ' (copy)'),
          src.description, 'todo', src.priority, src.owner_id, src.start_date, src.due_date, auth.uid())
  returning id into v_new;

  insert into public.task_collaborators (task_id, user_id, intern_name)
  select v_new, user_id, intern_name from public.task_collaborators where task_id = src.id;

  if p_include_comments then
    insert into public.comments (task_id, author_id, body, created_at)
    select v_new, author_id, body, created_at from public.comments where task_id = src.id;
  end if;

  if p_include_subtasks then
    v_map := jsonb_build_object(src.id::text, v_new);
    -- every level under the task, parents before their subtasks
    for sub in
      with recursive tree as (
        select x.id, 1 as lvl from public.tasks x where x.parent_id = src.id
        union all
        select x.id, tree.lvl + 1 from public.tasks x join tree on x.parent_id = tree.id where tree.lvl < 10
      )
      select x.* from tree join public.tasks x on x.id = tree.id
      order by tree.lvl, x.sort_order
    loop
      insert into public.tasks (project_id, parent_id, title, description, status, priority, owner_id,
                                start_date, due_date, sort_order, created_by)
      values (v_project, (v_map ->> sub.parent_id::text)::uuid, sub.title, sub.description, 'todo', sub.priority, sub.owner_id,
              sub.start_date, sub.due_date, sub.sort_order, auth.uid())
      returning id into v_new_sub;
      v_map := v_map || jsonb_build_object(sub.id::text, v_new_sub);
      insert into public.task_collaborators (task_id, user_id, intern_name)
      select v_new_sub, user_id, intern_name from public.task_collaborators where task_id = sub.id;
      if p_include_comments then
        insert into public.comments (task_id, author_id, body, created_at)
        select v_new_sub, author_id, body, created_at from public.comments where task_id = sub.id;
      end if;
    end loop;
  end if;

  perform set_config('i2l.copying', 'off', true);
  return v_new;
end $$;

alter table public.tasks drop column if exists estimate_minutes;
alter table public.tasks drop column if exists section_id;
drop table if exists public.project_sections;
delete from public.app_settings where key = 'default_phases';

-- ---------------------------------------------------------------------------
-- 10. Pin the search path of the last two functions Supabase flags.
-- ---------------------------------------------------------------------------
alter function public.todo_intern_no_task() set search_path = public;
alter function public.intern_default_title() set search_path = public;

-- ---------------------------------------------------------------------------
-- 5. Functions are closed to logged-out callers unless they are meant for the sign and share
--    pages. New functions start closed too. (Signed-in people keep access, as before.)
-- ---------------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;
-- Signed-in people keep their own grants (every function but the server-only helpers has one).
grant execute on function public.esign_file_unlisted(text) to authenticated, service_role;

-- the e-sign page and the share links (no login)
grant execute on function public.esign_open(text) to anon;
grant execute on function public.esign_add_file(text, text, text, text, bigint, text) to anon;
grant execute on function public.esign_remove_file(text, uuid) to anon;
grant execute on function public.esign_submit(text, text, text, text, text) to anon;
grant execute on function public.shared_trials(text) to anon;
grant execute on function public.shared_trial(text, uuid) to anon;
grant execute on function public.shared_plant_trials(text) to anon;
grant execute on function public.shared_plant_trial(text, uuid) to anon;
-- used by the file rules when someone without a login opens or uploads e-sign files
grant execute on function public.try_uuid(text) to anon;
grant execute on function public.trial_esign_open(uuid) to anon;
grant execute on function public.trial_files_public(uuid) to anon;
grant execute on function public.esign_file_unlisted(text) to anon;
