-- Payment tracking (Yash, 2026-12-03): R&D purchase requests (PRs), like the "PR Data For R&D"
-- Excel sheet. One row per PR; a PR can hold several asset lines (description, old and new asset
-- code, order no), kept in `items`. Numbered 1, 2, 3… within each financial year (April to March).
-- Everyone signed in except Interns sees them; everyone except Viewers and Interns adds them.

create table if not exists public.purchase_requests (
  id uuid primary key default gen_random_uuid(),
  seq int not null default 0,
  -- the year the financial year starts in (2026 = 2026/27), from the month
  fy int not null default 0,
  -- the month the PR belongs to (always the 1st)
  month date not null,
  category text not null default 'local' check (category in ('local', 'capex', 'import')),
  responsible_id uuid references public.profiles (id) on delete set null,
  cost_center text not null default '' check (length(cost_center) <= 80),
  gl text not null default '' check (length(gl) <= 40),
  usd_amount numeric(14, 2),
  pr_value numeric(16, 2),
  pr_date date,
  pr_no text not null default '' check (length(pr_no) <= 40),
  pr_status text not null default 'pending' check (pr_status in ('pending', 'done', 'cancelled')),
  po_no text not null default '' check (length(po_no) <= 40),
  grn_status text not null default '' check (grn_status in ('', 'pending', 'done', 'cancelled')),
  -- [{ "description", "old_asset", "new_asset", "order_no" }]
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 50),
  notes text not null default '' check (length(notes) <= 2000),
  project_id uuid references public.projects (id) on delete set null,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists purchase_requests_fy_idx on public.purchase_requests (fy, seq);

-- Month is always the 1st; the financial year follows it; a new PR (or one moved to another
-- financial year) gets the next number in that year.
create or replace function public.purchase_request_number()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  new.month := date_trunc('month', new.month)::date;
  new.fy := case when extract(month from new.month) >= 4 then extract(year from new.month)::int
                 else extract(year from new.month)::int - 1 end;
  if tg_op = 'INSERT' or new.fy <> old.fy then
    perform pg_advisory_xact_lock(hashtext('purchase_requests'), new.fy);
    new.seq := coalesce((select max(seq) from public.purchase_requests where fy = new.fy), 0) + 1;
  else
    new.seq := old.seq;
  end if;
  return new;
end $$;
drop trigger if exists purchase_requests_number on public.purchase_requests;
create trigger purchase_requests_number before insert or update on public.purchase_requests
  for each row execute function public.purchase_request_number();
drop trigger if exists purchase_requests_touch on public.purchase_requests;
create trigger purchase_requests_touch before update on public.purchase_requests
  for each row execute function public.touch_updated_at();

alter table public.purchase_requests enable row level security;
drop policy if exists "read" on public.purchase_requests;
drop policy if exists "create" on public.purchase_requests;
drop policy if exists "edit" on public.purchase_requests;
drop policy if exists "delete" on public.purchase_requests;
create policy "read" on public.purchase_requests for select to authenticated
  using (coalesce(public.my_role() <> 'intern', false));
create policy "create" on public.purchase_requests for insert to authenticated
  with check (public.can_contribute() and created_by = auth.uid());
-- the person who added it, the person responsible, and Coordinators, Managers and Admins edit it
create policy "edit" on public.purchase_requests for update to authenticated
  using (public.can_contribute() and (created_by = auth.uid() or responsible_id = auth.uid() or public.can_approve()))
  with check (public.can_contribute());
create policy "delete" on public.purchase_requests for delete to authenticated
  using (public.can_contribute() and (created_by = auth.uid() or public.can_approve()));
grant select, insert, update, delete on public.purchase_requests to authenticated;
grant all on public.purchase_requests to service_role;
