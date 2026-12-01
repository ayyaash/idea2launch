-- R&D Trials: digital trial forms (phase 1).
-- Every trial can carry a filled-in form. When creating a trial people say whether it is an
-- MPT (Main Plant Trial). An MPT carries the MPT cover sheet; any other trial picks its form
-- type (Injection Moulding, Blow Moulding, Foiling, Screen Printing or General).
-- Old trials keep working with no form (form_type '').
alter table public.trials add column if not exists is_mpt boolean not null default false;
alter table public.trials add column if not exists form_type text not null default '';
alter table public.trials drop constraint if exists trials_form_type_check;
alter table public.trials add constraint trials_form_type_check
  check (form_type in ('', 'injection', 'blow', 'foiling', 'screen', 'general'));
-- the filled-in values, as { version, header: {...}, values: {...}, ... } (see src/lib/trialForms.ts)
alter table public.trials add column if not exists form_data jsonb not null default '{}'::jsonb;
-- an MPT's child trials (one per process step); used from phase 3
alter table public.trials add column if not exists parent_id uuid references public.trials (id) on delete set null;
create index if not exists trials_parent_idx on public.trials (parent_id) where parent_id is not null;
-- an MPT has no form type of its own
alter table public.trials drop constraint if exists trials_mpt_form_check;
alter table public.trials add constraint trials_mpt_form_check check (not is_mpt or form_type = '');

-- Photos on a trial form (machine setting screens…) go in the attachments bucket under
-- trials/<trial id>/…  Anyone who can edit the trial can upload; everyone signed in can read
-- (the bucket's read policy); the uploader or a Manager/Admin can delete (its delete policy).
create or replace function public.can_edit_trial(p_trial uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.trials t
    where t.id = p_trial
      and (t.created_by = auth.uid() or t.owner_id = auth.uid() or public.can_approve())
  ) and public.my_role() is not null
$$;
grant execute on function public.can_edit_trial(uuid) to authenticated;

drop policy if exists "trial photos upload" on storage.objects;
create policy "trial photos upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'attachments'
              and (storage.foldername(name))[1] = 'trials'
              and public.can_edit_trial(((storage.foldername(name))[2])::uuid));

-- Saving a form goes through this function so the person responsible can fill it in even
-- when they can't edit the trial itself (an intern account).
create or replace function public.save_trial_form(p_trial uuid, p_data jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.can_edit_trial(p_trial) then
    raise exception 'Only the person who added this trial, the person responsible, and Project Coordinators, Managers and Admins can fill in its form.';
  end if;
  if jsonb_typeof(p_data) <> 'object' then
    raise exception 'The form data is not valid.';
  end if;
  update public.trials set form_data = p_data where id = p_trial;
end $$;
grant execute on function public.save_trial_form(uuid, jsonb) to authenticated;
