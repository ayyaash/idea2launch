-- R&D Trials: a detail page for each trial, with a running feedback log, any number of
-- document links, and the trial's result.
alter table public.trials add column if not exists result text not null default '';
alter table public.trials drop constraint if exists trials_result_check;
alter table public.trials add constraint trials_result_check check (result in ('', 'pass', 'fail', 'retrial'));

-- Feedback notes, newest last. Everyone except Viewers and Interns can add, and so can the
-- person responsible for the trial (an intern account too). People delete their own;
-- Coordinators, Managers and Admins delete any.
create table if not exists public.trial_notes (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null references public.trials (id) on delete cascade,
  author_id uuid default auth.uid() references public.profiles (id) on delete set null,
  body text not null check (length(btrim(body)) > 0),
  created_at timestamptz not null default now()
);
create index if not exists trial_notes_trial_idx on public.trial_notes (trial_id, created_at);

-- Document links (SharePoint, OneDrive, Drive…). Same rules as notes.
create table if not exists public.trial_links (
  id uuid primary key default gen_random_uuid(),
  trial_id uuid not null references public.trials (id) on delete cascade,
  url text not null check (url ~* '^https?://'),
  label text not null default '',
  added_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists trial_links_trial_idx on public.trial_links (trial_id, created_at);

alter table public.trial_notes enable row level security;
alter table public.trial_links enable row level security;
drop policy if exists "read" on public.trial_notes;
drop policy if exists "create" on public.trial_notes;
drop policy if exists "delete" on public.trial_notes;
create policy "read" on public.trial_notes for select to authenticated using (public.my_role() is not null);
create policy "create" on public.trial_notes for insert to authenticated
  with check (author_id = auth.uid() and (public.can_contribute()
    or exists (select 1 from public.trials t where t.id = trial_id and t.owner_id = auth.uid())));
create policy "delete" on public.trial_notes for delete to authenticated
  using (author_id = auth.uid() or public.can_approve());
drop policy if exists "read" on public.trial_links;
drop policy if exists "create" on public.trial_links;
drop policy if exists "delete" on public.trial_links;
create policy "read" on public.trial_links for select to authenticated using (public.my_role() is not null);
create policy "create" on public.trial_links for insert to authenticated
  with check (added_by = auth.uid() and (public.can_contribute()
    or exists (select 1 from public.trials t where t.id = trial_id and t.owner_id = auth.uid())));
create policy "delete" on public.trial_links for delete to authenticated
  using (added_by = auth.uid() or public.can_approve());
grant select, insert, delete on public.trial_notes, public.trial_links to authenticated;
grant all on public.trial_notes, public.trial_links to service_role;
