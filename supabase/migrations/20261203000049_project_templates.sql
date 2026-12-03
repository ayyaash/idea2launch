-- Project templates (Yash, 2026-12-03): a "Project Templates" page where people build templates
-- (a category, tasks, subtasks and predecessors, like a project) and start new projects from them.
-- A template is a project row with is_template = true, so the project page, task panel and
-- copy_project() all work on it unchanged. Templates never show on the dashboard, project list,
-- workload or My tasks, need no approval, and send no notifications.

alter table public.projects add column if not exists is_template boolean not null default false;
create index if not exists projects_is_template on public.projects (is_template);

-- New templates are ready straight away (no approval). Whoever adds one leads it, so they can edit it.
create or replace function public.project_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.is_service_call() then
    return new;
  end if;
  new.created_by := auth.uid();
  if new.is_template then
    if new.category_id is null then
      raise exception 'Pick a category for the template';
    end if;
    new.approval := 'approved';
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
    new.lead_id := coalesce(new.lead_id, auth.uid());
  elsif public.can_approve() then
    new.approval := 'approved';
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  else
    new.approval := 'pending';
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.lead_id := coalesce(new.lead_id, auth.uid());
  end if;
  return new;
end $$;

-- The approval fields only change through review_project(), and a template can't be turned into
-- a project (or back), which would skip the approval step.
create or replace function public.project_guard_approval()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.is_service_call() then
    return new;
  end if;
  if new.is_template is distinct from old.is_template then
    raise exception 'A template can''t be turned into a project. Use it to start a new project instead.';
  end if;
  if new.is_template and new.category_id is null then
    raise exception 'A template needs a category';
  end if;
  if (new.approval is distinct from old.approval
      or new.reviewed_by is distinct from old.reviewed_by
      or new.reviewed_at is distinct from old.reviewed_at
      or new.review_note is distinct from old.review_note)
     and coalesce(current_setting('app.project_review', true), '') <> 'on' then
    raise exception 'Use Approve or Reject to change a project''s approval';
  end if;
  return new;
end $$;

-- Nothing in a template notifies anyone (assigning a template task to someone isn't real work).
create or replace function public.notify(
  p_user uuid, p_kind text, p_title text, p_project uuid, p_task uuid
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user = auth.uid() then
    return;
  end if;
  if p_project is not null and exists (select 1 from public.projects where id = p_project and is_template) then
    return;
  end if;
  insert into public.notifications (user_id, actor_id, kind, title, project_id, task_id)
  values (p_user, auth.uid(), p_kind, p_title, p_project, p_task);
end $$;
revoke execute on function public.notify(uuid, text, text, uuid, uuid) from public, anon, authenticated;

-- Delete: projects stay Admin and Manager only; a template can also be deleted by a Project
-- Coordinator or by whoever made it.
drop policy if exists "delete" on public.projects;
create policy "delete" on public.projects for delete to authenticated using (
  public.is_manager() or (is_template and (public.can_approve() or created_by = auth.uid()))
);

-- copy_project() learns to make a template (p_as_template) and to set the category (p_category).
-- Copying a template makes a normal project (which waits for approval when a Member adds it).
drop function if exists public.copy_project(uuid, text, text, date, uuid, boolean);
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

  -- main tasks first, then subtasks (so each subtask's parent exists)
  for t in
    select * from public.tasks where project_id = src.id
    order by (parent_id is not null), sort_order
  loop
    insert into public.tasks (project_id, parent_id, title, description, status, priority, owner_id,
                              start_date, due_date, sort_order, estimate_minutes)
    values (v_new,
            case when t.parent_id is null then null else (v_map ->> t.parent_id::text)::uuid end,
            t.title, t.description, 'todo', t.priority,
            case when p_keep_people then t.owner_id end,
            t.start_date + v_shift, t.due_date + v_shift, t.sort_order, t.estimate_minutes)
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

revoke execute on function public.copy_project(uuid, text, text, date, uuid, boolean, boolean, uuid) from public, anon;
grant execute on function public.copy_project(uuid, text, text, date, uuid, boolean, boolean, uuid) to authenticated;
