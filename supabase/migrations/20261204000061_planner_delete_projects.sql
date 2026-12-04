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
