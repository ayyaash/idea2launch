-- Work breakdown: tasks nest up to 4 levels (a main task, its subtasks, their subtasks, and one more:
-- numbered 1, 1.1, 1.1.1, 1.1.1.1). Yash, 2026-12-04.
--  * A trigger refuses a 5th level, and a task can't be moved under itself or its own subtasks.
--  * copy_project and copy_task copy every level (they used to assume two).

-- Level of a task: 1 for a main task, 2 for a subtask, and so on.
create or replace function public.task_level(p_task uuid)
returns integer language sql stable security definer set search_path = public as $$
  with recursive up as (
    select id, parent_id, 1 as n from public.tasks where id = p_task
    union all
    select t.id, t.parent_id, up.n + 1 from public.tasks t join up on t.id = up.parent_id where up.n < 20
  )
  select coalesce(max(n), 0) from up
$$;

create or replace function public.task_check_nesting()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_below integer := 0;
begin
  if new.parent_id is null then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    if new.parent_id is not distinct from old.parent_id then
      return new;
    end if;
    -- not under itself or one of its own subtasks
    if exists (
      with recursive up as (
        select id, parent_id, 1 as n from public.tasks where id = new.parent_id
        union all
        select t.id, t.parent_id, up.n + 1 from public.tasks t join up on t.id = up.parent_id where up.n < 20
      ) select 1 from up where id = new.id
    ) then
      raise exception 'A task can''t go under one of its own subtasks';
    end if;
    -- how many levels sit under the task being moved
    with recursive down as (
      select id, 0 as n from public.tasks where id = new.id
      union all
      select t.id, down.n + 1 from public.tasks t join down on t.parent_id = down.id where down.n < 20
    ) select max(n) into v_below from down;
  end if;
  if public.task_level(new.parent_id) + 1 + coalesce(v_below, 0) > 4 then
    raise exception 'Tasks can nest at most 4 levels deep (like 1.1.1.1)';
  end if;
  return new;
end $$;

drop trigger if exists tasks_check_nesting on public.tasks;
create trigger tasks_check_nesting before insert or update of parent_id on public.tasks
  for each row execute function public.task_check_nesting();

-- copy_project(): copy every level of subtasks.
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

-- Copying a task copies every level of subtasks under it.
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

  insert into public.tasks (project_id, category_id, parent_id, section_id, title, description, status, priority, owner_id,
                            start_date, due_date, created_by)
  values (v_project, src.category_id,
          case when v_same then src.parent_id else null end,
          case when v_same then src.section_id else null end,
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
