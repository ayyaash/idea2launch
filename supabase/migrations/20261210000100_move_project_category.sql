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
