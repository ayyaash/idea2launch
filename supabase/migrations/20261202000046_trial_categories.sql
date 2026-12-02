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
