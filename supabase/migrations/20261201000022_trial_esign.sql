-- R&D Trials: e-sign (phase 2) and a share link for completed trials.
--
-- E-sign: from a trial form, people ask departments to sign. Each department (or role, such as
-- an MPT department's Representative and Manager) gets its own unique link. Whoever holds the link
-- can fill in only that department's area: their name, OK or Failed, remarks, files, and a drawn or
-- uploaded signature. No login is needed: the link is the key (Yash, 2026-12-01).
-- "Approved by" / "Authorized by" can sign only after every department asked has signed.
-- Once anyone has signed, the form's values are locked; a Manager or Admin can remove a signature.
--
-- Share link: an Admin can turn on one secret link that shows completed (Done) trials and their
-- forms, read only, to anyone who has it.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table if not exists public.trial_signoffs (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null references public.trials (id) on delete cascade,
  slot text not null,                       -- e.g. 'production', 'inm:dh', 'qa:manager', 'approved'
  slot_label text not null,                 -- e.g. 'Production', 'INM · D.H.', 'Approved by'
  final boolean not null default false,     -- Approved by / Authorized by: sign after the departments
  requested_name text not null default '',  -- who is asked to sign (typed), '' = anyone with the link
  token text not null unique default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '')),
  created_by uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  signed_at timestamptz,
  signer_name text not null default '',
  result text not null default '' check (result in ('', 'ok', 'failed')),
  remarks text not null default '',
  signature text not null default '',       -- PNG data URL
  unique (trial_id, slot)
);
create index if not exists trial_signoffs_trial_idx on public.trial_signoffs (trial_id);

create table if not exists public.trial_form_files (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null references public.trials (id) on delete cascade,
  signoff_id uuid references public.trial_signoffs (id) on delete set null,
  path text not null,
  name text not null,
  mime text not null default '',
  size bigint not null default 0,
  uploaded_by uuid references public.profiles (id) on delete set null default auth.uid(),
  uploaded_by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists trial_form_files_trial_idx on public.trial_form_files (trial_id);

alter table public.trial_signoffs enable row level security;
alter table public.trial_form_files enable row level security;

-- Signed-in people see sign-offs but never the link tokens (those come from trial_signoff_links).
revoke all on public.trial_signoffs from anon, authenticated;
grant select (id, trial_id, slot, slot_label, final, requested_name, created_by, created_at,
              signed_at, signer_name, result, remarks, signature) on public.trial_signoffs to authenticated;
grant all on public.trial_signoffs to service_role;
drop policy if exists "read" on public.trial_signoffs;
create policy "read" on public.trial_signoffs for select to authenticated using (public.my_role() is not null);

revoke all on public.trial_form_files from anon;
drop policy if exists "read" on public.trial_form_files;
create policy "read" on public.trial_form_files for select to authenticated using (public.my_role() is not null);
drop policy if exists "add" on public.trial_form_files;
create policy "add" on public.trial_form_files for insert to authenticated
  with check (public.can_edit_trial(trial_id) and uploaded_by = auth.uid() and signoff_id is null);
drop policy if exists "remove" on public.trial_form_files;
create policy "remove" on public.trial_form_files for delete to authenticated
  using (uploaded_by = auth.uid() or public.is_manager());

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.try_uuid(p text)
returns uuid language plpgsql immutable as $$
begin
  return p::uuid;
exception when others then
  return null;
end $$;

-- The share link's secret, or '' when sharing is off.
create or replace function public.public_trials_token()
returns text language sql stable security definer set search_path = public as $$
  select coalesce((select value->>'token' from public.app_settings where key = 'public_trials'), '')
$$;
revoke execute on function public.public_trials_token() from public, anon, authenticated;

-- Files of a trial can be opened without login while a department still has to sign it, or when
-- it is a completed trial and the share link is on.
create or replace function public.trial_files_public(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_trial is not null and (
    exists (select 1 from public.trial_signoffs s where s.trial_id = p_trial and s.signed_at is null)
    or (exists (select 1 from public.trials t where t.id = p_trial and t.status = 'done')
        and length(public.public_trials_token()) >= 20))
$$;
grant execute on function public.trial_files_public(uuid) to anon, authenticated;

create or replace function public.trial_esign_open(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.trial_signoffs s where s.trial_id = p_trial and s.signed_at is null)
$$;
grant execute on function public.trial_esign_open(uuid) to anon, authenticated;

-- Storage: e-sign uploads go in trials/<trial id>/esign/… ; reading trial files without login
-- follows trial_files_public. (Signed-in people already read the whole bucket.)
drop policy if exists "esign upload" on storage.objects;
create policy "esign upload" on storage.objects for insert to anon
  with check (bucket_id = 'attachments'
              and (storage.foldername(name))[1] = 'trials'
              and (storage.foldername(name))[3] = 'esign'
              and public.trial_esign_open(public.try_uuid((storage.foldername(name))[2])));
drop policy if exists "trial files public read" on storage.objects;
create policy "trial files public read" on storage.objects for select to anon
  using (bucket_id = 'attachments'
         and (storage.foldername(name))[1] = 'trials'
         and public.trial_files_public(public.try_uuid((storage.foldername(name))[2])));

-- Everything a form needs to be shown: the trial, its project, header numbers, sign-offs, files.
create or replace function public.trial_bundle(p_trial uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'trial', to_jsonb(t) - 'created_by',
    'owner_name', coalesce(nullif(t.intern_name, ''), o.full_name, ''),
    'project', case when p.id is null then null else jsonb_build_object('code', p.code, 'name', p.name) end,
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
  where t.id = p_trial
$$;
revoke execute on function public.trial_bundle(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Asking for signatures (signed in)
-- ---------------------------------------------------------------------------
-- p_slots: [{ "slot": "production", "label": "Production", "final": false, "name": "Nimal" }, …]
-- Creates a link for each slot not asked yet (or updates the typed name of one still waiting).
create or replace function public.request_trial_esign(p_trial uuid, p_slots jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  if not public.can_edit_trial(p_trial) then
    raise exception 'Only the person who added this trial, the person responsible, and Project Coordinators, Managers and Admins can ask for signatures.';
  end if;
  if not exists (select 1 from public.trials where id = p_trial and (is_mpt or form_type <> '')) then
    raise exception 'This trial has no form to sign.';
  end if;
  for x in select * from jsonb_array_elements(coalesce(p_slots, '[]'::jsonb)) loop
    if coalesce(x->>'slot', '') = '' or coalesce(x->>'label', '') = '' then continue; end if;
    insert into public.trial_signoffs (trial_id, slot, slot_label, final, requested_name)
    values (p_trial, x->>'slot', x->>'label', coalesce((x->>'final')::boolean, false), trim(coalesce(x->>'name', '')))
    on conflict (trial_id, slot) do update set requested_name = excluded.requested_name
      where public.trial_signoffs.signed_at is null;
  end loop;
end $$;
grant execute on function public.request_trial_esign(uuid, jsonb) to authenticated;

-- The links (tokens) of a trial's sign-offs, for the people who can ask for signatures.
create or replace function public.trial_signoff_links(p_trial uuid)
returns table (id uuid, token text) language sql stable security definer set search_path = public as $$
  select s.id, s.token from public.trial_signoffs s
  where s.trial_id = p_trial and public.can_edit_trial(p_trial)
$$;
grant execute on function public.trial_signoff_links(uuid) to authenticated;

-- Cancel a link that hasn't been signed, or (Managers and Admins) remove a signature.
create or replace function public.remove_trial_signoff(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare s public.trial_signoffs;
begin
  select * into s from public.trial_signoffs where id = p_id;
  if not found then return; end if;
  if s.signed_at is not null and not public.is_manager() then
    raise exception 'Only Managers and Admins can remove a signature.';
  end if;
  if s.signed_at is null and not public.can_edit_trial(s.trial_id) then
    raise exception 'Only the person who added this trial, the person responsible, and Project Coordinators, Managers and Admins can cancel a sign link.';
  end if;
  delete from public.trial_signoffs where id = p_id;
end $$;
grant execute on function public.remove_trial_signoff(uuid) to authenticated;

-- Once anyone has signed, the form's values stay as they were signed.
create or replace function public.save_trial_form(p_trial uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.can_edit_trial(p_trial) then
    raise exception 'Only the person who added this trial, the person responsible, and Project Coordinators, Managers and Admins can fill in its form.';
  end if;
  if exists (select 1 from public.trial_signoffs where trial_id = p_trial and signed_at is not null) then
    raise exception 'This form has been signed, so it can''t be changed. A Manager or Admin can remove the signatures to change it.';
  end if;
  if jsonb_typeof(p_data) <> 'object' then
    raise exception 'The form data is not valid.';
  end if;
  update public.trials set form_data = p_data where id = p_trial;
end $$;
grant execute on function public.save_trial_form(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Signing (anyone with the link, no login)
-- ---------------------------------------------------------------------------
create or replace function public.esign_open(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.trial_signoffs;
begin
  select * into s from public.trial_signoffs where token = p_token;
  if not found or length(coalesce(p_token, '')) < 32 then return null; end if;
  return public.trial_bundle(s.trial_id) || jsonb_build_object(
    'me', jsonb_build_object('id', s.id, 'slot', s.slot, 'slot_label', s.slot_label, 'final', s.final,
                             'requested_name', s.requested_name, 'signed_at', s.signed_at),
    'waiting_for', case when s.final then coalesce((select jsonb_agg(o.slot_label order by o.created_at)
        from public.trial_signoffs o where o.trial_id = s.trial_id and not o.final and o.signed_at is null), '[]'::jsonb)
      else '[]'::jsonb end);
end $$;
grant execute on function public.esign_open(text) to anon, authenticated;

create or replace function public.esign_add_file(p_token text, p_path text, p_name text, p_mime text, p_size bigint, p_uploader text)
returns void language plpgsql security definer set search_path = public as $$
declare s public.trial_signoffs;
begin
  select * into s from public.trial_signoffs where token = p_token;
  if not found then raise exception 'This sign link is not valid any more.'; end if;
  if s.signed_at is not null then raise exception 'This part of the form has already been signed.'; end if;
  if trim(coalesce(p_uploader, '')) = '' then raise exception 'Type your name before adding files.'; end if;
  if p_path not like 'trials/' || s.trial_id || '/esign/%' then raise exception 'The file is in the wrong place.'; end if;
  insert into public.trial_form_files (trial_id, signoff_id, path, name, mime, size, uploaded_by, uploaded_by_name)
  values (s.trial_id, s.id, p_path, left(p_name, 200), left(coalesce(p_mime, ''), 120), coalesce(p_size, 0), null,
          left(trim(p_uploader), 120) || ' (' || s.slot_label || ')');
end $$;
grant execute on function public.esign_add_file(text, text, text, text, bigint, text) to anon, authenticated;

create or replace function public.esign_remove_file(p_token text, p_file uuid)
returns text language plpgsql security definer set search_path = public as $$
declare s public.trial_signoffs; v_path text;
begin
  select * into s from public.trial_signoffs where token = p_token;
  if not found or s.signed_at is not null then raise exception 'Files can''t be removed after signing.'; end if;
  delete from public.trial_form_files where id = p_file and signoff_id = s.id returning path into v_path;
  return v_path;
end $$;
grant execute on function public.esign_remove_file(text, uuid) to anon, authenticated;

create or replace function public.esign_submit(p_token text, p_name text, p_result text, p_remarks text, p_signature text)
returns void language plpgsql security definer set search_path = public as $$
declare s public.trial_signoffs; t public.trials; v_title text; u uuid;
begin
  select * into s from public.trial_signoffs where token = p_token for update;
  if not found then raise exception 'This sign link is not valid any more.'; end if;
  if s.signed_at is not null then raise exception 'This part of the form has already been signed.'; end if;
  if trim(coalesce(p_name, '')) = '' then raise exception 'Type your name.'; end if;
  if coalesce(p_result, '') not in ('ok', 'failed') then raise exception 'Choose OK or Failed.'; end if;
  if p_result = 'failed' and trim(coalesce(p_remarks, '')) = '' then raise exception 'Write why the trial failed in the remarks.'; end if;
  if coalesce(p_signature, '') not like 'data:image/png;base64,%' or length(p_signature) > 600000 then
    raise exception 'Add your signature.';
  end if;
  if s.final and exists (select 1 from public.trial_signoffs o where o.trial_id = s.trial_id and not o.final and o.signed_at is null) then
    raise exception 'Every department has to sign before %.', lower(s.slot_label);
  end if;
  update public.trial_signoffs
     set signed_at = now(), signer_name = left(trim(p_name), 120), result = p_result,
         remarks = left(trim(coalesce(p_remarks, '')), 4000), signature = p_signature
   where id = s.id;

  -- let the trial's owner and whoever added it know
  select * into t from public.trials where id = s.trial_id;
  v_title := s.slot_label || ' signed the trial form for ' || coalesce(nullif(t.mould, ''), 'a trial')
             || case when p_result = 'failed' then ' and marked it Failed' else ' (OK)' end;
  for u in select distinct x from unnest(array[t.owner_id, t.created_by]) x where x is not null loop
    insert into public.notifications (user_id, actor_id, kind, title, project_id)
    values (u, null, 'trial_signed', left(v_title, 300), t.project_id);
  end loop;
end $$;
grant execute on function public.esign_submit(text, text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Share link for completed trials (read only, no login)
-- ---------------------------------------------------------------------------
create or replace function public.shared_trials(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if length(public.public_trials_token()) < 20 or p_token is distinct from public.public_trials_token() then
    return null;
  end if;
  return jsonb_build_object(
    'company', coalesce((select value from public.app_settings where key = 'company_name'), '""'::jsonb),
    'trials', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'mould', t.mould, 'purpose', t.purpose, 'request_date', t.request_date,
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
grant execute on function public.shared_trials(text) to anon, authenticated;

create or replace function public.shared_trial(p_token text, p_trial uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if length(public.public_trials_token()) < 20 or p_token is distinct from public.public_trials_token() then
    return null;
  end if;
  if not exists (select 1 from public.trials where id = p_trial and status = 'done') then return null; end if;
  return public.trial_bundle(p_trial);
end $$;
grant execute on function public.shared_trial(text, uuid) to anon, authenticated;
