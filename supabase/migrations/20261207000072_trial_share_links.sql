-- Trial share links (Yash, 2026-12-07): "when share trial share all the trial, also I need more control
-- like selecting plants when sharing (one or multiple)".
-- One kind of view-only link replaces the two old ones (the single "completed trials" link and the
-- one-link-per-plant). Admins make as many links as they need; each link names the plants it shows
-- (one, several, or all plants). A link shows EVERY trial of those plants, whatever its status, with
-- its form, signatures and attachments, read only and with no login.
-- The old links keep working: their secrets move into the new table.

create table if not exists public.trial_shares (
  id uuid primary key default gen_random_uuid(),
  token text not null unique check (length(token) >= 20),
  name text not null default '' check (length(name) <= 80),
  -- true: every trial, also trials with no plant. false: only the plants in trial_share_plants.
  all_plants boolean not null default false,
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create table if not exists public.trial_share_plants (
  share_id uuid not null references public.trial_shares (id) on delete cascade,
  plant_id uuid not null references public.plants (id) on delete cascade,
  primary key (share_id, plant_id)
);
create index if not exists trial_share_plants_plant_idx on public.trial_share_plants (plant_id);

alter table public.trial_shares enable row level security;
alter table public.trial_share_plants enable row level security;
drop policy if exists "admins" on public.trial_shares;
create policy "admins" on public.trial_shares for all to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "admins" on public.trial_share_plants;
create policy "admins" on public.trial_share_plants for all to authenticated using (public.is_admin()) with check (public.is_admin());
grant select, insert, update, delete on public.trial_shares, public.trial_share_plants to authenticated;
grant all on public.trial_shares, public.trial_share_plants to service_role;

-- Move the old links over (same secrets, so links already sent keep working).
do $$
declare v_token text; r record; v_id uuid;
begin
  if to_regclass('public.plant_shares') is not null then
    for r in select s.plant_id, s.token, s.created_at, pl.name from public.plant_shares s join public.plants pl on pl.id = s.plant_id loop
      if not exists (select 1 from public.trial_shares where token = r.token) then
        insert into public.trial_shares (token, name, all_plants, created_by, created_at)
        values (r.token, r.name, false, null, r.created_at) returning id into v_id;
        insert into public.trial_share_plants (share_id, plant_id) values (v_id, r.plant_id);
      end if;
    end loop;
  end if;
  select value->>'token' into v_token from public.app_settings where key = 'public_trials';
  if length(coalesce(v_token, '')) >= 20 and not exists (select 1 from public.trial_shares where token = v_token) then
    insert into public.trial_shares (token, name, all_plants, created_by) values (v_token, 'All plants', true, null);
  end if;
end $$;

-- The link a secret opens (null when it is wrong or the link was deleted).
create or replace function public.trial_share_for_token(p_token text)
returns uuid language sql stable security definer set search_path = public as $$
  select s.id from public.trial_shares s where length(coalesce(p_token, '')) >= 20 and s.token = p_token
$$;
revoke execute on function public.trial_share_for_token(text) from public, anon, authenticated;

-- Does this link show this trial?
create or replace function public.trial_share_shows(p_share uuid, p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trial_shares s join public.trials t on t.id = p_trial
    where s.id = p_share
      and (s.all_plants or exists (select 1 from public.trial_share_plants sp where sp.share_id = s.id and sp.plant_id = t.plant_id)))
$$;
revoke execute on function public.trial_share_shows(uuid, uuid) from public, anon, authenticated;

-- Files of a trial can be opened without login while a department still has to sign it, or when
-- some share link shows the trial.
create or replace function public.trial_files_public(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_trial is not null and (
    exists (select 1 from public.trial_signoffs s where s.trial_id = p_trial and s.signed_at is null)
    or exists (select 1 from public.trial_shares s where public.trial_share_shows(s.id, p_trial)))
$$;
grant execute on function public.trial_files_public(uuid) to anon, authenticated;

-- A link's page: every trial it shows (any status), newest first, read only.
create or replace function public.shared_trials(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_share uuid := public.trial_share_for_token(p_token); v_all boolean;
begin
  if v_share is null then return null; end if;
  select all_plants into v_all from public.trial_shares where id = v_share;
  return jsonb_build_object(
    'name', (select name from public.trial_shares where id = v_share),
    'all_plants', v_all,
    'plants', case when v_all then '[]'::jsonb else coalesce((select jsonb_agg(pl.name order by pl.sort_order, pl.name)
        from public.trial_share_plants sp join public.plants pl on pl.id = sp.plant_id where sp.share_id = v_share), '[]'::jsonb) end,
    'trials', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'trial_no', t.trial_no, 'mould', t.mould, 'purpose', t.purpose, 'request_date', t.request_date,
        'planned_date', t.planned_date, 'actual_date', t.actual_date, 'status', t.status, 'result', t.result,
        'is_mpt', t.is_mpt, 'form_type', t.form_type, 'parent_id', t.parent_id,
        'owner_name', coalesce(nullif(t.intern_name, ''), o.full_name, ''),
        'plant', coalesce(pl.name, ''),
        'category', coalesce(c.name, ''),
        'project', case when p.id is null then null else jsonb_build_object('code', p.code, 'name', p.name) end,
        'signed', (select count(*) from public.trial_signoffs s where s.trial_id = t.id and s.signed_at is not null),
        'files', (select count(*) from public.trial_form_files f where f.trial_id = t.id))
        order by coalesce(t.actual_date, t.planned_date, t.request_date) desc, t.trial_no desc)
      from public.trials t
      left join public.profiles o on o.id = t.owner_id
      left join public.projects p on p.id = t.project_id
      left join public.plants pl on pl.id = t.plant_id
      left join public.categories c on c.id = t.category_id
      where v_all or t.plant_id in (select plant_id from public.trial_share_plants where share_id = v_share)), '[]'::jsonb));
end $$;
revoke execute on function public.shared_trials(text) from public;
grant execute on function public.shared_trials(text) to anon, authenticated;

create or replace function public.shared_trial(p_token text, p_trial uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_share uuid := public.trial_share_for_token(p_token);
begin
  if v_share is null or not public.trial_share_shows(v_share, p_trial) then return null; end if;
  return public.trial_bundle(p_trial);
end $$;
revoke execute on function public.shared_trial(text, uuid) from public;
grant execute on function public.shared_trial(text, uuid) to anon, authenticated;

-- Old per-plant link addresses (/shared/plant/<secret>) open the same page.
create or replace function public.shared_plant_trials(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$ select public.shared_trials(p_token) $$;
create or replace function public.shared_plant_trial(p_token text, p_trial uuid)
returns jsonb language sql stable security definer set search_path = public as $$ select public.shared_trial(p_token, p_trial) $$;
revoke execute on function public.shared_plant_trials(text) from public;
revoke execute on function public.shared_plant_trial(text, uuid) from public;
grant execute on function public.shared_plant_trials(text) to anon, authenticated;
grant execute on function public.shared_plant_trial(text, uuid) to anon, authenticated;

-- The old link stores are no longer read; their secrets now live in trial_shares.
drop function if exists public.plant_for_token(text);
drop table if exists public.plant_shares;
delete from public.app_settings where key = 'public_trials';
