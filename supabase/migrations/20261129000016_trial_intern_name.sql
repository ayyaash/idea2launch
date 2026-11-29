-- R&D Trials: when a shared intern account is responsible, record which intern it is for.
alter table public.trials add column if not exists intern_name text not null default '';
