-- Yash, 2026-12-03:
--  * Projects get a priority (High / Medium / Low); project lists sort by it.
--  * A task can be added without a project, but then it must have a category.
--    Subtasks follow their main task (same project, same category).
--    Anyone who adds work (not Viewers or Interns) can work on a task that has no project.

-- 1. Project priority -------------------------------------------------------------------------
alter table public.projects add column if not exists priority public.task_priority not null default 'medium';

-- 2. Tasks without a project ------------------------------------------------------------------
alter table public.tasks alter column project_id drop not null;
alter table public.tasks add column if not exists category_id uuid references public.categories(id) on delete set null;
create index if not exists tasks_category_idx on public.tasks (category_id);

-- A task with no project is still "editable" by anyone who adds work. Every task rule goes through
-- can_edit_project(task's project), so a missing project (null) means: anyone who contributes.
create or replace function public.can_edit_project(p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case when p_project is null then public.can_contribute() else
    public.is_manager()
      or (public.can_contribute() and (
            public.is_project_lead(p_project)
         or exists (select 1 from public.project_members m where m.project_id = p_project and m.user_id = auth.uid())
      ))
  end
$$;

-- Subtasks take their main task's project and category; a main task without a project needs a category.
create or replace function public.task_before_write()
returns trigger language plpgsql set search_path = public as $$
declare
  v_parent public.tasks;
begin
  if new.parent_id is not null then
    select * into v_parent from public.tasks where id = new.parent_id;
    if v_parent.id is null then
      raise exception 'Parent task not found';
    end if;
    new.project_id := v_parent.project_id;
    new.category_id := v_parent.category_id;
  elsif new.project_id is null and new.category_id is null
        and (tg_op = 'INSERT' or old.project_id is not null or old.category_id is not null) then
    raise exception 'Pick a category for a task that has no project';
  end if;
  if new.status = 'done' and (tg_op = 'INSERT' or old.status <> 'done') then
    new.completed_at := coalesce(new.completed_at, now());
  elsif new.status <> 'done' then
    new.completed_at := null;
  end if;
  return new;
end $$;

-- Subtasks follow when the main task's category changes.
create or replace function public.task_move_children()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.project_id is distinct from old.project_id or new.category_id is distinct from old.category_id then
    update public.tasks set project_id = new.project_id, category_id = new.category_id where parent_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists tasks_move_children on public.tasks;
create trigger tasks_move_children after update of project_id, category_id on public.tasks
  for each row execute function public.task_move_children();

-- No project, so nobody becomes a project member.
create or replace function public.task_owner_is_member()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.project_id is null then
    return new;
  end if;
  if new.owner_id is not null then
    insert into public.project_members (project_id, user_id) values (new.project_id, new.owner_id)
    on conflict do nothing;
  end if;
  if tg_op = 'INSERT' and auth.uid() is not null and public.can_contribute() then
    insert into public.project_members (project_id, user_id) values (new.project_id, auth.uid())
    on conflict do nothing;
  end if;
  return new;
end $$;

create or replace function public.collaborator_is_member()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.project_members (project_id, user_id)
  select t.project_id, new.user_id from public.tasks t where t.id = new.task_id and t.project_id is not null
  on conflict do nothing;
  return new;
end $$;

-- Copying a task keeps its category (needed when it has no project).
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
    for sub in select * from public.tasks where parent_id = src.id order by sort_order loop
      insert into public.tasks (project_id, parent_id, title, description, status, priority, owner_id,
                                start_date, due_date, sort_order, created_by)
      values (v_project, v_new, sub.title, sub.description, 'todo', sub.priority, sub.owner_id,
              sub.start_date, sub.due_date, sub.sort_order, auth.uid())
      returning id into v_new_sub;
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

-- Files of a task with no project go in the "no-project" folder.
drop policy if exists "attachments upload" on storage.objects;
create policy "attachments upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments' and case
    when (storage.foldername(name))[1] = 'no-project' then public.can_contribute()
    else public.can_edit_project(((storage.foldername(name))[1])::uuid) end);
