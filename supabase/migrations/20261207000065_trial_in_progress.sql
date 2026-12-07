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
