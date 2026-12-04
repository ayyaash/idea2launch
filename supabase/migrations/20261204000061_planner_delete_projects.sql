-- Network Planners (role value 'coordinator', shown as "Network Planner" since 2026-12-04) can
-- delete projects, like Admins and Managers (Yash, 2026-12-04). Templates keep their own rule:
-- whoever made one can delete it too.
drop policy if exists "delete" on public.projects;
create policy "delete" on public.projects for delete to authenticated using (
  public.can_approve() or (is_template and created_by = auth.uid())
);
