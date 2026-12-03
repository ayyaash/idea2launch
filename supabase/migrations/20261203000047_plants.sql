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
