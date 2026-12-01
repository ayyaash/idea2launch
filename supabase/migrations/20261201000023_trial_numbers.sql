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
