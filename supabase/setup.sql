-- Idea2Launch database setup (generated from supabase/migrations by scripts/build-setup-sql.mjs).
-- Paste this whole file into Supabase > SQL Editor > New query, then press Run. Run it once on a new project.

-- ===== 20261120000000_init.sql =====
-- Idea2Launch: initial schema
-- Paste this whole file into Supabase > SQL Editor and run it once.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('admin', 'manager', 'coordinator', 'member', 'viewer');
create type public.project_status as enum ('planning', 'active', 'on_hold', 'completed', 'cancelled');
create type public.task_status as enum ('todo', 'in_progress', 'review', 'done');
create type public.task_priority as enum ('high', 'medium', 'low');

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique check (username ~ '^[a-z0-9._-]{3,32}$'),
  full_name text not null default '',
  job_title text not null default '',
  role public.app_role not null default 'member',
  is_active boolean not null default true,
  color text not null default '#0B2A5B',
  created_at timestamptz not null default now()
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) > 0),
  color text not null default '#F26A10',
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (length(trim(code)) > 0),
  name text not null check (length(trim(name)) > 0),
  description text not null default '',
  category_id uuid references public.categories (id) on delete set null,
  status public.project_status not null default 'planning',
  lead_id uuid references public.profiles (id) on delete set null,
  start_date date,
  end_date date,
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint project_dates check (end_date is null or start_date is null or end_date >= start_date)
);

create table public.project_members (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  added_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  parent_id uuid references public.tasks (id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  description text not null default '',
  status public.task_status not null default 'todo',
  priority public.task_priority not null default 'medium',
  owner_id uuid references public.profiles (id) on delete set null,
  start_date date,
  due_date date,
  sort_order double precision not null default extract(epoch from now()),
  completed_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint task_dates check (due_date is null or start_date is null or due_date >= start_date),
  constraint task_not_own_parent check (parent_id is null or parent_id <> id)
);
create index tasks_project_idx on public.tasks (project_id);
create index tasks_parent_idx on public.tasks (parent_id);
create index tasks_owner_idx on public.tasks (owner_id);

create table public.task_collaborators (
  task_id uuid not null references public.tasks (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  primary key (task_id, user_id)
);

-- "task_id cannot start until depends_on_id is done"
create table public.task_dependencies (
  task_id uuid not null references public.tasks (id) on delete cascade,
  depends_on_id uuid not null references public.tasks (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (task_id, depends_on_id),
  constraint dependency_not_self check (task_id <> depends_on_id)
);

create table public.comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks (id) on delete cascade,
  author_id uuid references public.profiles (id) on delete set null default auth.uid(),
  body text not null check (length(trim(body)) > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index comments_task_idx on public.comments (task_id);

create table public.attachments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks (id) on delete cascade,
  file_name text not null,
  storage_path text not null unique,
  size_bytes bigint not null default 0,
  mime_type text not null default '',
  uploaded_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index attachments_task_idx on public.attachments (task_id);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete set null,
  kind text not null,
  title text not null,
  project_id uuid references public.projects (id) on delete cascade,
  task_id uuid references public.tasks (id) on delete cascade,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

create table public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

insert into public.app_settings (key, value) values
  ('overload_threshold', '25'),
  ('max_upload_mb', '10'),
  ('company_name', '"Idea2Launch"'),
  ('week_starts_on', '1');

-- ---------------------------------------------------------------------------
-- Permission helpers
-- ---------------------------------------------------------------------------
create or replace function public.my_role()
returns public.app_role language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid() and is_active
$$;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() = 'admin', false)
$$;

-- Admin and Manager have full control over all projects.
create or replace function public.is_manager()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('admin', 'manager'), false)
$$;

-- Anyone active who is not a viewer.
create or replace function public.can_contribute()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('admin', 'manager', 'coordinator', 'member'), false)
$$;

create or replace function public.is_project_lead(p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.projects where id = p_project and lead_id = auth.uid())
$$;

-- Admin/Manager, or a non-viewer who leads or is assigned to the project.
create or replace function public.can_edit_project(p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_manager()
      or (public.can_contribute() and (
            public.is_project_lead(p_project)
         or exists (select 1 from public.project_members m where m.project_id = p_project and m.user_id = auth.uid())
      ))
$$;

-- Project settings (name, dates, members): Admin/Manager or the project's lead.
create or replace function public.can_manage_project(p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_manager() or (public.can_contribute() and public.is_project_lead(p_project))
$$;

create or replace function public.task_project(p_task uuid)
returns uuid language sql stable security definer set search_path = public as $$
  select project_id from public.tasks where id = p_task
$$;

create or replace function public.is_service_call()
returns boolean language sql stable as $$
  select coalesce(current_setting('request.jwt.claims', true)::jsonb ->> 'role', '') = 'service_role'
      or auth.uid() is null
$$;

-- ---------------------------------------------------------------------------
-- Triggers: bookkeeping
-- ---------------------------------------------------------------------------
create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create trigger projects_touch before update on public.projects for each row execute function public.touch_updated_at();
create trigger tasks_touch before update on public.tasks for each row execute function public.touch_updated_at();
create trigger comments_touch before update on public.comments for each row execute function public.touch_updated_at();

-- New auth user -> profile. The very first user becomes Admin.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_username text;
  v_role public.app_role;
begin
  v_username := lower(coalesce(new.raw_user_meta_data ->> 'username', split_part(new.email, '@', 1)));
  v_username := regexp_replace(v_username, '[^a-z0-9._-]', '', 'g');
  if length(v_username) < 3 then
    v_username := v_username || substr(replace(new.id::text, '-', ''), 1, 6);
  end if;
  if exists (select 1 from public.profiles where username = v_username) then
    v_username := left(v_username, 25) || '-' || substr(replace(new.id::text, '-', ''), 1, 6);
  end if;

  if not exists (select 1 from public.profiles where role = 'admin') then
    v_role := 'admin';
  else
    v_role := coalesce((new.raw_user_meta_data ->> 'role')::public.app_role, 'member');
  end if;

  insert into public.profiles (id, username, full_name, job_title, role)
  values (
    new.id,
    v_username,
    coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), v_username),
    coalesce(new.raw_user_meta_data ->> 'job_title', ''),
    v_role
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Only admins (or the server) may change role / active flag / username.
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
  return new;
end $$;

create trigger profiles_guard before update on public.profiles
  for each row execute function public.guard_profile_update();

-- The project lead is always a project member.
create or replace function public.project_lead_is_member()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.lead_id is not null then
    insert into public.project_members (project_id, user_id) values (new.id, new.lead_id)
    on conflict do nothing;
  end if;
  return new;
end $$;

create trigger projects_lead_member after insert or update of lead_id on public.projects
  for each row execute function public.project_lead_is_member();

-- Task owner / collaborators become project members automatically.
create or replace function public.task_owner_is_member()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.owner_id is not null then
    insert into public.project_members (project_id, user_id) values (new.project_id, new.owner_id)
    on conflict do nothing;
  end if;
  return new;
end $$;

create trigger tasks_owner_member after insert or update of owner_id, project_id on public.tasks
  for each row execute function public.task_owner_is_member();

create or replace function public.collaborator_is_member()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.project_members (project_id, user_id)
  select t.project_id, new.user_id from public.tasks t where t.id = new.task_id
  on conflict do nothing;
  return new;
end $$;

create trigger collaborators_member after insert on public.task_collaborators
  for each row execute function public.collaborator_is_member();

-- Subtasks live in the same project as their parent; completed_at bookkeeping.
create or replace function public.task_before_write()
returns trigger language plpgsql as $$
declare
  v_parent_project uuid;
begin
  if new.parent_id is not null then
    select project_id into v_parent_project from public.tasks where id = new.parent_id;
    if v_parent_project is null then
      raise exception 'Parent task not found';
    end if;
    new.project_id := v_parent_project;
  end if;
  if new.status = 'done' and (tg_op = 'INSERT' or old.status <> 'done') then
    new.completed_at := coalesce(new.completed_at, now());
  elsif new.status <> 'done' then
    new.completed_at := null;
  end if;
  return new;
end $$;

create trigger tasks_before_write before insert or update on public.tasks
  for each row execute function public.task_before_write();

-- Keep subtasks in the same project when a parent moves.
create or replace function public.task_move_children()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.project_id is distinct from old.project_id then
    update public.tasks set project_id = new.project_id where parent_id = new.id;
  end if;
  return new;
end $$;

create trigger tasks_move_children after update of project_id on public.tasks
  for each row execute function public.task_move_children();

-- Block circular dependencies (A waits on B waits on A).
create or replace function public.dependency_no_cycle()
returns trigger language plpgsql as $$
begin
  if exists (
    with recursive chain(id) as (
      select new.depends_on_id
      union
      select d.depends_on_id from public.task_dependencies d join chain c on d.task_id = c.id
    )
    select 1 from chain where id = new.task_id
  ) then
    raise exception 'This dependency would create a loop';
  end if;
  return new;
end $$;

create trigger dependencies_no_cycle before insert or update on public.task_dependencies
  for each row execute function public.dependency_no_cycle();

-- ---------------------------------------------------------------------------
-- Triggers: in-app notifications
-- ---------------------------------------------------------------------------
create or replace function public.notify(
  p_user uuid, p_kind text, p_title text, p_project uuid, p_task uuid
) returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user = auth.uid() then
    return;
  end if;
  insert into public.notifications (user_id, actor_id, kind, title, project_id, task_id)
  values (p_user, auth.uid(), p_kind, p_title, p_project, p_task);
end $$;

create or replace function public.notify_task_changes()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id) then
    perform public.notify(new.owner_id, 'assigned', 'assigned you: ' || new.title, new.project_id, new.id);
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.created_by is not null and new.created_by <> coalesce(new.owner_id, '00000000-0000-0000-0000-000000000000') then
      perform public.notify(new.created_by, 'status', 'moved "' || new.title || '" to ' || replace(new.status::text, '_', ' '), new.project_id, new.id);
    end if;
    if new.status = 'done' then
      for r in
        select t.id, t.title, t.owner_id, t.project_id
        from public.task_dependencies d join public.tasks t on t.id = d.task_id
        where d.depends_on_id = new.id and t.status <> 'done'
      loop
        perform public.notify(r.owner_id, 'unblocked', 'finished "' || new.title || '", so "' || r.title || '" can start', r.project_id, r.id);
      end loop;
    end if;
  end if;
  return new;
end $$;

create trigger tasks_notify after insert or update on public.tasks
  for each row execute function public.notify_task_changes();

create or replace function public.notify_collaborator()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t record;
begin
  select id, title, project_id into t from public.tasks where id = new.task_id;
  perform public.notify(new.user_id, 'collaborator', 'added you to: ' || t.title, t.project_id, t.id);
  return new;
end $$;

create trigger collaborators_notify after insert on public.task_collaborators
  for each row execute function public.notify_collaborator();

create or replace function public.notify_comment()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t record;
  v_user uuid;
begin
  -- copied comments (from task copy) carry an explicit older timestamp; skip those
  if new.created_at < now() - interval '1 minute' then
    return new;
  end if;
  select id, title, project_id, owner_id, created_by into t from public.tasks where id = new.task_id;
  for v_user in
    select distinct u from (
      select t.owner_id as u
      union select t.created_by
      union select user_id from public.task_collaborators where task_id = new.task_id
      union select author_id from public.comments where task_id = new.task_id
    ) s where u is not null
  loop
    perform public.notify(v_user, 'comment', 'commented on: ' || t.title, t.project_id, t.id);
  end loop;
  return new;
end $$;

create trigger comments_notify after insert on public.comments
  for each row execute function public.notify_comment();

create or replace function public.notify_project_member()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p record;
begin
  select id, code, name into p from public.projects where id = new.project_id;
  perform public.notify(new.user_id, 'project', 'added you to project ' || p.code || ' · ' || p.name, p.id, null);
  return new;
end $$;

create trigger project_members_notify after insert on public.project_members
  for each row execute function public.notify_project_member();

-- ---------------------------------------------------------------------------
-- RPC: copy a task (with subtasks and comments) into the same or another project
-- ---------------------------------------------------------------------------
create or replace function public.copy_task(
  p_task uuid,
  p_target_project uuid default null,
  p_include_subtasks boolean default true,
  p_include_comments boolean default true,
  p_new_title text default null
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  src public.tasks;
  v_project uuid;
  v_new uuid;
  sub public.tasks;
  v_new_sub uuid;
begin
  select * into src from public.tasks where id = p_task;
  if src.id is null then
    raise exception 'Task not found';
  end if;
  v_project := coalesce(p_target_project, src.project_id);
  if not public.can_edit_project(v_project) then
    raise exception 'You do not have permission to add tasks to that project';
  end if;

  insert into public.tasks (project_id, parent_id, title, description, status, priority, owner_id,
                            start_date, due_date, created_by)
  values (v_project,
          case when v_project = src.project_id then src.parent_id else null end,
          coalesce(nullif(trim(p_new_title), ''), src.title || ' (copy)'),
          src.description, 'todo', src.priority, src.owner_id, src.start_date, src.due_date, auth.uid())
  returning id into v_new;

  insert into public.task_collaborators (task_id, user_id)
  select v_new, user_id from public.task_collaborators where task_id = src.id;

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
      insert into public.task_collaborators (task_id, user_id)
      select v_new_sub, user_id from public.task_collaborators where task_id = sub.id;
      if p_include_comments then
        insert into public.comments (task_id, author_id, body, created_at)
        select v_new_sub, author_id, body, created_at from public.comments where task_id = sub.id;
      end if;
    end loop;
  end if;

  return v_new;
end $$;

-- Admin: keep the storage bucket size limit in sync with the setting.
create or replace function public.set_max_upload_mb(p_mb int)
returns void language plpgsql security definer set search_path = public, storage as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change this';
  end if;
  if p_mb < 1 or p_mb > 50 then
    raise exception 'Choose a size between 1 and 50 MB';
  end if;
  insert into public.app_settings (key, value, updated_at) values ('max_upload_mb', to_jsonb(p_mb), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  update storage.buckets set file_size_limit = p_mb * 1024 * 1024 where id = 'attachments';
end $$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.tasks enable row level security;
alter table public.task_collaborators enable row level security;
alter table public.task_dependencies enable row level security;
alter table public.comments enable row level security;
alter table public.attachments enable row level security;
alter table public.notifications enable row level security;
alter table public.app_settings enable row level security;

-- Everyone signed in (and active) can see everything.
create policy "read" on public.profiles for select to authenticated using (public.my_role() is not null);
create policy "read" on public.categories for select to authenticated using (public.my_role() is not null);
create policy "read" on public.projects for select to authenticated using (public.my_role() is not null);
create policy "read" on public.project_members for select to authenticated using (public.my_role() is not null);
create policy "read" on public.tasks for select to authenticated using (public.my_role() is not null);
create policy "read" on public.task_collaborators for select to authenticated using (public.my_role() is not null);
create policy "read" on public.task_dependencies for select to authenticated using (public.my_role() is not null);
create policy "read" on public.comments for select to authenticated using (public.my_role() is not null);
create policy "read" on public.attachments for select to authenticated using (public.my_role() is not null);
create policy "read" on public.app_settings for select to authenticated using (public.my_role() is not null);
create policy "read own" on public.notifications for select to authenticated using (user_id = auth.uid());

-- Profiles: you edit your own name/title/colour; admin edits anyone (role changes guarded by trigger).
create policy "update self or admin" on public.profiles for update to authenticated
  using (id = auth.uid() or public.is_admin()) with check (id = auth.uid() or public.is_admin());

-- Categories & settings: admin panel.
create policy "manage" on public.categories for all to authenticated
  using (public.is_manager()) with check (public.is_manager());
create policy "manage" on public.app_settings for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- Projects: Admin, Manager and Coordinators create; manage via can_manage_project; delete Admin/Manager.
create policy "create" on public.projects for insert to authenticated
  with check (coalesce(public.my_role() in ('admin', 'manager', 'coordinator'), false));
create policy "update" on public.projects for update to authenticated
  using (public.can_manage_project(id)) with check (public.can_manage_project(id));
create policy "delete" on public.projects for delete to authenticated using (public.is_manager());

-- Project members: managed by Admin/Manager or the project lead.
create policy "manage" on public.project_members for all to authenticated
  using (public.can_manage_project(project_id)) with check (public.can_manage_project(project_id));

-- Tasks: anyone assigned to the project (or Admin/Manager).
create policy "create" on public.tasks for insert to authenticated with check (public.can_edit_project(project_id));
create policy "update" on public.tasks for update to authenticated
  using (public.can_edit_project(project_id)) with check (public.can_edit_project(project_id));
create policy "delete" on public.tasks for delete to authenticated
  using (public.can_manage_project(project_id) or (created_by = auth.uid() and public.can_edit_project(project_id)));

create policy "manage" on public.task_collaborators for all to authenticated
  using (public.can_edit_project(public.task_project(task_id)))
  with check (public.can_edit_project(public.task_project(task_id)));
create policy "manage" on public.task_dependencies for all to authenticated
  using (public.can_edit_project(public.task_project(task_id)))
  with check (public.can_edit_project(public.task_project(task_id))
              and public.my_role() is not null);

-- Comments: any non-viewer can comment; edit your own; delete your own (Admin/Manager can delete any).
create policy "create" on public.comments for insert to authenticated
  with check (public.can_contribute() and author_id = auth.uid());
create policy "update own" on public.comments for update to authenticated
  using (author_id = auth.uid()) with check (author_id = auth.uid());
create policy "delete" on public.comments for delete to authenticated
  using (author_id = auth.uid() or public.is_manager());

-- Attachments: project editors upload; uploader or Admin/Manager delete.
create policy "create" on public.attachments for insert to authenticated
  with check (public.can_edit_project(public.task_project(task_id)) and uploaded_by = auth.uid());
create policy "delete" on public.attachments for delete to authenticated
  using (uploaded_by = auth.uid() or public.is_manager());

-- Notifications: mark your own as read / clear them.
create policy "update own" on public.notifications for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "delete own" on public.notifications for delete to authenticated using (user_id = auth.uid());

grant execute on function public.copy_task(uuid, uuid, boolean, boolean, text) to authenticated;
grant execute on function public.set_max_upload_mb(int) to authenticated;

-- ---------------------------------------------------------------------------
-- File storage for attachments (private bucket, 10 MB per file)
-- Path layout: <project_id>/<task_id>/<random>-<file name>
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit)
values ('attachments', 'attachments', false, 10 * 1024 * 1024)
on conflict (id) do update set file_size_limit = excluded.file_size_limit;

create policy "attachments read" on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and public.my_role() is not null);
create policy "attachments upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments'
              and public.can_edit_project(((storage.foldername(name))[1])::uuid));
create policy "attachments delete" on storage.objects for delete to authenticated
  using (bucket_id = 'attachments' and (owner = auth.uid() or public.is_manager()));

-- ===== 20261120000001_phases.sql =====
-- Project phases (sections) such as "Planning" or "Testing" that group a project's tasks.

create table public.project_sections (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create index project_sections_project_idx on public.project_sections (project_id, sort_order);

alter table public.tasks add column section_id uuid references public.project_sections (id) on delete set null;

insert into public.app_settings (key, value) values
  ('default_phases', '["Planning", "Research", "Development", "Testing", "Launch"]')
on conflict (key) do nothing;

-- New projects start with the default phases from the admin settings.
create or replace function public.project_default_phases()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_list jsonb;
begin
  select value into v_list from public.app_settings where key = 'default_phases';
  if v_list is not null and jsonb_typeof(v_list) = 'array' then
    insert into public.project_sections (project_id, name, sort_order)
    select new.id, trim(x.name), x.ord::int
    from jsonb_array_elements_text(v_list) with ordinality as x(name, ord)
    where length(trim(x.name)) > 0;
  end if;
  return new;
end $$;

create trigger projects_default_phases after insert on public.projects
  for each row execute function public.project_default_phases();

-- A task's phase must belong to the task's project; subtasks follow their parent's phase.
create or replace function public.task_section_check()
returns trigger language plpgsql as $$
begin
  if new.parent_id is not null then
    select section_id into new.section_id from public.tasks where id = new.parent_id;
  end if;
  if new.section_id is not null
     and not exists (select 1 from public.project_sections s where s.id = new.section_id and s.project_id = new.project_id) then
    new.section_id := null;
  end if;
  return new;
end $$;

-- runs after tasks_before_write (alphabetical order of trigger names), which fixes project_id first
create trigger tasks_section_check before insert or update on public.tasks
  for each row execute function public.task_section_check();

create or replace function public.task_section_children()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.section_id is distinct from old.section_id then
    update public.tasks set section_id = new.section_id where parent_id = new.id;
  end if;
  return new;
end $$;

create trigger tasks_section_children after update of section_id on public.tasks
  for each row execute function public.task_section_children();

alter table public.project_sections enable row level security;
create policy "read" on public.project_sections for select to authenticated using (public.my_role() is not null);
create policy "manage" on public.project_sections for all to authenticated
  using (public.can_edit_project(project_id)) with check (public.can_edit_project(project_id));

-- copy_task: keep the phase when copying inside the same project.
create or replace function public.copy_task(
  p_task uuid,
  p_target_project uuid default null,
  p_include_subtasks boolean default true,
  p_include_comments boolean default true,
  p_new_title text default null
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
  v_same := v_project = src.project_id;
  if not public.can_edit_project(v_project) then
    raise exception 'You do not have permission to add tasks to that project';
  end if;
  -- copied comments and collaborators should not notify people again
  perform set_config('i2l.copying', 'on', true);

  insert into public.tasks (project_id, parent_id, section_id, title, description, status, priority, owner_id,
                            start_date, due_date, created_by)
  values (v_project,
          case when v_same then src.parent_id else null end,
          case when v_same then src.section_id else null end,
          coalesce(nullif(trim(p_new_title), ''), src.title || ' (copy)'),
          src.description, 'todo', src.priority, src.owner_id, src.start_date, src.due_date, auth.uid())
  returning id into v_new;

  insert into public.task_collaborators (task_id, user_id)
  select v_new, user_id from public.task_collaborators where task_id = src.id;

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
      insert into public.task_collaborators (task_id, user_id)
      select v_new_sub, user_id from public.task_collaborators where task_id = sub.id;
      if p_include_comments then
        insert into public.comments (task_id, author_id, body, created_at)
        select v_new_sub, author_id, body, created_at from public.comments where task_id = sub.id;
      end if;
    end loop;
  end if;

  perform set_config('i2l.copying', 'off', true);
  return v_new;
end $$;

create or replace function public.notify_comment()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t record;
  v_user uuid;
begin
  if coalesce(current_setting('i2l.copying', true), 'off') = 'on' then
    return new;
  end if;
  select id, title, project_id, owner_id, created_by into t from public.tasks where id = new.task_id;
  for v_user in
    select distinct u from (
      select t.owner_id as u
      union select t.created_by
      union select user_id from public.task_collaborators where task_id = new.task_id
      union select author_id from public.comments where task_id = new.task_id
    ) s where u is not null
  loop
    perform public.notify(v_user, 'comment', 'commented on: ' || t.title, t.project_id, t.id);
  end loop;
  return new;
end $$;

create or replace function public.notify_collaborator()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t record;
begin
  if coalesce(current_setting('i2l.copying', true), 'off') = 'on' then
    return new;
  end if;
  select id, title, project_id into t from public.tasks where id = new.task_id;
  perform public.notify(new.user_id, 'collaborator', 'added you to: ' || t.title, t.project_id, t.id);
  return new;
end $$;

-- ===== 20261120000002_first_login_password.sql =====
-- People must choose their own password the first time they sign in,
-- and again after an Admin resets it.

alter table public.profiles add column if not exists must_change_password boolean not null default false;

-- Only an Admin (or the server) can switch the flag on; anyone may switch their own flag off
-- through password_changed() after setting a new password.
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
  if new.must_change_password and not old.must_change_password then
    raise exception 'Only an admin can require a password change';
  end if;
  return new;
end $$;

create or replace function public.password_changed()
returns void language sql security definer set search_path = public as $$
  update public.profiles set must_change_password = false where id = auth.uid()
$$;

grant execute on function public.password_changed() to authenticated;

-- ===== 20261120000003_grants.sql =====
-- Newer Supabase projects no longer give the API roles access to new tables automatically.
-- Row level security still decides which rows each person can see or change.

grant usage on schema public to anon, authenticated, service_role;

grant select, insert, update, delete on all tables in schema public to authenticated;
grant all on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to authenticated, service_role;
grant execute on all functions in schema public to authenticated, service_role;

alter default privileges in schema public grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant usage, select on sequences to authenticated, service_role;
alter default privileges in schema public grant execute on functions to authenticated, service_role;

-- ===== 20261120000004_project_approval.sql =====
-- Everyone (except Viewers) can add projects and tasks.
-- A project added by a Member waits for approval from an Admin, Manager or Project Coordinator.
-- Only Admins and Managers delete projects; only Admins, Managers and Project Coordinators delete tasks.

alter table public.projects
  add column if not exists approval text not null default 'approved'
    check (approval in ('pending', 'approved', 'rejected')),
  add column if not exists reviewed_by uuid references public.profiles (id) on delete set null,
  add column if not exists reviewed_at timestamptz,
  add column if not exists review_note text not null default '';

-- Admin, Manager or Project Coordinator.
create or replace function public.can_approve()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() in ('admin', 'manager', 'coordinator'), false)
$$;

create or replace function public.project_is_approved(p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.projects where id = p_project and approval = 'approved')
$$;

-- New projects: approvers' projects are approved straight away; everyone else's wait.
-- The person who adds a project leads it unless they picked someone else.
create or replace function public.project_before_insert()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if public.is_service_call() then
    return new;
  end if;
  new.created_by := auth.uid();
  if public.can_approve() then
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

drop trigger if exists projects_before_insert on public.projects;
create trigger projects_before_insert before insert on public.projects
  for each row execute function public.project_before_insert();

-- The approval fields only change through review_project().
create or replace function public.project_guard_approval()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (new.approval is distinct from old.approval
      or new.reviewed_by is distinct from old.reviewed_by
      or new.reviewed_at is distinct from old.reviewed_at
      or new.review_note is distinct from old.review_note)
     and coalesce(current_setting('app.project_review', true), '') <> 'on'
     and not public.is_service_call() then
    raise exception 'Use Approve or Reject to change a project''s approval';
  end if;
  return new;
end $$;

drop trigger if exists projects_guard_approval on public.projects;
create trigger projects_guard_approval before update on public.projects
  for each row execute function public.project_guard_approval();

-- Tell the approvers when a project is waiting.
create or replace function public.notify_project_pending()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  u record;
begin
  if new.approval = 'pending' then
    for u in select id from public.profiles where is_active and role in ('admin', 'manager', 'coordinator') loop
      perform public.notify(u.id, 'approval', 'asked for approval of project ' || new.code || ' · ' || new.name, new.id, null);
    end loop;
  end if;
  return new;
end $$;

drop trigger if exists projects_notify_pending on public.projects;
create trigger projects_notify_pending after insert on public.projects
  for each row execute function public.notify_project_pending();

-- Approve or reject a project (Admin, Manager, Project Coordinator).
create or replace function public.review_project(p_project uuid, p_approve boolean, p_note text default '')
returns void language plpgsql security definer set search_path = public as $$
declare
  p record;
begin
  if not public.can_approve() then
    raise exception 'Only an admin, manager or project coordinator can approve projects';
  end if;
  select id, code, name, created_by into p from public.projects where id = p_project;
  if p.id is null then
    raise exception 'Project not found';
  end if;
  perform set_config('app.project_review', 'on', true);
  update public.projects
     set approval = case when p_approve then 'approved' else 'rejected' end,
         reviewed_by = auth.uid(), reviewed_at = now(), review_note = coalesce(trim(p_note), '')
   where id = p_project;
  perform set_config('app.project_review', '', true);
  perform public.notify(p.created_by, 'approval',
    case when p_approve then 'approved your project ' else 'did not approve your project ' end || p.code || ' · ' || p.name
      || case when coalesce(trim(p_note), '') <> '' then ' — ' || trim(p_note) else '' end,
    p.id, null);
end $$;

grant execute on function public.review_project(uuid, boolean, text) to authenticated;
grant execute on function public.can_approve() to authenticated;
grant execute on function public.project_is_approved(uuid) to authenticated;

-- Projects waiting for approval (or not approved) are seen only by approvers, their creator and their lead.
drop policy if exists "read" on public.projects;
create policy "read" on public.projects for select to authenticated using (
  public.my_role() is not null and (
    approval = 'approved' or public.can_approve() or created_by = auth.uid() or lead_id = auth.uid()
  )
);

drop policy if exists "create" on public.projects;
create policy "create" on public.projects for insert to authenticated with check (public.can_contribute());

-- Delete projects: Admin and Manager only (unchanged).
drop policy if exists "delete" on public.projects;
create policy "delete" on public.projects for delete to authenticated using (public.is_manager());

-- Tasks: anyone (except Viewers) can add a task to an approved project, or to a project they work on.
drop policy if exists "create" on public.tasks;
create policy "create" on public.tasks for insert to authenticated with check (
  public.can_edit_project(project_id)
  or (public.can_contribute() and public.project_is_approved(project_id))
);

-- Delete tasks: Admin, Manager and Project Coordinator only.
drop policy if exists "delete" on public.tasks;
create policy "delete" on public.tasks for delete to authenticated using (public.can_approve());

-- Whoever adds a task joins the project, so they can keep working on it.
create or replace function public.task_owner_is_member()
returns trigger language plpgsql security definer set search_path = public as $$
begin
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

-- ===== 20261120000005_time_tracking.sql =====
-- Time tracking: an estimate on each task, and time logs (manual entries or a running timer).
-- Totals roll up from subtasks to tasks, and from tasks to phases and projects (computed in the app).

alter table public.tasks
  add column if not exists estimate_minutes integer check (estimate_minutes is null or (estimate_minutes >= 0 and estimate_minutes <= 1000000));

create table if not exists public.time_entries (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references public.tasks (id) on delete cascade,
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  entry_date date not null default current_date,
  -- null while a timer is running
  minutes integer check (minutes is null or (minutes > 0 and minutes <= 1440)),
  started_at timestamptz,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint time_entry_has_time check (minutes is not null or started_at is not null)
);
create index if not exists time_entries_project_idx on public.time_entries (project_id, entry_date);
create index if not exists time_entries_task_idx on public.time_entries (task_id);
create index if not exists time_entries_user_idx on public.time_entries (user_id, entry_date);
-- one running timer per person
create unique index if not exists time_entries_one_timer on public.time_entries (user_id) where minutes is null;

-- Keep project_id in step with the task, and stamp updated_at.
create or replace function public.time_entry_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.project_id := (select project_id from public.tasks where id = new.task_id);
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists time_entries_before_write on public.time_entries;
create trigger time_entries_before_write before insert or update on public.time_entries
  for each row execute function public.time_entry_before_write();

-- When a task moves to another project, its time moves with it.
create or replace function public.task_move_time()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.project_id is distinct from old.project_id then
    update public.time_entries set project_id = new.project_id where task_id = new.id;
  end if;
  return new;
end $$;

drop trigger if exists tasks_move_time on public.tasks;
create trigger tasks_move_time after update of project_id on public.tasks
  for each row execute function public.task_move_time();

-- Start a timer on a task (stops any timer you already have running).
create or replace function public.start_timer(p_task uuid)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  if not public.can_edit_project(public.task_project(p_task)) then
    raise exception 'You can only track time on projects you work on';
  end if;
  perform public.stop_timer();
  insert into public.time_entries (task_id, user_id, started_at, entry_date)
  values (p_task, auth.uid(), now(), current_date)
  returning id into v_id;
  return v_id;
end $$;

-- Stop your running timer and turn it into a time log (at least 1 minute, at most 24 hours).
create or replace function public.stop_timer(p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
begin
  update public.time_entries
     set minutes = least(1440, greatest(1, ceil(extract(epoch from (now() - started_at)) / 60)::int)),
         note = coalesce(p_note, note)
   where user_id = auth.uid() and minutes is null
  returning id into v_id;
  return v_id;
end $$;

grant execute on function public.start_timer(uuid) to authenticated;
grant execute on function public.stop_timer(text) to authenticated;

alter table public.time_entries enable row level security;

-- Everyone signed in can see time (projects are open to everyone).
drop policy if exists "read" on public.time_entries;
create policy "read" on public.time_entries for select to authenticated using (public.my_role() is not null);

-- You log your own time on projects you work on. Admins and Managers can log for anyone.
drop policy if exists "create" on public.time_entries;
create policy "create" on public.time_entries for insert to authenticated with check (
  public.can_edit_project(public.task_project(task_id))
  and (user_id = auth.uid() or public.is_manager())
);

-- You edit or delete your own logs. Admins and Managers can fix anyone's.
drop policy if exists "update" on public.time_entries;
create policy "update" on public.time_entries for update to authenticated
  using (user_id = auth.uid() or public.is_manager())
  with check (user_id = auth.uid() or public.is_manager());
drop policy if exists "delete" on public.time_entries;
create policy "delete" on public.time_entries for delete to authenticated
  using (user_id = auth.uid() or public.is_manager());

grant select, insert, update, delete on public.time_entries to authenticated;
grant all on public.time_entries to service_role;

-- ===== 20261120000006_time_in_days.sql =====
-- Time is entered in working days, so one log may cover several days of work (up to 31 days).
alter table public.time_entries drop constraint if exists time_entries_minutes_check;
alter table public.time_entries add constraint time_entries_minutes_check
  check (minutes is null or (minutes > 0 and minutes <= 44640));

-- ===== 20261120000007_no_phases.sql =====
-- Projects are just tasks and subtasks: no phases.
-- New projects no longer get default phases, and existing phases are removed
-- (their tasks stay in the project; only the phase grouping goes).
drop trigger if exists projects_default_phases on public.projects;
update public.app_settings set value = '[]'::jsonb where key = 'default_phases';
delete from public.project_sections;

-- ===== 20261123000008_subtask_dates_copy_project.sql =====
-- 1) A subtask's dates must stay inside its main task's dates.
--    Setting a subtask outside them is refused; moving a main task's dates moves
--    its subtasks' dates in to fit.
-- 2) copy_project(): copy an existing project (tasks, subtasks, dependencies) as a template.

-- Clamp a date into [lo, hi] (either end may be open).
create or replace function public.clamp_date(d date, lo date, hi date)
returns date language sql immutable as $$
  select case
    when d is null then null
    when lo is not null and d < lo then lo
    when hi is not null and d > hi then hi
    else d
  end
$$;

-- Subtasks: refuse dates outside the main task's dates.
create or replace function public.task_check_parent_dates()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p record;
begin
  if new.parent_id is null then
    return new;
  end if;
  select start_date, due_date into p from public.tasks where id = new.parent_id;
  if (p.start_date is not null and (new.start_date < p.start_date or new.due_date < p.start_date))
     or (p.due_date is not null and (new.due_date > p.due_date or new.start_date > p.due_date)) then
    raise exception 'A subtask''s dates must be within its main task''s dates (% to %)',
      coalesce(to_char(p.start_date, 'DD Mon YYYY'), 'any start'), coalesce(to_char(p.due_date, 'DD Mon YYYY'), 'no due date');
  end if;
  return new;
end $$;

drop trigger if exists tasks_parent_dates on public.tasks;
create trigger tasks_parent_dates before insert or update of start_date, due_date, parent_id on public.tasks
  for each row execute function public.task_check_parent_dates();

-- Main tasks: when their dates change, pull the subtasks' dates inside.
create or replace function public.task_fit_subtask_dates()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.start_date is distinct from old.start_date or new.due_date is distinct from old.due_date then
    update public.tasks
       set start_date = public.clamp_date(start_date, new.start_date, new.due_date),
           due_date = public.clamp_date(due_date, new.start_date, new.due_date)
     where parent_id = new.id
       and (start_date is distinct from public.clamp_date(start_date, new.start_date, new.due_date)
            or due_date is distinct from public.clamp_date(due_date, new.start_date, new.due_date));
  end if;
  return new;
end $$;

drop trigger if exists tasks_fit_subtask_dates on public.tasks;
create trigger tasks_fit_subtask_dates after update of start_date, due_date on public.tasks
  for each row execute function public.task_fit_subtask_dates();

-- Fix subtasks that are already outside their main task's dates.
update public.tasks s
   set start_date = public.clamp_date(s.start_date, p.start_date, p.due_date),
       due_date = public.clamp_date(s.due_date, p.start_date, p.due_date)
  from public.tasks p
 where s.parent_id = p.id
   and (s.start_date is distinct from public.clamp_date(s.start_date, p.start_date, p.due_date)
        or s.due_date is distinct from public.clamp_date(s.due_date, p.start_date, p.due_date));

-- While a project is being copied, don't send an "assigned you" notification for every task.
create or replace function public.notify_task_changes()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  if coalesce(current_setting('i2l.copying_project', true), 'off') = 'on' then
    return new;
  end if;
  if new.owner_id is not null and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id) then
    perform public.notify(new.owner_id, 'assigned', 'assigned you: ' || new.title, new.project_id, new.id);
  end if;

  if tg_op = 'UPDATE' and new.status is distinct from old.status then
    if new.created_by is not null and new.created_by <> coalesce(new.owner_id, '00000000-0000-0000-0000-000000000000') then
      perform public.notify(new.created_by, 'status', 'moved "' || new.title || '" to ' || replace(new.status::text, '_', ' '), new.project_id, new.id);
    end if;
    if new.status = 'done' then
      for r in
        select t.id, t.title, t.owner_id, t.project_id
        from public.task_dependencies d join public.tasks t on t.id = d.task_id
        where d.depends_on_id = new.id and t.status <> 'done'
      loop
        perform public.notify(r.owner_id, 'unblocked', 'finished "' || new.title || '", so "' || r.title || '" can start', r.project_id, r.id);
      end loop;
    end if;
  end if;
  return new;
end $$;

create or replace function public.notify_collaborator()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  t record;
begin
  if coalesce(current_setting('i2l.copying', true), 'off') = 'on'
     or coalesce(current_setting('i2l.copying_project', true), 'off') = 'on' then
    return new;
  end if;
  select id, title, project_id into t from public.tasks where id = new.task_id;
  perform public.notify(new.user_id, 'collaborator', 'added you to: ' || t.title, t.project_id, t.id);
  return new;
end $$;

-- Copy a project as a template: its details, team, tasks and subtasks (as To do), task
-- collaborators and dependencies. Task dates move by the same number of days as the start date.
-- Comments, files and time logs are not copied. A copy made by a Member waits for approval,
-- like any new project.
create or replace function public.copy_project(
  p_project uuid,
  p_code text,
  p_name text,
  p_start date default null,
  p_lead uuid default null,
  p_keep_people boolean default true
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

  insert into public.projects (code, name, description, category_id, status, lead_id, start_date, end_date)
  values (upper(trim(p_code)), trim(p_name), src.description, src.category_id, 'planning',
          coalesce(p_lead, case when p_keep_people then src.lead_id end),
          coalesce(p_start, src.start_date), src.end_date + v_shift)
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
      insert into public.task_collaborators (task_id, user_id)
      select v_id, user_id from public.task_collaborators where task_id = t.id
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

grant execute on function public.copy_project(uuid, text, text, date, uuid, boolean) to authenticated;
grant execute on function public.clamp_date(date, date, date) to authenticated;

-- ===== 20261126000009_predecessor_lock.sql =====
-- Predecessors lock a task: it can't be started, sent for review or completed until every
-- predecessor is Done. Project Coordinators, Managers and Admins can override the lock.
-- (Changes made outside the app, such as in the SQL Editor, are not checked.)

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
  select string_agg('"' || p.title || '"', ', ' order by p.title) into v_waiting
  from public.task_dependencies d
  join public.tasks p on p.id = d.depends_on_id
  where d.task_id = new.id and p.status <> 'done';
  if v_waiting is not null then
    raise exception 'This task is locked until its predecessors are done: %. A Project Coordinator, Manager or Admin can unlock it.', v_waiting;
  end if;
  return new;
end $$;

drop trigger if exists tasks_predecessor_lock on public.tasks;
create trigger tasks_predecessor_lock before update of status on public.tasks
  for each row execute function public.task_check_predecessors();

-- A predecessor must be in the same project.
create or replace function public.dependency_same_project()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (select project_id from public.tasks where id = new.task_id)
     is distinct from (select project_id from public.tasks where id = new.depends_on_id) then
    raise exception 'A predecessor must be a task in the same project';
  end if;
  return new;
end $$;

drop trigger if exists dependencies_same_project on public.task_dependencies;
create trigger dependencies_same_project before insert or update on public.task_dependencies
  for each row execute function public.dependency_same_project();

-- ===== 20261126000010_trials.sql =====
-- R&D Trials: a log of mould trials, viewed month by month.
create table if not exists public.trials (
  id uuid primary key default gen_random_uuid(),
  planned_date date not null,
  actual_date date,
  mould text not null default '',
  purpose text not null default '',
  project_id uuid references public.projects (id) on delete set null,
  owner_id uuid references public.profiles (id) on delete set null,
  status text not null default 'planned' check (status in ('planned', 'done', 'postponed', 'cancelled')),
  doc_url text not null default '',
  feedback text not null default '',
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists trials_planned_idx on public.trials (planned_date);

-- "Done" follows the actual date: filling it in marks a planned trial done, clearing it
-- puts a done trial back to planned.
create or replace function public.trial_status_from_dates()
returns trigger language plpgsql as $$
begin
  if new.actual_date is not null and new.status = 'planned' then new.status := 'done'; end if;
  if new.actual_date is null and new.status = 'done' then new.status := 'planned'; end if;
  return new;
end $$;
drop trigger if exists trials_status on public.trials;
create trigger trials_status before insert or update on public.trials
  for each row execute function public.trial_status_from_dates();
drop trigger if exists trials_touch on public.trials;
create trigger trials_touch before update on public.trials
  for each row execute function public.touch_updated_at();

alter table public.trials enable row level security;
drop policy if exists "read" on public.trials;
drop policy if exists "create" on public.trials;
drop policy if exists "edit" on public.trials;
drop policy if exists "delete" on public.trials;
-- everyone signed in can see trials
create policy "read" on public.trials for select to authenticated using (public.my_role() is not null);
-- everyone except Viewers can add
create policy "create" on public.trials for insert to authenticated
  with check (public.can_contribute() and created_by = auth.uid());
-- people edit their own (or ones assigned to them); Coordinators, Managers and Admins edit any
create policy "edit" on public.trials for update to authenticated
  using (created_by = auth.uid() or owner_id = auth.uid() or public.can_approve())
  with check (public.can_contribute());
create policy "delete" on public.trials for delete to authenticated
  using (created_by = auth.uid() or public.can_approve());
grant select, insert, update, delete on public.trials to authenticated;
grant all on public.trials to service_role;

-- ===== 20261127000011_birthdays.sql =====
-- Birthdays: day and month only (no year is stored, so nobody's age is shown).
alter table public.profiles add column if not exists birth_month smallint check (birth_month between 1 and 12);
alter table public.profiles add column if not exists birth_day smallint check (birth_day between 1 and 31);
-- set once the person has answered (or skipped) the "when's your birthday?" question
alter table public.profiles add column if not exists birthday_asked boolean not null default false;
alter table public.profiles drop constraint if exists profiles_birthday_pair;
alter table public.profiles add constraint profiles_birthday_pair
  check ((birth_month is null) = (birth_day is null)
    and (birth_day is null or birth_day <= case when birth_month = 2 then 29 when birth_month in (4, 6, 9, 11) then 30 else 31 end));

-- ===== 20261127000012_intern_role.sql =====
-- Intern role: interns see everything, can't create tasks or projects, but can move tasks
-- they own (or help on) through To do / In progress / Review / Done and comment on them.
alter type public.app_role add value if not exists 'intern' after 'member';

-- (text comparisons below, so this file also runs in one go in the SQL Editor)
create or replace function public.is_intern()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role()::text = 'intern', false)
$$;

create or replace function public.intern_on_task(p_task uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_intern() and exists (
    select 1 from public.tasks t where t.id = p_task
      and (t.owner_id = auth.uid() or exists (select 1 from public.task_collaborators c where c.task_id = t.id and c.user_id = auth.uid())))
$$;

-- interns update their own tasks...
drop policy if exists "intern status" on public.tasks;
create policy "intern status" on public.tasks for update to authenticated
  using (public.intern_on_task(id)) with check (public.intern_on_task(id));

-- ...but only the status: everything else stays as the assigner set it.
create or replace function public.intern_status_only()
returns trigger language plpgsql as $$
begin
  if public.is_intern() and (
       new.title is distinct from old.title or new.description is distinct from old.description
    or new.owner_id is distinct from old.owner_id or new.priority is distinct from old.priority
    or new.start_date is distinct from old.start_date or new.due_date is distinct from old.due_date
    or new.project_id is distinct from old.project_id or new.parent_id is distinct from old.parent_id
    or new.sort_order is distinct from old.sort_order) then
    raise exception 'Interns can only change the status of their tasks';
  end if;
  return new;
end $$;
drop trigger if exists tasks_intern_status_only on public.tasks;
create trigger tasks_intern_status_only before update on public.tasks
  for each row execute function public.intern_status_only();

-- interns comment on their own tasks
drop policy if exists "intern comment" on public.comments;
create policy "intern comment" on public.comments for insert to authenticated
  with check (author_id = auth.uid() and public.intern_on_task(task_id));

-- ===== 20261128000013_intern_name.sql =====
-- Shared intern logins: a task assigned to an intern account records which intern it is for.
alter table public.tasks add column if not exists intern_name text not null default '';

-- interns still change only the status (intern_name included)
create or replace function public.intern_status_only()
returns trigger language plpgsql as $$
begin
  if public.is_intern() and (
       new.title is distinct from old.title or new.description is distinct from old.description
    or new.owner_id is distinct from old.owner_id or new.priority is distinct from old.priority
    or new.start_date is distinct from old.start_date or new.due_date is distinct from old.due_date
    or new.project_id is distinct from old.project_id or new.parent_id is distinct from old.parent_id
    or new.sort_order is distinct from old.sort_order or new.intern_name is distinct from old.intern_name) then
    raise exception 'Interns can only change the status of their tasks';
  end if;
  return new;
end $$;

-- ===== 20261129000014_project_codes.sql =====
-- Project codes RD-YY-CC-NN: two-digit start year, category short code, number from 01
-- within each category and year (Yash, 2026-11-29).
alter table public.categories add column if not exists short_code text not null default '';
create unique index if not exists categories_short_code_key
  on public.categories (upper(short_code)) where short_code <> '';

update public.categories c set short_code = v.code
from (values
  ('Pens', 'PN'), ('Back to School', 'BS'), ('Edu Toy', 'ET'), ('Books', 'BK'),
  ('Office & Others', 'OF'), ('Colours', 'CL'), ('Customized orders', 'CO'), ('Bag', 'BG'),
  ('5s Related', '5S'), ('R&D other', 'RO'), ('Growth', 'GR')
) as v(name, code)
where c.name = v.name and c.short_code = '';

-- Two letters from a name, like the app's initials(): first letters of the first two words,
-- or the first two letters of a single word.
create or replace function public.name_initials(p_name text)
returns text language sql immutable as $$
  select case
    when w is null or cardinality(w) = 0 then 'XX'
    when cardinality(w) = 1 then rpad(left(w[1], 2), 2, 'X')
    else left(w[1], 1) || left(w[2], 1)
  end
  from (select array_remove(regexp_split_to_array(trim(regexp_replace(upper(coalesce(p_name, '')), '[^A-Z0-9 ]', ' ', 'g')), '\s+'), '') as w) x
$$;

-- Renumber every existing project, in the order the projects were added.
-- A category with no short code falls back to the initials of its name (as the app does),
-- and numbering runs per code prefix, so categories that end up with the same letters
-- never produce the same project code.
with coded as (
  select p.id, p.created_at,
    'RD-' || to_char(coalesce(p.start_date, p.created_at::date), 'YY') || '-'
      || coalesce(nullif(upper(c.short_code), ''), public.name_initials(c.name), 'XX') || '-' as prefix
  from public.projects p
  left join public.categories c on c.id = p.category_id
), numbered as (
  select id, prefix || lpad(row_number() over (partition by prefix order by created_at, id)::text, 2, '0') as new_code
  from coded
)
update public.projects p set code = n.new_code
from numbered n where n.id = p.id and p.code <> n.new_code;

-- ===== 20261129000015_trial_request_date.sql =====
-- R&D Trials: every trial has a request date (required). The planned date is optional and
-- can be filled in later. Trials are listed by month on the planned date, or the request
-- date while no planned date is set.
alter table public.trials add column if not exists request_date date;
update public.trials set request_date = created_at::date where request_date is null;
alter table public.trials alter column request_date set default current_date;
alter table public.trials alter column request_date set not null;
alter table public.trials alter column planned_date drop not null;
alter table public.trials add column if not exists list_date date
  generated always as (coalesce(planned_date, request_date)) stored;
create index if not exists trials_list_idx on public.trials (list_date);

-- ===== 20261129000016_trial_intern_name.sql =====
-- R&D Trials: when a shared intern account is responsible, record which intern it is for.
alter table public.trials add column if not exists intern_name text not null default '';

-- ===== 20261130000017_project_code_initials.sql =====
-- Same helper as in 20261129000014 (that file was fixed for fresh installs: categories
-- without a short code fall back to their initials, and numbering runs per code prefix).
-- This brings the helper to databases that ran the earlier version of 0014, and gives
-- any category still missing a short code its initials when they're free.
create or replace function public.name_initials(p_name text)
returns text language sql immutable as $$
  select case
    when w is null or cardinality(w) = 0 then 'XX'
    when cardinality(w) = 1 then rpad(left(w[1], 2), 2, 'X')
    else left(w[1], 1) || left(w[2], 1)
  end
  from (select array_remove(regexp_split_to_array(trim(regexp_replace(upper(coalesce(p_name, '')), '[^A-Z0-9 ]', ' ', 'g')), '\s+'), '') as w) x
$$;

update public.categories c set short_code = public.name_initials(c.name)
where c.short_code = ''
  and not exists (select 1 from public.categories o where upper(o.short_code) = public.name_initials(c.name))
  and (select count(*) from public.categories d where d.short_code = '' and public.name_initials(d.name) = public.name_initials(c.name)) = 1;

-- ===== 20261130000018_personal_todos.sql =====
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

-- ===== 20261201000019_task_trials.sql =====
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

-- ===== 20261201000020_trial_details.sql =====
-- R&D Trials: a detail page for each trial, with a running feedback log, any number of
-- document links, and the trial's result.
alter table public.trials add column if not exists result text not null default '';
alter table public.trials drop constraint if exists trials_result_check;
alter table public.trials add constraint trials_result_check check (result in ('', 'pass', 'fail', 'retrial'));

-- Feedback notes, newest last. Everyone except Viewers and Interns can add, and so can the
-- person responsible for the trial (an intern account too). People delete their own;
-- Coordinators, Managers and Admins delete any.
create table if not exists public.trial_notes (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null references public.trials (id) on delete cascade,
  author_id uuid default auth.uid() references public.profiles (id) on delete set null,
  body text not null check (length(btrim(body)) > 0),
  created_at timestamptz not null default now()
);
create index if not exists trial_notes_trial_idx on public.trial_notes (trial_id, created_at);

-- Document links (SharePoint, OneDrive, Drive…). Same rules as notes.
create table if not exists public.trial_links (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null references public.trials (id) on delete cascade,
  url text not null check (url ~* '^https?://'),
  label text not null default '',
  added_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists trial_links_trial_idx on public.trial_links (trial_id, created_at);

alter table public.trial_notes enable row level security;
alter table public.trial_links enable row level security;
drop policy if exists "read" on public.trial_notes;
drop policy if exists "create" on public.trial_notes;
drop policy if exists "delete" on public.trial_notes;
create policy "read" on public.trial_notes for select to authenticated using (public.my_role() is not null);
create policy "create" on public.trial_notes for insert to authenticated
  with check (author_id = auth.uid() and (public.can_contribute()
    or exists (select 1 from public.trials t where t.id = trial_id and t.owner_id = auth.uid())));
create policy "delete" on public.trial_notes for delete to authenticated
  using (author_id = auth.uid() or public.can_approve());
drop policy if exists "read" on public.trial_links;
drop policy if exists "create" on public.trial_links;
drop policy if exists "delete" on public.trial_links;
create policy "read" on public.trial_links for select to authenticated using (public.my_role() is not null);
create policy "create" on public.trial_links for insert to authenticated
  with check (added_by = auth.uid() and (public.can_contribute()
    or exists (select 1 from public.trials t where t.id = trial_id and t.owner_id = auth.uid())));
create policy "delete" on public.trial_links for delete to authenticated
  using (added_by = auth.uid() or public.can_approve());
grant select, insert, delete on public.trial_notes, public.trial_links to authenticated;
grant all on public.trial_notes, public.trial_links to service_role;

-- ===== 20261201000021_trial_forms.sql =====
-- R&D Trials: digital trial forms (phase 1).
-- Every trial can carry a filled-in form. When creating a trial people say whether it is an
-- MPT (Main Plant Trial). An MPT carries the MPT cover sheet; any other trial picks its form
-- type (Injection Moulding, Blow Moulding, Foiling, Screen Printing or General).
-- Old trials keep working with no form (form_type '').
alter table public.trials add column if not exists is_mpt boolean not null default false;
alter table public.trials add column if not exists form_type text not null default '';
alter table public.trials drop constraint if exists trials_form_type_check;
alter table public.trials add constraint trials_form_type_check
  check (form_type in ('', 'injection', 'blow', 'foiling', 'screen', 'general'));
-- the filled-in values, as { version, header: {...}, values: {...}, ... } (see src/lib/trialForms.ts)
alter table public.trials add column if not exists form_data jsonb not null default '{}'::jsonb;
-- an MPT's child trials (one per process step); used from phase 3
alter table public.trials add column if not exists parent_id uuid references public.trials (id) on delete set null;
create index if not exists trials_parent_idx on public.trials (parent_id) where parent_id is not null;
-- an MPT has no form type of its own
alter table public.trials drop constraint if exists trials_mpt_form_check;
alter table public.trials add constraint trials_mpt_form_check check (not is_mpt or form_type = '');

-- Photos on a trial form (machine setting screens…) go in the attachments bucket under
-- trials/<trial id>/…  Anyone who can edit the trial can upload; everyone signed in can read
-- (the bucket's read policy); the uploader or a Manager/Admin can delete (its delete policy).
create or replace function public.can_edit_trial(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trials t
    where t.id = p_trial
      and (t.created_by = auth.uid() or t.owner_id = auth.uid() or public.can_approve())
  ) and public.my_role() is not null
$$;
grant execute on function public.can_edit_trial(uuid) to authenticated;

drop policy if exists "trial photos upload" on storage.objects;
create policy "trial photos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments'
              and (storage.foldername(name))[1] = 'trials'
              and public.can_edit_trial(((storage.foldername(name))[2])::uuid));

-- Saving a form goes through this function so the person responsible can fill it in even
-- when they can't edit the trial itself (an intern account).
create or replace function public.save_trial_form(p_trial uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.can_edit_trial(p_trial) then
    raise exception 'Only the person who added this trial, the person responsible, and Project Coordinators, Managers and Admins can fill in its form.';
  end if;
  if jsonb_typeof(p_data) <> 'object' then
    raise exception 'The form data is not valid.';
  end if;
  update public.trials set form_data = p_data where id = p_trial;
end $$;
grant execute on function public.save_trial_form(uuid, jsonb) to authenticated;

-- ===== 20261201000022_trial_esign.sql =====
-- R&D Trials: e-sign (phase 2) and a share link for completed trials.
--
-- E-sign: from a trial form, people ask departments to sign. Each department (or role, such as
-- an MPT department's Representative and Manager) gets its own unique link. Whoever holds the link
-- can fill in only that department's area: their name, OK or Failed, remarks, files, and a drawn or
-- uploaded signature. No login is needed: the link is the key (Yash, 2026-12-01).
-- "Approved by" / "Authorized by" can sign only after every department asked has signed.
-- Once anyone has signed, the form's values are locked; a Manager or Admin can remove a signature.
--
-- Share link: an Admin can turn on one secret link that shows completed (Done) trials and their
-- forms, read only, to anyone who has it.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.trial_signoffs (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null references public.trials (id) on delete cascade,
  slot text not null,                       -- e.g. 'production', 'inm:dh', 'qa:manager', 'approved'
  slot_label text not null,                 -- e.g. 'Production', 'INM · D.H.', 'Approved by'
  final boolean not null default false,     -- Approved by / Authorized by: sign after the departments
  requested_name text not null default '',  -- who is asked to sign (typed), '' = anyone with the link
  token text not null unique default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  signed_at timestamptz,
  signer_name text not null default '',
  result text not null default '' check (result in ('', 'ok', 'failed')),
  remarks text not null default '',
  signature text not null default '',       -- PNG data URL
  unique (trial_id, slot)
);
create index if not exists trial_signoffs_trial_idx on public.trial_signoffs (trial_id);

create table if not exists public.trial_form_files (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null references public.trials (id) on delete cascade,
  signoff_id uuid references public.trial_signoffs (id) on delete set null,
  path text not null,
  name text not null,
  mime text not null default '',
  size bigint not null default 0,
  uploaded_by uuid references public.profiles (id) on delete set null default auth.uid(),
  uploaded_by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists trial_form_files_trial_idx on public.trial_form_files (trial_id);

alter table public.trial_signoffs enable row level security;
alter table public.trial_form_files enable row level security;

-- Signed-in people see sign-offs but never the link tokens (those come from trial_signoff_links).
revoke all on public.trial_signoffs from anon, authenticated;
grant select (id, trial_id, slot, slot_label, final, requested_name, created_by, created_at,
              signed_at, signer_name, result, remarks, signature) on public.trial_signoffs to authenticated;
grant all on public.trial_signoffs to service_role;
drop policy if exists "read" on public.trial_signoffs;
create policy "read" on public.trial_signoffs for select to authenticated using (public.my_role() is not null);

revoke all on public.trial_form_files from anon;
drop policy if exists "read" on public.trial_form_files;
create policy "read" on public.trial_form_files for select to authenticated using (public.my_role() is not null);
drop policy if exists "add" on public.trial_form_files;
create policy "add" on public.trial_form_files for insert to authenticated
  with check (public.can_edit_trial(trial_id) and uploaded_by = auth.uid() and signoff_id is null);
drop policy if exists "remove" on public.trial_form_files;
create policy "remove" on public.trial_form_files for delete to authenticated
  using (uploaded_by = auth.uid() or public.is_manager());

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.try_uuid(p text)
returns uuid language plpgsql immutable as $$
begin
  return p::uuid;
exception when others then
  return null;
end $$;

-- The share link's secret, or '' when sharing is off.
create or replace function public.public_trials_token()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select value->>'token' from public.app_settings where key = 'public_trials'), '')
$$;
revoke execute on function public.public_trials_token() from public, anon, authenticated;

-- Files of a trial can be opened without login while a department still has to sign it, or when
-- it is a completed trial and the share link is on.
create or replace function public.trial_files_public(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_trial is not null and (
    exists (select 1 from public.trial_signoffs s where s.trial_id = p_trial and s.signed_at is null)
    or (exists (select 1 from public.trials t where t.id = p_trial and t.status = 'done')
        and length(public.public_trials_token()) >= 20))
$$;
grant execute on function public.trial_files_public(uuid) to anon, authenticated;

create or replace function public.trial_esign_open(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trial_signoffs s where s.trial_id = p_trial and s.signed_at is null)
$$;
grant execute on function public.trial_esign_open(uuid) to anon, authenticated;

-- Storage: e-sign uploads go in trials/<trial id>/esign/… ; reading trial files without login
-- follows trial_files_public. (Signed-in people already read the whole bucket.)
drop policy if exists "esign upload" on storage.objects;
create policy "esign upload" on storage.objects for insert to anon
  with check (bucket_id = 'attachments'
              and (storage.foldername(name))[1] = 'trials'
              and (storage.foldername(name))[3] = 'esign'
              and public.trial_esign_open(public.try_uuid((storage.foldername(name))[2])));
drop policy if exists "trial files public read" on storage.objects;
create policy "trial files public read" on storage.objects for select to anon
  using (bucket_id = 'attachments'
         and (storage.foldername(name))[1] = 'trials'
         and public.trial_files_public(public.try_uuid((storage.foldername(name))[2])));

-- Everything a form needs to be shown: the trial, its project, header numbers, sign-offs, files.
create or replace function public.trial_bundle(p_trial uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'trial', to_jsonb(t) - 'created_by',
    'owner_name', coalesce(nullif(t.intern_name, ''), o.full_name, ''),
    'project', case when p.id is null then null else jsonb_build_object('code', p.code, 'name', p.name) end,
    'headers', coalesce((select value from public.app_settings where key = 'trial_form_headers'), '{}'::jsonb),
    'company', coalesce((select value from public.app_settings where key = 'company_name'), '""'::jsonb),
    'signoffs', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'trial_id', s.trial_id, 'slot', s.slot, 'slot_label', s.slot_label, 'final', s.final,
        'requested_name', s.requested_name, 'created_at', s.created_at, 'signed_at', s.signed_at,
        'signer_name', s.signer_name, 'result', s.result, 'remarks', s.remarks, 'signature', s.signature)
        order by s.created_at) from public.trial_signoffs s where s.trial_id = t.id), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at)
        from public.trial_form_files f where f.trial_id = t.id), '[]'::jsonb))
  from public.trials t
  left join public.profiles o on o.id = t.owner_id
  left join public.projects p on p.id = t.project_id
  where t.id = p_trial
$$;
revoke execute on function public.trial_bundle(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Asking for signatures (signed in)
-- ---------------------------------------------------------------------------
-- p_slots: [{ "slot": "production", "label": "Production", "final": false, "name": "Nimal" }, …]
-- Creates a link for each slot not asked yet (or updates the typed name of one still waiting).
create or replace function public.request_trial_esign(p_trial uuid, p_slots jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  if not public.can_edit_trial(p_trial) then
    raise exception 'Only the person who added this trial, the person responsible, and Project Coordinators, Managers and Admins can ask for signatures.';
  end if;
  if not exists (select 1 from public.trials where id = p_trial and (is_mpt or form_type <> '')) then
    raise exception 'This trial has no form to sign.';
  end if;
  for x in select * from jsonb_array_elements(coalesce(p_slots, '[]'::jsonb)) loop
    if coalesce(x->>'slot', '') = '' or coalesce(x->>'label', '') = '' then continue; end if;
    insert into public.trial_signoffs (trial_id, slot, slot_label, final, requested_name)
    values (p_trial, x->>'slot', x->>'label', coalesce((x->>'final')::boolean, false), trim(coalesce(x->>'name', '')))
    on conflict (trial_id, slot) do update set requested_name = excluded.requested_name
      where public.trial_signoffs.signed_at is null;
  end loop;
end $$;
grant execute on function public.request_trial_esign(uuid, jsonb) to authenticated;

-- The links (tokens) of a trial's sign-offs, for the people who can ask for signatures.
create or replace function public.trial_signoff_links(p_trial uuid)
returns table (id uuid, token text) language sql stable security definer set search_path = public as $$
  select s.id, s.token from public.trial_signoffs s
  where s.trial_id = p_trial and public.can_edit_trial(p_trial)
$$;
grant execute on function public.trial_signoff_links(uuid) to authenticated;

-- Cancel a link that hasn't been signed, or (Managers and Admins) remove a signature.
create or replace function public.remove_trial_signoff(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare s public.trial_signoffs;
begin
  select * into s from public.trial_signoffs where id = p_id;
  if not found then return; end if;
  if s.signed_at is not null and not public.is_manager() then
    raise exception 'Only Managers and Admins can remove a signature.';
  end if;
  if s.signed_at is null and not public.can_edit_trial(s.trial_id) then
    raise exception 'Only the person who added this trial, the person responsible, and Project Coordinators, Managers and Admins can cancel a sign link.';
  end if;
  delete from public.trial_signoffs where id = p_id;
end $$;
grant execute on function public.remove_trial_signoff(uuid) to authenticated;

-- Once anyone has signed, the form's values stay as they were signed.
create or replace function public.save_trial_form(p_trial uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.can_edit_trial(p_trial) then
    raise exception 'Only the person who added this trial, the person responsible, and Project Coordinators, Managers and Admins can fill in its form.';
  end if;
  if exists (select 1 from public.trial_signoffs where trial_id = p_trial and signed_at is not null) then
    raise exception 'This form has been signed, so it can''t be changed. A Manager or Admin can remove the signatures to change it.';
  end if;
  if jsonb_typeof(p_data) <> 'object' then
    raise exception 'The form data is not valid.';
  end if;
  update public.trials set form_data = p_data where id = p_trial;
end $$;
grant execute on function public.save_trial_form(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Signing (anyone with the link, no login)
-- ---------------------------------------------------------------------------
create or replace function public.esign_open(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.trial_signoffs;
begin
  select * into s from public.trial_signoffs where token = p_token;
  if not found or length(coalesce(p_token, '')) < 32 then return null; end if;
  return public.trial_bundle(s.trial_id) || jsonb_build_object(
    'me', jsonb_build_object('id', s.id, 'slot', s.slot, 'slot_label', s.slot_label, 'final', s.final,
                             'requested_name', s.requested_name, 'signed_at', s.signed_at),
    'waiting_for', case when s.final then coalesce((select jsonb_agg(o.slot_label order by o.created_at)
        from public.trial_signoffs o where o.trial_id = s.trial_id and not o.final and o.signed_at is null), '[]'::jsonb)
      else '[]'::jsonb end);
end $$;
grant execute on function public.esign_open(text) to anon, authenticated;

create or replace function public.esign_add_file(p_token text, p_path text, p_name text, p_mime text, p_size bigint, p_uploader text)
returns void language plpgsql security definer set search_path = public as $$
declare s public.trial_signoffs;
begin
  select * into s from public.trial_signoffs where token = p_token;
  if not found then raise exception 'This sign link is not valid any more.'; end if;
  if s.signed_at is not null then raise exception 'This part of the form has already been signed.'; end if;
  if trim(coalesce(p_uploader, '')) = '' then raise exception 'Type your name before adding files.'; end if;
  if p_path not like 'trials/' || s.trial_id || '/esign/%' then raise exception 'The file is in the wrong place.'; end if;
  insert into public.trial_form_files (trial_id, signoff_id, path, name, mime, size, uploaded_by, uploaded_by_name)
  values (s.trial_id, s.id, p_path, left(p_name, 200), left(coalesce(p_mime, ''), 120), coalesce(p_size, 0), null,
          left(trim(p_uploader), 120) || ' (' || s.slot_label || ')');
end $$;
grant execute on function public.esign_add_file(text, text, text, text, bigint, text) to anon, authenticated;

create or replace function public.esign_remove_file(p_token text, p_file uuid)
returns text language plpgsql security definer set search_path = public as $$
declare s public.trial_signoffs; v_path text;
begin
  select * into s from public.trial_signoffs where token = p_token;
  if not found or s.signed_at is not null then raise exception 'Files can''t be removed after signing.'; end if;
  delete from public.trial_form_files where id = p_file and signoff_id = s.id returning path into v_path;
  return v_path;
end $$;
grant execute on function public.esign_remove_file(text, uuid) to anon, authenticated;

create or replace function public.esign_submit(p_token text, p_name text, p_result text, p_remarks text, p_signature text)
returns void language plpgsql security definer set search_path = public as $$
declare s public.trial_signoffs; t public.trials; v_title text; u uuid;
begin
  select * into s from public.trial_signoffs where token = p_token for update;
  if not found then raise exception 'This sign link is not valid any more.'; end if;
  if s.signed_at is not null then raise exception 'This part of the form has already been signed.'; end if;
  if trim(coalesce(p_name, '')) = '' then raise exception 'Type your name.'; end if;
  if coalesce(p_result, '') not in ('ok', 'failed') then raise exception 'Choose OK or Failed.'; end if;
  if p_result = 'failed' and trim(coalesce(p_remarks, '')) = '' then raise exception 'Write why the trial failed in the remarks.'; end if;
  if coalesce(p_signature, '') not like 'data:image/png;base64,%' or length(p_signature) > 600000 then
    raise exception 'Add your signature.';
  end if;
  if s.final and exists (select 1 from public.trial_signoffs o where o.trial_id = s.trial_id and not o.final and o.signed_at is null) then
    raise exception 'Every department has to sign before %.', lower(s.slot_label);
  end if;
  update public.trial_signoffs
     set signed_at = now(), signer_name = left(trim(p_name), 120), result = p_result,
         remarks = left(trim(coalesce(p_remarks, '')), 4000), signature = p_signature
   where id = s.id;

  -- let the trial's owner and whoever added it know
  select * into t from public.trials where id = s.trial_id;
  v_title := s.slot_label || ' signed the trial form for ' || coalesce(nullif(t.mould, ''), 'a trial')
             || case when p_result = 'failed' then ' and marked it Failed' else ' (OK)' end;
  for u in select distinct x from unnest(array[t.owner_id, t.created_by]) x where x is not null loop
    insert into public.notifications (user_id, actor_id, kind, title, project_id)
    values (u, null, 'trial_signed', left(v_title, 300), t.project_id);
  end loop;
end $$;
grant execute on function public.esign_submit(text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Share link for completed trials (read only, no login)
-- ---------------------------------------------------------------------------
create or replace function public.shared_trials(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if length(public.public_trials_token()) < 20 or p_token is distinct from public.public_trials_token() then
    return null;
  end if;
  return jsonb_build_object(
    'company', coalesce((select value from public.app_settings where key = 'company_name'), '""'::jsonb),
    'trials', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'mould', t.mould, 'purpose', t.purpose, 'request_date', t.request_date,
        'planned_date', t.planned_date, 'actual_date', t.actual_date, 'result', t.result,
        'is_mpt', t.is_mpt, 'form_type', t.form_type,
        'owner_name', coalesce(nullif(t.intern_name, ''), o.full_name, ''),
        'project', case when p.id is null then null else jsonb_build_object('code', p.code, 'name', p.name) end,
        'signed', (select count(*) from public.trial_signoffs s where s.trial_id = t.id and s.signed_at is not null),
        'files', (select count(*) from public.trial_form_files f where f.trial_id = t.id))
        order by coalesce(t.actual_date, t.planned_date, t.request_date) desc)
      from public.trials t
      left join public.profiles o on o.id = t.owner_id
      left join public.projects p on p.id = t.project_id
      where t.status = 'done'), '[]'::jsonb));
end $$;
grant execute on function public.shared_trials(text) to anon, authenticated;

create or replace function public.shared_trial(p_token text, p_trial uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if length(public.public_trials_token()) < 20 or p_token is distinct from public.public_trials_token() then
    return null;
  end if;
  if not exists (select 1 from public.trials where id = p_trial and status = 'done') then return null; end if;
  return public.trial_bundle(p_trial);
end $$;
grant execute on function public.shared_trial(text, uuid) to anon, authenticated;

-- ===== 20261201000023_trial_numbers.sql =====
-- R&D Trials: automatic trial numbers TR-YY-MM-NN (Yash, 2026-12-01).
-- YY = 2-digit year and MM = 2-digit month of the trial's request date; NN counts up from 01 and
-- starts again at 01 each month (a 100th trial in a month gets 100). The number is given when the
-- trial is added and never changes, even if its dates are edited later.
alter table public.trials add column if not exists trial_no text;

-- number the trials that already exist, in request-date order within each month
with n as (
  select id,
         'TR-' || to_char(request_date, 'YY-MM') || '-' ||
         lpad(row_number() over (partition by to_char(request_date, 'YYMM') order by request_date, created_at, id)::text, 2, '0') as no
  from public.trials
  where trial_no is null
)
update public.trials t set trial_no = n.no from n where n.id = t.id;

alter table public.trials alter column trial_no set not null;
create unique index if not exists trials_trial_no_key on public.trials (trial_no);

create or replace function public.trial_number()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_prefix text; v_next int;
begin
  if tg_op = 'UPDATE' then
    new.trial_no := old.trial_no;   -- a trial keeps its number
    return new;
  end if;
  v_prefix := 'TR-' || to_char(coalesce(new.request_date, current_date), 'YY-MM') || '-';
  perform pg_advisory_xact_lock(hashtext('trial_no ' || v_prefix));
  select coalesce(max(substring(trial_no from length(v_prefix) + 1)::int), 0) + 1 into v_next
    from public.trials where trial_no like v_prefix || '%' and substring(trial_no from length(v_prefix) + 1) ~ '^\d+$';
  new.trial_no := v_prefix || lpad(v_next::text, 2, '0');
  return new;
end $$;

drop trigger if exists trials_number on public.trials;
create trigger trials_number before insert or update of trial_no on public.trials
  for each row execute function public.trial_number();

-- the share page lists the trial numbers too
create or replace function public.shared_trials(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if length(public.public_trials_token()) < 20 or p_token is distinct from public.public_trials_token() then
    return null;
  end if;
  return jsonb_build_object(
    'company', coalesce((select value from public.app_settings where key = 'company_name'), '""'::jsonb),
    'trials', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'trial_no', t.trial_no, 'mould', t.mould, 'purpose', t.purpose, 'request_date', t.request_date,
        'planned_date', t.planned_date, 'actual_date', t.actual_date, 'result', t.result,
        'is_mpt', t.is_mpt, 'form_type', t.form_type,
        'owner_name', coalesce(nullif(t.intern_name, ''), o.full_name, ''),
        'project', case when p.id is null then null else jsonb_build_object('code', p.code, 'name', p.name) end,
        'signed', (select count(*) from public.trial_signoffs s where s.trial_id = t.id and s.signed_at is not null),
        'files', (select count(*) from public.trial_form_files f where f.trial_id = t.id))
        order by coalesce(t.actual_date, t.planned_date, t.request_date) desc)
      from public.trials t
      left join public.profiles o on o.id = t.owner_id
      left join public.projects p on p.id = t.project_id
      where t.status = 'done'), '[]'::jsonb));
end $$;

-- ===== 20261201000030_audit_fixes.sql =====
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

-- ===== 20261201000031_events.sql =====
-- R&D Events: a simple shared team calendar. Anyone who adds work (not Viewers or Interns) can
-- add an event and invite people. Everyone signed in sees every event. Invitees get a bell
-- notification and an in-app popup (until they close it). Birthdays stay on the same calendar,
-- drawn from profiles, so they need nothing here.

create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(btrim(title)) between 1 and 200),
  description text not null default '',
  location text not null default '',
  event_date date not null,
  start_time time,               -- null = all day
  end_time time,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists events_date_idx on public.events (event_date);

create table if not exists public.event_invites (
  event_id uuid not null references public.events (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  seen_at timestamptz,           -- the invitee closed the popup or opened the event
  created_at timestamptz not null default now(),
  primary key (event_id, user_id)
);
create index if not exists event_invites_user_idx on public.event_invites (user_id);

-- Bell notifications can point at an event.
alter table public.notifications add column if not exists event_id uuid references public.events (id) on delete cascade;

drop trigger if exists events_touch on public.events;
create trigger events_touch before update on public.events for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------------------
-- Who can do what: the organiser, or an Admin, Manager or Project Coordinator, edits an event.
-- ---------------------------------------------------------------------------
create or replace function public.can_edit_event(p_event uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.can_approve()
      or (public.can_contribute() and exists (select 1 from public.events e where e.id = p_event and e.created_by = auth.uid()))
$$;
revoke execute on function public.can_edit_event(uuid) from public, anon;
grant execute on function public.can_edit_event(uuid) to authenticated;

alter table public.events enable row level security;
alter table public.event_invites enable row level security;

drop policy if exists "read" on public.events;
drop policy if exists "create" on public.events;
drop policy if exists "change" on public.events;
drop policy if exists "remove" on public.events;
create policy "read" on public.events for select to authenticated using (public.my_role() is not null);
create policy "create" on public.events for insert to authenticated
  with check (public.can_contribute() and created_by = auth.uid());
create policy "change" on public.events for update to authenticated
  using (public.can_edit_event(id)) with check (public.can_edit_event(id));
create policy "remove" on public.events for delete to authenticated using (public.can_edit_event(id));

drop policy if exists "read" on public.event_invites;
drop policy if exists "invite" on public.event_invites;
drop policy if exists "seen" on public.event_invites;
drop policy if exists "uninvite" on public.event_invites;
create policy "read" on public.event_invites for select to authenticated using (public.my_role() is not null);
create policy "invite" on public.event_invites for insert to authenticated
  with check (public.can_edit_event(event_id) and seen_at is null);
-- Invitees mark their own invite as seen (only seen_at can change, see grants).
create policy "seen" on public.event_invites for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "uninvite" on public.event_invites for delete to authenticated using (public.can_edit_event(event_id));

revoke all on public.events, public.event_invites from anon, authenticated;
grant select, insert, delete on public.events to authenticated;
grant update (title, description, location, event_date, start_time, end_time) on public.events to authenticated;
grant select, insert, delete on public.event_invites to authenticated;
grant update (seen_at) on public.event_invites to authenticated;
grant all on public.events, public.event_invites to service_role;

-- ---------------------------------------------------------------------------
-- Notifications. Written only by these triggers (they run as the owner), never by a person directly.
-- ---------------------------------------------------------------------------
create or replace function public.notify_event(p_user uuid, p_kind text, p_title text, p_event uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_user is null or p_user = auth.uid() then
    return;
  end if;
  insert into public.notifications (user_id, actor_id, kind, title, event_id)
  values (p_user, auth.uid(), p_kind, p_title, p_event);
end $$;
revoke execute on function public.notify_event(uuid, text, text, uuid) from public, anon, authenticated;

create or replace function public.event_when(p_date date, p_time time)
returns text language sql stable set search_path = public as $$
  select to_char(p_date, 'FMDD Mon') || case when p_time is not null then ' at ' || to_char(p_time, 'HH24:MI') else '' end
$$;

-- New invite: tell the invitee.
create or replace function public.event_invite_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  e record;
begin
  select id, title, event_date, start_time into e from public.events where id = new.event_id;
  if e.id is not null then
    perform public.notify_event(new.user_id, 'event_invite',
      'invited you to "' || e.title || '" on ' || public.event_when(e.event_date, e.start_time), e.id);
  end if;
  return new;
end $$;
drop trigger if exists event_invites_notify on public.event_invites;
create trigger event_invites_notify after insert on public.event_invites
  for each row execute function public.event_invite_notify();

-- Moved, renamed or new place: tell everyone invited, and show them the popup again.
create or replace function public.event_change_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  if (new.event_date, new.start_time, new.end_time, new.title, new.location)
     is distinct from (old.event_date, old.start_time, old.end_time, old.title, old.location) then
    for r in select user_id from public.event_invites where event_id = new.id loop
      perform public.notify_event(r.user_id, 'event_change', 'changed "' || new.title || '": now '
        || public.event_when(new.event_date, new.start_time)
        || case when new.location <> '' then ', ' || new.location else '' end, new.id);
    end loop;
    update public.event_invites set seen_at = null where event_id = new.id and user_id is distinct from auth.uid();
  end if;
  return new;
end $$;
drop trigger if exists events_change_notify on public.events;
create trigger events_change_notify after update on public.events
  for each row execute function public.event_change_notify();

-- Deleted: tell everyone invited that it's cancelled (the note stays after the event is gone).
create or replace function public.event_cancel_notify()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  r record;
begin
  for r in select user_id from public.event_invites where event_id = old.id loop
    perform public.notify_event(r.user_id, 'event_cancel',
      'cancelled "' || old.title || '" (' || public.event_when(old.event_date, old.start_time) || ')', null);
  end loop;
  return old;
end $$;
drop trigger if exists events_cancel_notify on public.events;
create trigger events_cancel_notify before delete on public.events
  for each row execute function public.event_cancel_notify();

revoke execute on function public.event_invite_notify(), public.event_change_notify(), public.event_cancel_notify()
  from public, anon, authenticated;

-- ===== 20261202000040_birthday_thanked.sql =====
-- Happy-birthday popup shows once per birthday: when the person closes it ("Thank you!"),
-- we store which birthday they were celebrating, so it stays closed on every device until next year.
alter table public.profiles add column if not exists birthday_thanked_on date;

-- ===== 20261202000041_interns.sql =====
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

-- ===== 20261202000042_intern_login.sql =====
-- Each intern is bound to one of the Intern logins. "Which intern are you?" on a login lists only
-- the interns bound to it, and an Intern login sees only its own interns' to-dos.
-- An intern not bound yet (added before this change) shows on every Intern login until someone
-- picks their login on My account → Interns.
alter table public.interns add column if not exists login_id uuid references public.profiles (id) on delete set null;
create index if not exists interns_login_idx on public.interns (login_id);

-- only an Intern login can be picked
create or replace function public.intern_login_check()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.login_id is not null and not exists (select 1 from public.profiles p where p.id = new.login_id and p.role::text = 'intern') then
    raise exception 'Pick an Intern login for this intern.';
  end if;
  return new;
end $$;
drop trigger if exists interns_login_check on public.interns;
create trigger interns_login_check before insert or update of login_id on public.interns
  for each row execute function public.intern_login_check();

/** Can the signed-in person see (and work on) this intern's to-dos? */
create or replace function public.can_see_intern(p_intern uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_intern is not null and exists (
    select 1 from public.interns i where i.id = p_intern and (
      (public.is_intern() and (i.login_id = auth.uid() or i.login_id is null))
      or public.sees_all_interns()
      or i.supervisor_id = auth.uid()))
$$;

-- ===== 20261202000043_intern_remove_transfer.sql =====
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

-- ===== 20261202000044_intern_job_title.sql =====
-- Intern logins get the job title "R&D Intern" unless someone types another one.
create or replace function public.intern_default_title()
returns trigger language plpgsql as $$
begin
  if new.role::text = 'intern' and btrim(coalesce(new.job_title, '')) = '' then
    new.job_title := 'R&D Intern';
  end if;
  return new;
end $$;
drop trigger if exists profiles_intern_title on public.profiles;
create trigger profiles_intern_title before insert or update of role, job_title on public.profiles
  for each row execute function public.intern_default_title();

update public.profiles set job_title = 'R&D Intern' where role::text = 'intern' and btrim(job_title) = '';

-- ===== 20261202000045_intern_shared_supervisors.sql =====
-- An intern can report to more than one member. interns.supervisor_id stays the main supervisor
-- (who added them); intern_supervisors lists the other members the intern is shared with.
-- Everyone sharing an intern has the same rights: see and add to their to-dos, rename them,
-- pick their login, transfer their work and remove them.
create table if not exists public.intern_supervisors (
  intern_id uuid not null references public.interns (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  added_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (intern_id, user_id)
);
create index if not exists intern_supervisors_user_idx on public.intern_supervisors (user_id);

/** Is the signed-in person one of this intern's supervisors (main or shared)? */
create or replace function public.supervises_intern(p_intern uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.interns i where i.id = p_intern and i.supervisor_id = auth.uid())
      or exists (select 1 from public.intern_supervisors s where s.intern_id = p_intern and s.user_id = auth.uid())
$$;

-- only people who add work (not Viewers or Intern logins) can be supervisors
create or replace function public.intern_supervisor_check()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from public.profiles p where p.id = new.user_id and p.role::text in ('admin', 'manager', 'coordinator', 'member') and p.is_active) then
    raise exception 'Only members (not Viewers or Intern logins) can share an intern.';
  end if;
  if exists (select 1 from public.interns i where i.id = new.intern_id and i.supervisor_id = new.user_id) then
    raise exception 'That person already supervises this intern.';
  end if;
  return new;
end $$;
drop trigger if exists intern_supervisors_check on public.intern_supervisors;
create trigger intern_supervisors_check before insert or update on public.intern_supervisors
  for each row execute function public.intern_supervisor_check();

alter table public.intern_supervisors enable row level security;
drop policy if exists "read" on public.intern_supervisors;
drop policy if exists "share" on public.intern_supervisors;
drop policy if exists "unshare" on public.intern_supervisors;
create policy "read" on public.intern_supervisors for select to authenticated using (public.my_role() is not null);
create policy "share" on public.intern_supervisors for insert to authenticated
  with check (public.can_contribute() and (public.supervises_intern(intern_id) or public.sees_all_interns()));
-- a supervisor shares and unshares; anyone can take themselves off
create policy "unshare" on public.intern_supervisors for delete to authenticated
  using (user_id = auth.uid() or (public.can_contribute() and (public.supervises_intern(intern_id) or public.sees_all_interns())));
grant select, insert, delete on public.intern_supervisors to authenticated;
grant all on public.intern_supervisors to service_role;

-- every rule that named the supervisor now covers shared supervisors too
create or replace function public.can_see_intern(p_intern uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_intern is not null and exists (
    select 1 from public.interns i where i.id = p_intern and (
      (public.is_intern() and (i.login_id = auth.uid() or i.login_id is null))
      or public.sees_all_interns()
      or public.supervises_intern(i.id)))
$$;

drop policy if exists "edit" on public.interns;
create policy "edit" on public.interns for update to authenticated
  using (public.supervises_intern(id) or public.sees_all_interns())
  with check (public.can_contribute() and (public.supervises_intern(id) or public.sees_all_interns()));
drop policy if exists "remove" on public.interns;
create policy "remove" on public.interns for delete to authenticated
  using (public.can_contribute() and (public.supervises_intern(id) or public.sees_all_interns()));

create or replace function public.transfer_intern_work(p_from uuid, p_to uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  f public.interns; t public.interns; n_tasks int; n_trials int; n_todos int;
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
  update public.trials set intern_name = t.name, owner_id = coalesce(t.login_id, owner_id)
    where intern_name = f.name and status in ('planned', 'postponed');
  get diagnostics n_trials = row_count;
  update public.todos set intern_id = t.id where intern_id = f.id and status <> 'done';
  get diagnostics n_todos = row_count;
  return jsonb_build_object('tasks', n_tasks, 'trials', n_trials, 'todos', n_todos);
end $$;

-- ===== 20261202000046_trial_categories.sql =====
-- R&D Trials by category (Yash, 2026-12-02): every trial has a category, and its number starts with
-- the category's short code instead of TR: CC-YY-MM-NN, e.g. PN-26-12-01.
-- YY-MM come from the request date as before; NN counts from 01 within each category and month.
-- A trial keeps its number, unless its category is changed: then it takes the next number in the new category.
alter table public.trials add column if not exists category_id uuid references public.categories (id) on delete set null;
create index if not exists trials_category_idx on public.trials (category_id);

-- The letters a category puts in front of a trial number (as in project codes).
create or replace function public.category_letters(p_category uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(nullif(upper(trim(c.short_code)), ''), public.name_initials(c.name)) from public.categories c where c.id = p_category), 'XX')
$$;

-- Existing trials: the category of their project; trials inside an MPT take the MPT's;
-- trials with no project go under "R&D other".
update public.trials t set category_id = p.category_id
  from public.projects p where p.id = t.project_id and t.category_id is null;
update public.trials k set category_id = m.category_id
  from public.trials m where m.id = k.parent_id and k.category_id is null;
update public.trials set category_id = (select id from public.categories where name = 'R&D other' limit 1)
  where category_id is null;

-- Renumber the existing trials, in request-date order within each category and month.
drop trigger if exists trials_number on public.trials;
with n as (
  select id, public.category_letters(category_id) || '-' || to_char(request_date, 'YY-MM') || '-' as prefix, request_date, created_at
  from public.trials
), numbered as (
  select id, prefix || lpad(row_number() over (partition by prefix order by request_date, created_at, id)::text, 2, '0') as no
  from n
)
update public.trials t set trial_no = numbered.no from numbered where numbered.id = t.id and t.trial_no <> numbered.no;

create or replace function public.trial_number()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_prefix text; v_next int;
begin
  if tg_op = 'UPDATE' and new.category_id is not distinct from old.category_id then
    new.trial_no := old.trial_no;   -- a trial keeps its number
    return new;
  end if;
  v_prefix := public.category_letters(new.category_id) || '-' || to_char(coalesce(new.request_date, current_date), 'YY-MM') || '-';
  perform pg_advisory_xact_lock(hashtext('trial_no ' || v_prefix));
  select coalesce(max(substring(trial_no from length(v_prefix) + 1)::int), 0) + 1 into v_next
    from public.trials where trial_no like v_prefix || '%' and substring(trial_no from length(v_prefix) + 1) ~ '^\d+$' and id <> new.id;
  new.trial_no := v_prefix || lpad(v_next::text, 2, '0');
  return new;
end $$;

create trigger trials_number before insert or update of trial_no, category_id on public.trials
  for each row execute function public.trial_number();

-- ===== 20261203000047_collaborator_intern_name.sql =====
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

-- ===== 20261203000048_plants.sql =====
-- Plants (Yash, 2026-12-03): every trial says which plant it is for. Plants are managed in the
-- Admin panel (Admins and Managers). Each plant can have its own secret, view-only link that shows
-- that plant's trials and their forms to anyone who has it (no login). Only Admins make the links.

create table if not exists public.plants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 40),
  description text not null default '' check (length(description) <= 200),
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists plants_name_key on public.plants (lower(trim(name)));
alter table public.plants enable row level security;
drop policy if exists "read" on public.plants;
create policy "read" on public.plants for select to authenticated using (public.my_role() is not null);
drop policy if exists "manage" on public.plants;
create policy "manage" on public.plants for all to authenticated using (public.is_manager()) with check (public.is_manager());
grant select, insert, update, delete on public.plants to authenticated;
grant all on public.plants to service_role;

-- The plants Yash named.
insert into public.plants (name, sort_order)
select v.name, v.n from (values ('INM/BLO', 0), ('ASS', 1), ('GLU', 2), ('PRI', 3), ('GROWTH', 4)) as v(name, n)
where not exists (select 1 from public.plants p where lower(trim(p.name)) = lower(v.name));

-- One view-only link per plant. Kept apart from plants so only Admins can read the secrets.
create table if not exists public.plant_shares (
  plant_id uuid primary key references public.plants (id) on delete cascade,
  token text not null unique check (length(token) >= 20),
  created_at timestamptz not null default now()
);
alter table public.plant_shares enable row level security;
drop policy if exists "admins" on public.plant_shares;
create policy "admins" on public.plant_shares for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.plant_shares to authenticated;
grant all on public.plant_shares to service_role;

alter table public.trials add column if not exists plant_id uuid references public.plants (id) on delete set null;
create index if not exists trials_plant_idx on public.trials (plant_id);

-- The plant a share link opens (null when the link is wrong or was turned off).
create or replace function public.plant_for_token(p_token text)
returns uuid language sql stable security definer set search_path = public as $$
  select s.plant_id from public.plant_shares s where length(coalesce(p_token, '')) >= 20 and s.token = p_token
$$;
revoke execute on function public.plant_for_token(text) from public, anon, authenticated;

-- Files of a trial can be opened without login while a department still has to sign it, when it is
-- a completed trial and the share link is on, or when its plant has a share link.
create or replace function public.trial_files_public(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_trial is not null and (
    exists (select 1 from public.trial_signoffs s where s.trial_id = p_trial and s.signed_at is null)
    or (exists (select 1 from public.trials t where t.id = p_trial and t.status = 'done')
        and length(public.public_trials_token()) >= 20)
    or exists (select 1 from public.trials t join public.plant_shares s on s.plant_id = t.plant_id where t.id = p_trial))
$$;
grant execute on function public.trial_files_public(uuid) to anon, authenticated;

-- The form bundle also names the trial's plant (the MPT cover sheet shows it).
create or replace function public.trial_bundle(p_trial uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'trial', to_jsonb(t) - 'created_by',
    'owner_name', coalesce(nullif(t.intern_name, ''), o.full_name, ''),
    'project', case when p.id is null then null else jsonb_build_object('code', p.code, 'name', p.name) end,
    'plant', coalesce(pl.name, ''),
    'headers', coalesce((select value from public.app_settings where key = 'trial_form_headers'), '{}'::jsonb),
    'company', coalesce((select value from public.app_settings where key = 'company_name'), '""'::jsonb),
    'signoffs', coalesce((select jsonb_agg(jsonb_build_object(
        'id', s.id, 'trial_id', s.trial_id, 'slot', s.slot, 'slot_label', s.slot_label, 'final', s.final,
        'requested_name', s.requested_name, 'created_at', s.created_at, 'signed_at', s.signed_at,
        'signer_name', s.signer_name, 'result', s.result, 'remarks', s.remarks, 'signature', s.signature)
        order by s.created_at) from public.trial_signoffs s where s.trial_id = t.id), '[]'::jsonb),
    'files', coalesce((select jsonb_agg(to_jsonb(f) order by f.created_at)
        from public.trial_form_files f where f.trial_id = t.id), '[]'::jsonb))
  from public.trials t
  left join public.profiles o on o.id = t.owner_id
  left join public.projects p on p.id = t.project_id
  left join public.plants pl on pl.id = t.plant_id
  where t.id = p_trial
$$;
revoke execute on function public.trial_bundle(uuid) from public, anon, authenticated;

-- A plant's share page: every trial of the plant (any status), newest first, read only.
create or replace function public.shared_plant_trials(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_plant uuid := public.plant_for_token(p_token);
begin
  if v_plant is null then return null; end if;
  return jsonb_build_object(
    'plant', (select jsonb_build_object('name', pl.name, 'description', pl.description) from public.plants pl where pl.id = v_plant),
    'trials', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'trial_no', t.trial_no, 'mould', t.mould, 'purpose', t.purpose, 'request_date', t.request_date,
        'planned_date', t.planned_date, 'actual_date', t.actual_date, 'status', t.status, 'result', t.result,
        'is_mpt', t.is_mpt, 'form_type', t.form_type,
        'owner_name', coalesce(nullif(t.intern_name, ''), o.full_name, ''),
        'project', case when p.id is null then null else jsonb_build_object('code', p.code, 'name', p.name) end,
        'signed', (select count(*) from public.trial_signoffs s where s.trial_id = t.id and s.signed_at is not null),
        'files', (select count(*) from public.trial_form_files f where f.trial_id = t.id))
        order by coalesce(t.actual_date, t.planned_date, t.request_date) desc, t.trial_no desc)
      from public.trials t
      left join public.profiles o on o.id = t.owner_id
      left join public.projects p on p.id = t.project_id
      where t.plant_id = v_plant), '[]'::jsonb));
end $$;
revoke execute on function public.shared_plant_trials(text) from public;
grant execute on function public.shared_plant_trials(text) to anon, authenticated;

create or replace function public.shared_plant_trial(p_token text, p_trial uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_plant uuid := public.plant_for_token(p_token);
begin
  if v_plant is null or not exists (select 1 from public.trials where id = p_trial and plant_id = v_plant) then return null; end if;
  return public.trial_bundle(p_trial);
end $$;
revoke execute on function public.shared_plant_trial(text, uuid) from public;
grant execute on function public.shared_plant_trial(text, uuid) to anon, authenticated;

-- ===== 20261203000049_project_templates.sql =====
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

-- ===== 20261203000050_project_priority_loose_tasks.sql =====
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

-- ===== 20261203000060_purchase_requests.sql =====
-- Payment tracking (Yash, 2026-12-03): R&D purchase requests (PRs), like the "PR Data For R&D"
-- Excel sheet. One row per PR; a PR can hold several asset lines (description, old and new asset
-- code, order no), kept in `items`. Numbered 1, 2, 3… within each financial year (April to March).
-- Everyone signed in except Interns sees them; everyone except Viewers and Interns adds them.

create table if not exists public.purchase_requests (
  id uuid primary key default gen_random_uuid(),
  seq int not null default 0,
  -- the year the financial year starts in (2026 = 2026/27), from the month
  fy int not null default 0,
  -- the month the PR belongs to (always the 1st)
  month date not null,
  category text not null default 'local' check (category in ('local', 'capex', 'import')),
  responsible_id uuid references public.profiles (id) on delete set null,
  cost_center text not null default '' check (length(cost_center) <= 80),
  gl text not null default '' check (length(gl) <= 40),
  usd_amount numeric(14, 2),
  pr_value numeric(16, 2),
  pr_date date,
  pr_no text not null default '' check (length(pr_no) <= 40),
  pr_status text not null default 'pending' check (pr_status in ('pending', 'done', 'cancelled')),
  po_no text not null default '' check (length(po_no) <= 40),
  grn_status text not null default '' check (grn_status in ('', 'pending', 'done', 'cancelled')),
  -- [{ "description", "old_asset", "new_asset", "order_no" }]
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 50),
  notes text not null default '' check (length(notes) <= 2000),
  project_id uuid references public.projects (id) on delete set null,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists purchase_requests_fy_idx on public.purchase_requests (fy, seq);

-- Month is always the 1st; the financial year follows it; a new PR (or one moved to another
-- financial year) gets the next number in that year.
create or replace function public.purchase_request_number()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.month := date_trunc('month', new.month)::date;
  new.fy := case when extract(month from new.month) >= 4 then extract(year from new.month)::int
                 else extract(year from new.month)::int - 1 end;
  if tg_op = 'INSERT' or new.fy <> old.fy then
    perform pg_advisory_xact_lock(hashtext('purchase_requests'), new.fy);
    new.seq := coalesce((select max(seq) from public.purchase_requests where fy = new.fy), 0) + 1;
  else
    new.seq := old.seq;
  end if;
  return new;
end $$;
drop trigger if exists purchase_requests_number on public.purchase_requests;
create trigger purchase_requests_number before insert or update on public.purchase_requests
  for each row execute function public.purchase_request_number();
drop trigger if exists purchase_requests_touch on public.purchase_requests;
create trigger purchase_requests_touch before update on public.purchase_requests
  for each row execute function public.touch_updated_at();

alter table public.purchase_requests enable row level security;
drop policy if exists "read" on public.purchase_requests;
drop policy if exists "create" on public.purchase_requests;
drop policy if exists "edit" on public.purchase_requests;
drop policy if exists "delete" on public.purchase_requests;
create policy "read" on public.purchase_requests for select to authenticated
  using (coalesce(public.my_role() <> 'intern', false));
create policy "create" on public.purchase_requests for insert to authenticated
  with check (public.can_contribute() and created_by = auth.uid());
-- the person who added it, the person responsible, and Coordinators, Managers and Admins edit it
create policy "edit" on public.purchase_requests for update to authenticated
  using (public.can_contribute() and (created_by = auth.uid() or responsible_id = auth.uid() or public.can_approve()))
  with check (public.can_contribute());
create policy "delete" on public.purchase_requests for delete to authenticated
  using (public.can_contribute() and (created_by = auth.uid() or public.can_approve()));
grant select, insert, update, delete on public.purchase_requests to authenticated;
grant all on public.purchase_requests to service_role;

-- ===== 20261204000061_planner_delete_projects.sql =====
-- Network Planners (role value 'coordinator', shown as "Network Planner" since 2026-12-04) can
-- delete projects, like Admins and Managers (Yash, 2026-12-04). Templates keep their own rule:
-- whoever made one can delete it too.
drop policy if exists "delete" on public.projects;
create policy "delete" on public.projects for delete to authenticated using (
  public.can_approve() or (is_template and created_by = auth.uid())
);

-- Network Planners can also edit any project, like Admins and Managers (Yash, 2026-12-04):
-- project details, people, and the tasks in it.
create or replace function public.can_manage_project(p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.can_approve() or (public.can_contribute() and public.is_project_lead(p_project))
$$;

create or replace function public.can_edit_project(p_project uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select case when p_project is null then public.can_contribute() else
    public.can_approve()
      or (public.can_contribute() and (
            public.is_project_lead(p_project)
         or exists (select 1 from public.project_members m where m.project_id = p_project and m.user_id = auth.uid())
      ))
  end
$$;

-- ===== 20261204000062_task_nesting.sql =====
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

-- ===== 20261204000063_pri_trial_forms.sql =====
-- PRI plant trial sheets (Yash, 2026-12-04): the five "Material/Machine / Trial Run Validation Form"
-- sheets become trial form types. Their layout lives in src/lib/trialForms.ts (PRI_FORMS);
-- the database only has to accept the new form_type values.
alter table public.trials drop constraint if exists trials_form_type_check;
alter table public.trials add constraint trials_form_type_check
  check (form_type in ('', 'injection', 'blow', 'foiling', 'screen', 'general',
                       'pri_ink', 'pri_board', 'pri_reel', 'pri_glue', 'pri_varnish'));

-- The PRI forms are offered for trials at the PRI plant (already on the live database; kept for new ones).
insert into public.plants (name, sort_order)
select 'PRI', coalesce((select max(sort_order) + 1 from public.plants), 0)
where not exists (select 1 from public.plants p where lower(trim(p.name)) = 'pri');

-- ===== 20261206000064_audit_fixes_2.sql =====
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

-- ===== 20261207000065_trial_in_progress.sql =====
-- Trials get an "In progress" status (Yash, 2026-12-07), set from the status pill in the Trials list.

alter table public.trials drop constraint if exists trials_status_check;
alter table public.trials add constraint trials_status_check
  check (status in ('planned', 'in_progress', 'done', 'postponed', 'cancelled'));

-- An actual trial date still means the trial is done, also from In progress.
create or replace function public.trial_status_from_dates()
returns trigger language plpgsql as $$
begin
  if new.actual_date is not null and new.status in ('planned', 'in_progress') then new.status := 'done'; end if;
  if new.actual_date is null and new.status = 'done' then new.status := 'planned'; end if;
  return new;
end $$;

-- Transferring an intern's work also moves their in-progress trials.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.transfer_intern_work(uuid, uuid)'::regprocedure);
  n := replace(d, 'status in (''planned'', ''postponed'')', 'status in (''planned'', ''in_progress'', ''postponed'')');
  if n <> d then execute n; end if;
end $$;

-- ===== 20261207000070_trial_reminders.sql =====
-- Trial reminders (Yash, 2026-12-07): the trial's responsible person gets a bell notification the day
-- before the planned trial date and on the day itself, and a popup in the app until they close it.
-- Done, cancelled and postponed trials get no reminders.
--
-- The app asks for the reminders when it opens (and again when the date changes while it is open):
-- trial_reminders() writes them for the signed-in person only, once per trial, kind and day.

alter table public.notifications add column if not exists trial_id uuid references public.trials (id) on delete cascade;
-- the day a reminder is for (so a trial moved to another date reminds again)
alter table public.notifications add column if not exists remind_date date;
create unique index if not exists notifications_trial_reminder_once
  on public.notifications (user_id, trial_id, kind, remind_date) where trial_id is not null and remind_date is not null;

create or replace function public.trial_reminders(p_today date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  d date;
  n integer;
begin
  if auth.uid() is null then return 0; end if;
  -- the browser's own date (time zones), but never more than a day from the server's
  d := least(greatest(coalesce(p_today, current_date), current_date - 1), current_date + 1);
  insert into public.notifications (user_id, actor_id, kind, title, trial_id, project_id, remind_date)
  select auth.uid(), null,
         case when t.planned_date = d then 'trial_today' else 'trial_tomorrow' end,
         case when t.planned_date = d then 'Trial today: ' else 'Trial tomorrow: ' end
           || coalesce(nullif(t.trial_no, ''), 'trial')
           || coalesce(' · ' || nullif(t.mould, ''), '')
           || coalesce(' (' || nullif(t.intern_name, '') || ')', ''),
         t.id, t.project_id, t.planned_date
  from public.trials t
  where t.owner_id = auth.uid()
    and t.planned_date in (d, d + 1)
    and t.status not in ('done', 'cancelled', 'postponed')
  on conflict (user_id, trial_id, kind, remind_date) where trial_id is not null and remind_date is not null do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.trial_reminders(date) from public, anon;
grant execute on function public.trial_reminders(date) to authenticated;

-- ===== 20261207000072_trial_share_links.sql =====
-- Trial share links (Yash, 2026-12-07): "when share trial share all the trial, also I need more control
-- like selecting plants when sharing (one or multiple)".
-- One kind of view-only link replaces the two old ones (the single "completed trials" link and the
-- one-link-per-plant). Admins make as many links as they need; each link names the plants it shows
-- (one, several, or all plants). A link shows EVERY trial of those plants, whatever its status, with
-- its form, signatures and attachments, read only and with no login.
-- The old links keep working: their secrets move into the new table.

create table if not exists public.trial_shares (
  id uuid primary key default gen_random_uuid(),
  token text not null unique check (length(token) >= 20),
  name text not null default '' check (length(name) <= 80),
  -- true: every trial, also trials with no plant. false: only the plants in trial_share_plants.
  all_plants boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create table if not exists public.trial_share_plants (
  share_id uuid not null references public.trial_shares (id) on delete cascade,
  plant_id uuid not null references public.plants (id) on delete cascade,
  primary key (share_id, plant_id)
);
create index if not exists trial_share_plants_plant_idx on public.trial_share_plants (plant_id);

alter table public.trial_shares enable row level security;
alter table public.trial_share_plants enable row level security;
drop policy if exists "admins" on public.trial_shares;
create policy "admins" on public.trial_shares for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admins" on public.trial_share_plants;
create policy "admins" on public.trial_share_plants for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.trial_shares, public.trial_share_plants to authenticated;
grant all on public.trial_shares, public.trial_share_plants to service_role;

-- Move the old links over (same secrets, so links already sent keep working).
do $$
declare v_token text; r record; v_id uuid;
begin
  if to_regclass('public.plant_shares') is not null then
    for r in select s.plant_id, s.token, s.created_at, pl.name from public.plant_shares s join public.plants pl on pl.id = s.plant_id loop
      if not exists (select 1 from public.trial_shares where token = r.token) then
        insert into public.trial_shares (token, name, all_plants, created_by, created_at)
        values (r.token, r.name, false, null, r.created_at) returning id into v_id;
        insert into public.trial_share_plants (share_id, plant_id) values (v_id, r.plant_id);
      end if;
    end loop;
  end if;
  select value->>'token' into v_token from public.app_settings where key = 'public_trials';
  if length(coalesce(v_token, '')) >= 20 and not exists (select 1 from public.trial_shares where token = v_token) then
    insert into public.trial_shares (token, name, all_plants, created_by) values (v_token, 'All plants', true, null);
  end if;
end $$;

-- The link a secret opens (null when it is wrong or the link was deleted).
create or replace function public.trial_share_for_token(p_token text)
returns uuid language sql stable security definer set search_path = public as $$
  select s.id from public.trial_shares s where length(coalesce(p_token, '')) >= 20 and s.token = p_token
$$;
revoke execute on function public.trial_share_for_token(text) from public, anon, authenticated;

-- Does this link show this trial?
create or replace function public.trial_share_shows(p_share uuid, p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trial_shares s join public.trials t on t.id = p_trial
    where s.id = p_share
      and (s.all_plants or exists (select 1 from public.trial_share_plants sp where sp.share_id = s.id and sp.plant_id = t.plant_id)))
$$;
revoke execute on function public.trial_share_shows(uuid, uuid) from public, anon, authenticated;

-- Files of a trial can be opened without login while a department still has to sign it, or when
-- some share link shows the trial.
create or replace function public.trial_files_public(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_trial is not null and (
    exists (select 1 from public.trial_signoffs s where s.trial_id = p_trial and s.signed_at is null)
    or exists (select 1 from public.trial_shares s where public.trial_share_shows(s.id, p_trial)))
$$;
grant execute on function public.trial_files_public(uuid) to anon, authenticated;

-- A link's page: every trial it shows (any status), newest first, read only.
create or replace function public.shared_trials(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_share uuid := public.trial_share_for_token(p_token); v_all boolean;
begin
  if v_share is null then return null; end if;
  select all_plants into v_all from public.trial_shares where id = v_share;
  return jsonb_build_object(
    'name', (select name from public.trial_shares where id = v_share),
    'all_plants', v_all,
    'plants', case when v_all then '[]'::jsonb else coalesce((select jsonb_agg(pl.name order by pl.sort_order, pl.name)
        from public.trial_share_plants sp join public.plants pl on pl.id = sp.plant_id where sp.share_id = v_share), '[]'::jsonb) end,
    'trials', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'trial_no', t.trial_no, 'mould', t.mould, 'purpose', t.purpose, 'request_date', t.request_date,
        'planned_date', t.planned_date, 'actual_date', t.actual_date, 'status', t.status, 'result', t.result,
        'is_mpt', t.is_mpt, 'form_type', t.form_type, 'parent_id', t.parent_id,
        'owner_name', coalesce(nullif(t.intern_name, ''), o.full_name, ''),
        'plant', coalesce(pl.name, ''),
        'category', coalesce(c.name, ''),
        'project', case when p.id is null then null else jsonb_build_object('code', p.code, 'name', p.name) end,
        'signed', (select count(*) from public.trial_signoffs s where s.trial_id = t.id and s.signed_at is not null),
        'files', (select count(*) from public.trial_form_files f where f.trial_id = t.id))
        order by coalesce(t.actual_date, t.planned_date, t.request_date) desc, t.trial_no desc)
      from public.trials t
      left join public.profiles o on o.id = t.owner_id
      left join public.projects p on p.id = t.project_id
      left join public.plants pl on pl.id = t.plant_id
      left join public.categories c on c.id = t.category_id
      where v_all or t.plant_id in (select plant_id from public.trial_share_plants where share_id = v_share)), '[]'::jsonb));
end $$;
revoke execute on function public.shared_trials(text) from public;
grant execute on function public.shared_trials(text) to anon, authenticated;

create or replace function public.shared_trial(p_token text, p_trial uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_share uuid := public.trial_share_for_token(p_token);
begin
  if v_share is null or not public.trial_share_shows(v_share, p_trial) then return null; end if;
  return public.trial_bundle(p_trial);
end $$;
revoke execute on function public.shared_trial(text, uuid) from public;
grant execute on function public.shared_trial(text, uuid) to anon, authenticated;

-- Old per-plant link addresses (/shared/plant/<secret>) open the same page.
create or replace function public.shared_plant_trials(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$ select public.shared_trials(p_token) $$;
create or replace function public.shared_plant_trial(p_token text, p_trial uuid)
returns jsonb language sql stable security definer set search_path = public as $$ select public.shared_trial(p_token, p_trial) $$;
revoke execute on function public.shared_plant_trials(text) from public;
revoke execute on function public.shared_plant_trial(text, uuid) from public;
grant execute on function public.shared_plant_trials(text) to anon, authenticated;
grant execute on function public.shared_plant_trial(text, uuid) to anon, authenticated;

-- The old link stores are no longer read; their secrets now live in trial_shares.
drop function if exists public.plant_for_token(text);
drop table if exists public.plant_shares;
delete from public.app_settings where key = 'public_trials';

-- ===== 20261207000080_trial_collaborators.sql =====
-- Trial collaborators, and interns working on trials (Yash, 2026-12-07).
-- * A trial can have collaborators besides the person responsible. On a shared Intern login the
--   collaborator row names which intern (like task collaborators).
-- * Collaborators can do what the person responsible can: edit the trial, fill in its form,
--   complete it, add feedback and document links. They also get the trial reminders.
-- * Interns can add trials, and edit, fill in and complete the trials they are on.

create table if not exists public.trial_collaborators (
  trial_id uuid not null references public.trials (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  intern_name text not null default '',
  added_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (trial_id, user_id, intern_name)
);
create index if not exists trial_collaborators_user_idx on public.trial_collaborators (user_id);

create or replace function public.trial_collaborator(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trial_collaborators c where c.trial_id = p_trial and c.user_id = auth.uid())
$$;

-- who can change a trial: whoever added it, the person responsible, a collaborator,
-- or a Network Planner, Manager or Admin
create or replace function public.can_edit_trial(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trials t
    where t.id = p_trial
      and (t.created_by = auth.uid() or t.owner_id = auth.uid() or public.can_approve() or public.trial_collaborator(t.id))
  ) and public.my_role() is not null
$$;

-- interns add trials too (Viewers still can't)
drop policy if exists "create" on public.trials;
create policy "create" on public.trials for insert to authenticated
  with check ((public.can_contribute() or public.is_intern()) and created_by = auth.uid());
drop policy if exists "edit" on public.trials;
create policy "edit" on public.trials for update to authenticated
  using (created_by = auth.uid() or owner_id = auth.uid() or public.can_approve() or public.trial_collaborator(id))
  with check (public.can_contribute() or public.is_intern());

-- feedback and document links: members, and anyone on the trial (interns too)
drop policy if exists "create" on public.trial_notes;
create policy "create" on public.trial_notes for insert to authenticated
  with check (author_id = auth.uid() and (public.can_contribute() or public.can_edit_trial(trial_id)));
drop policy if exists "create" on public.trial_links;
create policy "create" on public.trial_links for insert to authenticated
  with check (added_by = auth.uid() and (public.can_contribute() or public.can_edit_trial(trial_id)));

alter table public.trial_collaborators enable row level security;
drop policy if exists "read" on public.trial_collaborators;
drop policy if exists "add" on public.trial_collaborators;
drop policy if exists "remove" on public.trial_collaborators;
create policy "read" on public.trial_collaborators for select to authenticated using (public.my_role() is not null);
create policy "add" on public.trial_collaborators for insert to authenticated
  with check (public.can_edit_trial(trial_id) and (public.can_contribute() or public.is_intern())
    and exists (select 1 from public.profiles p where p.id = user_id and p.is_active and p.role::text <> 'viewer'));
create policy "remove" on public.trial_collaborators for delete to authenticated
  using (public.can_edit_trial(trial_id) and (public.can_contribute() or public.is_intern()));
grant select, insert, delete on public.trial_collaborators to authenticated;
grant all on public.trial_collaborators to service_role;

-- a bell notification for the person added
create or replace function public.notify_trial_collaborator()
returns trigger language plpgsql security definer set search_path = public as $$
declare t record;
begin
  if new.user_id = auth.uid() then return new; end if;
  select trial_no, mould, project_id into t from public.trials where id = new.trial_id;
  insert into public.notifications (user_id, actor_id, kind, title, trial_id, project_id)
  values (new.user_id, auth.uid(), 'trial_collaborator',
    'added you to trial ' || coalesce(nullif(t.trial_no, ''), '') || coalesce(' · ' || nullif(t.mould, ''), '')
      || coalesce(' (for ' || nullif(new.intern_name, '') || ')', ''),
    new.trial_id, t.project_id);
  return new;
end $$;
revoke execute on function public.notify_trial_collaborator() from public, anon, authenticated;
drop trigger if exists trial_collaborators_notify on public.trial_collaborators;
create trigger trial_collaborators_notify after insert on public.trial_collaborators
  for each row execute function public.notify_trial_collaborator();

-- reminders (day before and day of) go to the collaborators too
create or replace function public.trial_reminders(p_today date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  d date;
  n integer;
begin
  if auth.uid() is null then return 0; end if;
  -- the browser's own date (time zones), but never more than a day from the server's
  d := least(greatest(coalesce(p_today, current_date), current_date - 1), current_date + 1);
  with mine as (
    select t.id, t.trial_no, t.mould, t.project_id, t.planned_date, t.intern_name as who
    from public.trials t
    where t.owner_id = auth.uid()
      and t.planned_date in (d, d + 1) and t.status not in ('done', 'cancelled', 'postponed')
    union all
    select t.id, t.trial_no, t.mould, t.project_id, t.planned_date, c.intern_name
    from public.trials t join public.trial_collaborators c on c.trial_id = t.id and c.user_id = auth.uid()
    where t.planned_date in (d, d + 1) and t.status not in ('done', 'cancelled', 'postponed')
  ), per_trial as (
    select id, trial_no, mould, project_id, planned_date, string_agg(distinct nullif(who, ''), ', ') as who
    from mine group by id, trial_no, mould, project_id, planned_date
  )
  insert into public.notifications (user_id, actor_id, kind, title, trial_id, project_id, remind_date)
  select auth.uid(), null,
         case when p.planned_date = d then 'trial_today' else 'trial_tomorrow' end,
         case when p.planned_date = d then 'Trial today: ' else 'Trial tomorrow: ' end
           || coalesce(nullif(p.trial_no, ''), 'trial')
           || coalesce(' · ' || nullif(p.mould, ''), '')
           || coalesce(' (' || p.who || ')', ''),
         p.id, p.project_id, p.planned_date
  from per_trial p
  on conflict (user_id, trial_id, kind, remind_date) where trial_id is not null and remind_date is not null do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.trial_reminders(date) from public, anon;
grant execute on function public.trial_reminders(date) to authenticated;

-- ===== 20261207000090_trial_inapp_sign.sql =====
-- R&D Trials: sign a trial form inside the app (Yash, 2026-12-07).
--
-- The app is used by R&D, so R&D sign-offs don't need a link: when asking for signatures, a
-- department (R&D and R&D Manager by default) can be set to "In the app". It is then signed by a
-- signed-in person instead of whoever holds a link:
--   * the person picked when asking (they get a bell notification), or
--   * anyone in the app when nobody is picked.
-- Interns and Viewers never sign. The signer's name comes from their account.
-- Other departments (Production, Quality…) keep their no-login sign links as before.
-- Each person can keep a saved signature to reuse next time.

alter table public.trial_signoffs add column if not exists in_app boolean not null default false;
alter table public.trial_signoffs add column if not exists signer_id uuid references public.profiles (id) on delete set null;
alter table public.trial_signoffs add column if not exists signed_by uuid references public.profiles (id) on delete set null;
grant select (in_app, signer_id, signed_by) on public.trial_signoffs to authenticated;

-- A person's saved signature (PNG data URL). Only they can see or change it.
create table if not exists public.saved_signatures (
  user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  signature text not null check (signature like 'data:image/png;base64,%' and length(signature) <= 600000),
  updated_at timestamptz not null default now()
);
alter table public.saved_signatures enable row level security;
revoke all on public.saved_signatures from anon;
grant select, insert, update, delete on public.saved_signatures to authenticated;
drop policy if exists "own" on public.saved_signatures;
create policy "own" on public.saved_signatures for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Who can sign in the app: active people who are not Interns or Viewers.
create or replace function public.can_sign_in_app()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() not in ('intern', 'viewer'), false)
$$;
grant execute on function public.can_sign_in_app() to authenticated;

-- ---------------------------------------------------------------------------
-- Asking: a slot can now carry "in_app": true and "user": <profile id>.
-- ---------------------------------------------------------------------------
create or replace function public.request_trial_esign(p_trial uuid, p_slots jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare x jsonb; v_in_app boolean; v_user uuid; v_name text; t public.trials; v_id uuid; v_new boolean;
begin
  if not public.can_edit_trial(p_trial) then
    raise exception 'Only the person who added this trial, the person responsible, and Network Planners, Managers and Admins can ask for signatures.';
  end if;
  select * into t from public.trials where id = p_trial;
  if not found or not (t.is_mpt or t.form_type <> '') then
    raise exception 'This trial has no form to sign.';
  end if;
  for x in select * from jsonb_array_elements(coalesce(p_slots, '[]'::jsonb)) loop
    if coalesce(x->>'slot', '') = '' or coalesce(x->>'label', '') = '' then continue; end if;
    v_in_app := coalesce((x->>'in_app')::boolean, false);
    v_user := case when v_in_app then public.try_uuid(x->>'user') end;
    v_name := trim(coalesce(x->>'name', ''));
    if v_user is not null then
      select full_name into v_name from public.profiles
       where id = v_user and is_active and role not in ('intern', 'viewer');
      if not found then raise exception 'Pick someone who can sign in the app (not an Intern or Viewer).'; end if;
    end if;

    select id, false into v_id, v_new from public.trial_signoffs where trial_id = p_trial and slot = x->>'slot';
    if v_id is null then
      insert into public.trial_signoffs (trial_id, slot, slot_label, final, requested_name, in_app, signer_id)
      values (p_trial, x->>'slot', x->>'label', coalesce((x->>'final')::boolean, false), v_name, v_in_app, v_user)
      returning id into v_id;
      v_new := true;
    else
      update public.trial_signoffs
         set requested_name = v_name, in_app = v_in_app, signer_id = v_user
       where id = v_id and signed_at is null
         and (signer_id is distinct from v_user or in_app is distinct from v_in_app or requested_name is distinct from v_name);
      v_new := found;
    end if;

    -- the person picked to sign in the app hears about it in the bell
    if v_new and v_user is not null and v_user is distinct from auth.uid() then
      insert into public.notifications (user_id, actor_id, kind, title, trial_id, project_id)
      values (v_user, auth.uid(), 'trial_sign_request',
              left('asked you to sign the trial form for ' || coalesce(nullif(t.mould, ''), 'a trial')
                   || ' as ' || (x->>'label'), 300),
              t.id, t.project_id);
    end if;
  end loop;
end $$;
grant execute on function public.request_trial_esign(uuid, jsonb) to authenticated;

-- In-app sign-offs have no link.
create or replace function public.trial_signoff_links(p_trial uuid)
returns table (id uuid, token text) language sql stable security definer set search_path = public as $$
  select s.id, s.token from public.trial_signoffs s
  where s.trial_id = p_trial and not s.in_app and public.can_edit_trial(p_trial)
$$;
grant execute on function public.trial_signoff_links(uuid) to authenticated;

create or replace function public.esign_open(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.trial_signoffs;
begin
  select * into s from public.trial_signoffs where token = p_token and not in_app;
  if not found or length(coalesce(p_token, '')) < 32 then return null; end if;
  return public.trial_bundle(s.trial_id) || jsonb_build_object(
    'me', jsonb_build_object('id', s.id, 'slot', s.slot, 'slot_label', s.slot_label, 'final', s.final,
                             'requested_name', s.requested_name, 'signed_at', s.signed_at),
    'waiting_for', case when s.final then coalesce((select jsonb_agg(o.slot_label order by o.created_at)
        from public.trial_signoffs o where o.trial_id = s.trial_id and not o.final and o.signed_at is null), '[]'::jsonb)
      else '[]'::jsonb end);
end $$;
grant execute on function public.esign_open(text) to anon, authenticated;

-- Shared by the link and the in-app signing: checks the answer, saves it and tells the trial's people.
create or replace function public.trial_signoff_save(p_id uuid, p_name text, p_result text, p_remarks text, p_signature text, p_by uuid)
returns void language plpgsql security definer set search_path = public as $$
declare s public.trial_signoffs; t public.trials; v_title text; u uuid;
begin
  select * into s from public.trial_signoffs where id = p_id for update;
  if not found then raise exception 'This sign request is not there any more.'; end if;
  if s.signed_at is not null then raise exception 'This part of the form has already been signed.'; end if;
  if trim(coalesce(p_name, '')) = '' then raise exception 'Type your name.'; end if;
  if coalesce(p_result, '') not in ('ok', 'failed') then raise exception 'Choose OK or Failed.'; end if;
  if p_result = 'failed' and trim(coalesce(p_remarks, '')) = '' then raise exception 'Write why the trial failed in the remarks.'; end if;
  if coalesce(p_signature, '') not like 'data:image/png;base64,%' or length(p_signature) > 600000 then
    raise exception 'Add your signature.';
  end if;
  if s.final and exists (select 1 from public.trial_signoffs o where o.trial_id = s.trial_id and not o.final and o.signed_at is null) then
    raise exception 'Every department has to sign before %.', lower(s.slot_label);
  end if;
  update public.trial_signoffs
     set signed_at = now(), signer_name = left(trim(p_name), 120), result = p_result,
         remarks = left(trim(coalesce(p_remarks, '')), 4000), signature = p_signature, signed_by = p_by
   where id = s.id;

  select * into t from public.trials where id = s.trial_id;
  v_title := s.slot_label || ' signed the trial form for ' || coalesce(nullif(t.mould, ''), 'a trial')
             || case when p_result = 'failed' then ' and marked it Failed' else ' (OK)' end;
  for u in select distinct x from unnest(array[t.owner_id, t.created_by]) x where x is not null and x is distinct from p_by loop
    insert into public.notifications (user_id, actor_id, kind, title, trial_id, project_id)
    values (u, null, 'trial_signed', left(v_title, 300), t.id, t.project_id);
  end loop;
end $$;
revoke execute on function public.trial_signoff_save(uuid, text, text, text, text, uuid) from public, anon, authenticated;

create or replace function public.esign_submit(p_token text, p_name text, p_result text, p_remarks text, p_signature text)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from public.trial_signoffs where token = p_token and not in_app;
  if v_id is null then raise exception 'This sign link is not valid any more.'; end if;
  perform public.trial_signoff_save(v_id, p_name, p_result, p_remarks, p_signature, null);
end $$;
grant execute on function public.esign_submit(text, text, text, text, text) to anon, authenticated;

-- Sign in the app: the person asked, or anyone who can sign when nobody was picked.
create or replace function public.sign_trial_in_app(p_signoff uuid, p_result text, p_remarks text, p_signature text)
returns void language plpgsql security definer set search_path = public as $$
declare s public.trial_signoffs; v_name text;
begin
  select * into s from public.trial_signoffs where id = p_signoff;
  if not found or not s.in_app then raise exception 'This part of the form is signed with a link, not in the app.'; end if;
  if not public.can_sign_in_app() then raise exception 'Interns and Viewers can''t sign trial forms.'; end if;
  if s.signer_id is not null and s.signer_id <> auth.uid() then
    raise exception 'Only % can sign this part of the form.', s.requested_name;
  end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  perform public.trial_signoff_save(s.id, v_name, p_result, p_remarks, p_signature, auth.uid());
end $$;
revoke execute on function public.sign_trial_in_app(uuid, text, text, text) from public, anon;
grant execute on function public.sign_trial_in_app(uuid, text, text, text) to authenticated;

-- ===== 20261210000100_move_project_category.sql =====
-- Moving a project to another category (Yash, 2026-12-10): only an Admin, Manager or
-- Network Planner moves an existing project. A project still waiting for approval can be
-- changed by whoever made it (the app sets the category right after copying a project).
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
  if new.category_id is distinct from old.category_id and not new.is_template
     and old.approval <> 'pending' and not public.can_approve() then
    raise exception 'Only an Admin, Manager or Network Planner can move a project to another category';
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

-- ===== 20261214000110_payment_budgets.sql =====
-- Payment budgeting dashboard (Yash, 2026-12-14).
-- 1. Budgets: one yearly amount per cost center + GL for each financial year (April to March).
--    Admin, Manager and Network Planner set them; everyone who sees Payment tracking reads them.
-- 2. Purchase orders become their own records (PO no, date, supplier, linked PR, cost center, GL,
--    amount, status Open/Closed and release stage). A PR's po_no now follows the POs linked to it.
-- Expenses are not stored: the app counts the PR value of PRs that are not cancelled and are
-- either Done or have a PO.

create table if not exists public.budgets (
  id uuid primary key default gen_random_uuid(),
  -- the year the financial year starts in (2026 = 2026/27)
  fy int not null check (fy between 2000 and 2100),
  cost_center text not null check (length(trim(cost_center)) between 1 and 80),
  gl text not null default '' check (length(gl) <= 40),
  gl_name text not null default '' check (length(gl_name) <= 120),
  amount numeric(16, 2) not null default 0 check (amount >= 0),
  notes text not null default '' check (length(notes) <= 1000),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (fy, cost_center, gl)
);
drop trigger if exists budgets_touch on public.budgets;
create trigger budgets_touch before update on public.budgets
  for each row execute function public.touch_updated_at();

alter table public.budgets enable row level security;
drop policy if exists "read" on public.budgets;
drop policy if exists "create" on public.budgets;
drop policy if exists "edit" on public.budgets;
drop policy if exists "delete" on public.budgets;
create policy "read" on public.budgets for select to authenticated
  using (coalesce(public.my_role() <> 'intern', false));
create policy "create" on public.budgets for insert to authenticated with check (public.can_approve());
create policy "edit" on public.budgets for update to authenticated using (public.can_approve()) with check (public.can_approve());
create policy "delete" on public.budgets for delete to authenticated using (public.can_approve());
grant select, insert, update, delete on public.budgets to authenticated;
grant all on public.budgets to service_role;


create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  -- financial year, from po_date (set by the trigger)
  fy int not null default 0,
  po_no text not null check (length(trim(po_no)) between 1 and 40),
  po_date date not null default current_date,
  supplier text not null default '' check (length(supplier) <= 160),
  pr_id uuid references public.purchase_requests (id) on delete set null,
  cost_center text not null default '' check (length(cost_center) <= 80),
  gl text not null default '' check (length(gl) <= 40),
  amount numeric(16, 2),
  status text not null default 'open' check (status in ('open', 'closed')),
  release_stage text not null default 'draft'
    check (release_stage in ('draft', 'pending_approval', 'partially_released', 'fully_released', 'closed')),
  notes text not null default '' check (length(notes) <= 2000),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists purchase_orders_fy_idx on public.purchase_orders (fy, po_date);
create index if not exists purchase_orders_pr_idx on public.purchase_orders (pr_id);

create or replace function public.purchase_order_fy()
returns trigger language plpgsql set search_path = public as $$
begin
  new.fy := case when extract(month from new.po_date) >= 4 then extract(year from new.po_date)::int
                 else extract(year from new.po_date)::int - 1 end;
  return new;
end $$;
drop trigger if exists purchase_orders_fy on public.purchase_orders;
create trigger purchase_orders_fy before insert or update on public.purchase_orders
  for each row execute function public.purchase_order_fy();
drop trigger if exists purchase_orders_touch on public.purchase_orders;
create trigger purchase_orders_touch before update on public.purchase_orders
  for each row execute function public.touch_updated_at();

-- A PR's "PO no" lists the POs linked to it (kept for the PR list and its Excel).
create or replace function public.purchase_order_sync_pr()
returns trigger language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  ids := array_remove(array[
    case when tg_op <> 'INSERT' then old.pr_id end,
    case when tg_op <> 'DELETE' then new.pr_id end], null);
  update public.purchase_requests pr
     set po_no = left(coalesce((select string_agg(po.po_no, ', ' order by po.po_date, po.po_no)
                                  from public.purchase_orders po where po.pr_id = pr.id), ''), 40)
   where pr.id = any (ids);
  return null;
end $$;
drop trigger if exists purchase_orders_sync_pr on public.purchase_orders;
create trigger purchase_orders_sync_pr after insert or update or delete on public.purchase_orders
  for each row execute function public.purchase_order_sync_pr();

alter table public.purchase_orders enable row level security;
drop policy if exists "read" on public.purchase_orders;
drop policy if exists "create" on public.purchase_orders;
drop policy if exists "edit" on public.purchase_orders;
drop policy if exists "delete" on public.purchase_orders;
create policy "read" on public.purchase_orders for select to authenticated
  using (coalesce(public.my_role() <> 'intern', false));
create policy "create" on public.purchase_orders for insert to authenticated
  with check (public.can_contribute() and created_by = auth.uid());
-- the person who added it, the person responsible for its PR, and Network Planners, Managers and Admins edit it
create policy "edit" on public.purchase_orders for update to authenticated
  using (public.can_contribute() and (created_by = auth.uid() or public.can_approve()
    or exists (select 1 from public.purchase_requests pr where pr.id = pr_id and pr.responsible_id = auth.uid())))
  with check (public.can_contribute());
create policy "delete" on public.purchase_orders for delete to authenticated
  using (public.can_contribute() and (created_by = auth.uid() or public.can_approve()));
grant select, insert, update, delete on public.purchase_orders to authenticated;
grant all on public.purchase_orders to service_role;

-- PO numbers already typed on PRs become PO records (once).
insert into public.purchase_orders (po_no, po_date, pr_id, cost_center, gl, amount, status, release_stage, created_by)
select left(trim(pr.po_no), 40), coalesce(pr.pr_date, pr.month), pr.id, pr.cost_center, pr.gl, pr.pr_value,
       case when pr.grn_status = 'done' then 'closed' else 'open' end,
       case when pr.grn_status = 'done' then 'fully_released' else 'pending_approval' end,
       pr.created_by
  from public.purchase_requests pr
 where trim(pr.po_no) <> ''
   and not exists (select 1 from public.purchase_orders po where po.pr_id = pr.id);
