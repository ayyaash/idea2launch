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
