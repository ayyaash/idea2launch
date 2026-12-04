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
