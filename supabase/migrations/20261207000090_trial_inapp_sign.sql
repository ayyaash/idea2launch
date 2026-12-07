-- R&D Trials: sign a trial form inside the app (Yash, 2026-12-07).
--
-- The app is used by R&D, so R&D sign-offs don't need a link: when asking for signatures, a
-- department (R&D and R&D Manager by default) can be set to "In the app". It is then signed by a
-- signed-in person instead of whoever holds a link:
--   * the person picked when asking (they get a bell notification), or
--   * anyone in the app when nobody is picked.
-- Interns and Viewers never sign. The signer's name comes from their account.
-- Other departments (Production, Quality…) keep their no-login sign links as before.
-- Each person can keep a saved signature to reuse next time.

alter table public.trial_signoffs add column if not exists in_app boolean not null default false;
alter table public.trial_signoffs add column if not exists signer_id uuid references public.profiles (id) on delete set null;
alter table public.trial_signoffs add column if not exists signed_by uuid references public.profiles (id) on delete set null;
grant select (in_app, signer_id, signed_by) on public.trial_signoffs to authenticated;

-- A person's saved signature (PNG data URL). Only they can see or change it.
create table if not exists public.saved_signatures (
  user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  signature text not null check (signature like 'data:image/png;base64,%' and length(signature) <= 600000),
  updated_at timestamptz not null default now()
);
alter table public.saved_signatures enable row level security;
revoke all on public.saved_signatures from anon;
grant select, insert, update, delete on public.saved_signatures to authenticated;
drop policy if exists "own" on public.saved_signatures;
create policy "own" on public.saved_signatures for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Who can sign in the app: active people who are not Interns or Viewers.
create or replace function public.can_sign_in_app()
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(public.my_role() not in ('intern', 'viewer'), false)
$$;
grant execute on function public.can_sign_in_app() to authenticated;

-- ---------------------------------------------------------------------------
-- Asking: a slot can now carry "in_app": true and "user": <profile id>.
-- ---------------------------------------------------------------------------
create or replace function public.request_trial_esign(p_trial uuid, p_slots jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare x jsonb; v_in_app boolean; v_user uuid; v_name text; t public.trials; v_id uuid; v_new boolean;
begin
  if not public.can_edit_trial(p_trial) then
    raise exception 'Only the person who added this trial, the person responsible, and Network Planners, Managers and Admins can ask for signatures.';
  end if;
  select * into t from public.trials where id = p_trial;
  if not found or not (t.is_mpt or t.form_type <> '') then
    raise exception 'This trial has no form to sign.';
  end if;
  for x in select * from jsonb_array_elements(coalesce(p_slots, '[]'::jsonb)) loop
    if coalesce(x->>'slot', '') = '' or coalesce(x->>'label', '') = '' then continue; end if;
    v_in_app := coalesce((x->>'in_app')::boolean, false);
    v_user := case when v_in_app then public.try_uuid(x->>'user') end;
    v_name := trim(coalesce(x->>'name', ''));
    if v_user is not null then
      select full_name into v_name from public.profiles
       where id = v_user and is_active and role not in ('intern', 'viewer');
      if not found then raise exception 'Pick someone who can sign in the app (not an Intern or Viewer).'; end if;
    end if;

    select id, false into v_id, v_new from public.trial_signoffs where trial_id = p_trial and slot = x->>'slot';
    if v_id is null then
      insert into public.trial_signoffs (trial_id, slot, slot_label, final, requested_name, in_app, signer_id)
      values (p_trial, x->>'slot', x->>'label', coalesce((x->>'final')::boolean, false), v_name, v_in_app, v_user)
      returning id into v_id;
      v_new := true;
    else
      update public.trial_signoffs
         set requested_name = v_name, in_app = v_in_app, signer_id = v_user
       where id = v_id and signed_at is null
         and (signer_id is distinct from v_user or in_app is distinct from v_in_app or requested_name is distinct from v_name);
      v_new := found;
    end if;

    -- the person picked to sign in the app hears about it in the bell
    if v_new and v_user is not null and v_user is distinct from auth.uid() then
      insert into public.notifications (user_id, actor_id, kind, title, trial_id, project_id)
      values (v_user, auth.uid(), 'trial_sign_request',
              left('asked you to sign the trial form for ' || coalesce(nullif(t.mould, ''), 'a trial')
                   || ' as ' || (x->>'label'), 300),
              t.id, t.project_id);
    end if;
  end loop;
end $$;
grant execute on function public.request_trial_esign(uuid, jsonb) to authenticated;

-- In-app sign-offs have no link.
create or replace function public.trial_signoff_links(p_trial uuid)
returns table (id uuid, token text) language sql stable security definer set search_path = public as $$
  select s.id, s.token from public.trial_signoffs s
  where s.trial_id = p_trial and not s.in_app and public.can_edit_trial(p_trial)
$$;
grant execute on function public.trial_signoff_links(uuid) to authenticated;

create or replace function public.esign_open(p_token text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare s public.trial_signoffs;
begin
  select * into s from public.trial_signoffs where token = p_token and not in_app;
  if not found or length(coalesce(p_token, '')) < 32 then return null; end if;
  return public.trial_bundle(s.trial_id) || jsonb_build_object(
    'me', jsonb_build_object('id', s.id, 'slot', s.slot, 'slot_label', s.slot_label, 'final', s.final,
                             'requested_name', s.requested_name, 'signed_at', s.signed_at),
    'waiting_for', case when s.final then coalesce((select jsonb_agg(o.slot_label order by o.created_at)
        from public.trial_signoffs o where o.trial_id = s.trial_id and not o.final and o.signed_at is null), '[]'::jsonb)
      else '[]'::jsonb end);
end $$;
grant execute on function public.esign_open(text) to anon, authenticated;

-- Shared by the link and the in-app signing: checks the answer, saves it and tells the trial's people.
create or replace function public.trial_signoff_save(p_id uuid, p_name text, p_result text, p_remarks text, p_signature text, p_by uuid)
returns void language plpgsql security definer set search_path = public as $$
declare s public.trial_signoffs; t public.trials; v_title text; u uuid;
begin
  select * into s from public.trial_signoffs where id = p_id for update;
  if not found then raise exception 'This sign request is not there any more.'; end if;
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
         remarks = left(trim(coalesce(p_remarks, '')), 4000), signature = p_signature, signed_by = p_by
   where id = s.id;

  select * into t from public.trials where id = s.trial_id;
  v_title := s.slot_label || ' signed the trial form for ' || coalesce(nullif(t.mould, ''), 'a trial')
             || case when p_result = 'failed' then ' and marked it Failed' else ' (OK)' end;
  for u in select distinct x from unnest(array[t.owner_id, t.created_by]) x where x is not null and x is distinct from p_by loop
    insert into public.notifications (user_id, actor_id, kind, title, trial_id, project_id)
    values (u, null, 'trial_signed', left(v_title, 300), t.id, t.project_id);
  end loop;
end $$;
revoke execute on function public.trial_signoff_save(uuid, text, text, text, text, uuid) from public, anon, authenticated;

create or replace function public.esign_submit(p_token text, p_name text, p_result text, p_remarks text, p_signature text)
returns void language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  select id into v_id from public.trial_signoffs where token = p_token and not in_app;
  if v_id is null then raise exception 'This sign link is not valid any more.'; end if;
  perform public.trial_signoff_save(v_id, p_name, p_result, p_remarks, p_signature, null);
end $$;
grant execute on function public.esign_submit(text, text, text, text, text) to anon, authenticated;

-- Sign in the app: the person asked, or anyone who can sign when nobody was picked.
create or replace function public.sign_trial_in_app(p_signoff uuid, p_result text, p_remarks text, p_signature text)
returns void language plpgsql security definer set search_path = public as $$
declare s public.trial_signoffs; v_name text;
begin
  select * into s from public.trial_signoffs where id = p_signoff;
  if not found or not s.in_app then raise exception 'This part of the form is signed with a link, not in the app.'; end if;
  if not public.can_sign_in_app() then raise exception 'Interns and Viewers can''t sign trial forms.'; end if;
  if s.signer_id is not null and s.signer_id <> auth.uid() then
    raise exception 'Only % can sign this part of the form.', s.requested_name;
  end if;
  select full_name into v_name from public.profiles where id = auth.uid();
  perform public.trial_signoff_save(s.id, v_name, p_result, p_remarks, p_signature, auth.uid());
end $$;
revoke execute on function public.sign_trial_in_app(uuid, text, text, text) from public, anon;
grant execute on function public.sign_trial_in_app(uuid, text, text, text) to authenticated;
