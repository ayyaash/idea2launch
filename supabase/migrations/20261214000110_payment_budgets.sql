-- Payment budgeting dashboard (Yash, 2026-12-14).
-- 1. Budgets: one yearly amount per cost center + GL for each financial year (April to March).
--    Admin, Manager and Network Planner set them; everyone who sees Payment tracking reads them.
-- 2. Purchase orders become their own records (PO no, date, supplier, linked PR, cost center, GL,
--    amount, status Open/Closed and release stage). A PR's po_no now follows the POs linked to it.
-- Expenses are not stored: the app counts the PR value of PRs that are not cancelled and are
-- either Done or have a PO.

create table if not exists public.budgets (
  id uuid primary key default gen_random_uuid(),
  -- the year the financial year starts in (2026 = 2026/27)
  fy int not null check (fy between 2000 and 2100),
  cost_center text not null check (length(trim(cost_center)) between 1 and 80),
  gl text not null default '' check (length(gl) <= 40),
  gl_name text not null default '' check (length(gl_name) <= 120),
  amount numeric(16, 2) not null default 0 check (amount >= 0),
  notes text not null default '' check (length(notes) <= 1000),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (fy, cost_center, gl)
);
drop trigger if exists budgets_touch on public.budgets;
create trigger budgets_touch before update on public.budgets
  for each row execute function public.touch_updated_at();

alter table public.budgets enable row level security;
drop policy if exists "read" on public.budgets;
drop policy if exists "create" on public.budgets;
drop policy if exists "edit" on public.budgets;
drop policy if exists "delete" on public.budgets;
create policy "read" on public.budgets for select to authenticated
  using (coalesce(public.my_role() <> 'intern', false));
create policy "create" on public.budgets for insert to authenticated with check (public.can_approve());
create policy "edit" on public.budgets for update to authenticated using (public.can_approve()) with check (public.can_approve());
create policy "delete" on public.budgets for delete to authenticated using (public.can_approve());
grant select, insert, update, delete on public.budgets to authenticated;
grant all on public.budgets to service_role;


create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  -- financial year, from po_date (set by the trigger)
  fy int not null default 0,
  po_no text not null check (length(trim(po_no)) between 1 and 40),
  po_date date not null default current_date,
  supplier text not null default '' check (length(supplier) <= 160),
  pr_id uuid references public.purchase_requests (id) on delete set null,
  cost_center text not null default '' check (length(cost_center) <= 80),
  gl text not null default '' check (length(gl) <= 40),
  amount numeric(16, 2),
  status text not null default 'open' check (status in ('open', 'closed')),
  release_stage text not null default 'draft'
    check (release_stage in ('draft', 'pending_approval', 'partially_released', 'fully_released', 'closed')),
  notes text not null default '' check (length(notes) <= 2000),
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists purchase_orders_fy_idx on public.purchase_orders (fy, po_date);
create index if not exists purchase_orders_pr_idx on public.purchase_orders (pr_id);

create or replace function public.purchase_order_fy()
returns trigger language plpgsql set search_path = public as $$
begin
  new.fy := case when extract(month from new.po_date) >= 4 then extract(year from new.po_date)::int
                 else extract(year from new.po_date)::int - 1 end;
  return new;
end $$;
drop trigger if exists purchase_orders_fy on public.purchase_orders;
create trigger purchase_orders_fy before insert or update on public.purchase_orders
  for each row execute function public.purchase_order_fy();
drop trigger if exists purchase_orders_touch on public.purchase_orders;
create trigger purchase_orders_touch before update on public.purchase_orders
  for each row execute function public.touch_updated_at();

-- A PR's "PO no" lists the POs linked to it (kept for the PR list and its Excel).
create or replace function public.purchase_order_sync_pr()
returns trigger language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  ids := array_remove(array[
    case when tg_op <> 'INSERT' then old.pr_id end,
    case when tg_op <> 'DELETE' then new.pr_id end], null);
  update public.purchase_requests pr
     set po_no = left(coalesce((select string_agg(po.po_no, ', ' order by po.po_date, po.po_no)
                                  from public.purchase_orders po where po.pr_id = pr.id), ''), 40)
   where pr.id = any (ids);
  return null;
end $$;
drop trigger if exists purchase_orders_sync_pr on public.purchase_orders;
create trigger purchase_orders_sync_pr after insert or update or delete on public.purchase_orders
  for each row execute function public.purchase_order_sync_pr();

alter table public.purchase_orders enable row level security;
drop policy if exists "read" on public.purchase_orders;
drop policy if exists "create" on public.purchase_orders;
drop policy if exists "edit" on public.purchase_orders;
drop policy if exists "delete" on public.purchase_orders;
create policy "read" on public.purchase_orders for select to authenticated
  using (coalesce(public.my_role() <> 'intern', false));
create policy "create" on public.purchase_orders for insert to authenticated
  with check (public.can_contribute() and created_by = auth.uid());
-- the person who added it, the person responsible for its PR, and Network Planners, Managers and Admins edit it
create policy "edit" on public.purchase_orders for update to authenticated
  using (public.can_contribute() and (created_by = auth.uid() or public.can_approve()
    or exists (select 1 from public.purchase_requests pr where pr.id = pr_id and pr.responsible_id = auth.uid())))
  with check (public.can_contribute());
create policy "delete" on public.purchase_orders for delete to authenticated
  using (public.can_contribute() and (created_by = auth.uid() or public.can_approve()));
grant select, insert, update, delete on public.purchase_orders to authenticated;
grant all on public.purchase_orders to service_role;

-- PO numbers already typed on PRs become PO records (once).
insert into public.purchase_orders (po_no, po_date, pr_id, cost_center, gl, amount, status, release_stage, created_by)
select left(trim(pr.po_no), 40), coalesce(pr.pr_date, pr.month), pr.id, pr.cost_center, pr.gl, pr.pr_value,
       case when pr.grn_status = 'done' then 'closed' else 'open' end,
       case when pr.grn_status = 'done' then 'fully_released' else 'pending_approval' end,
       pr.created_by
  from public.purchase_requests pr
 where trim(pr.po_no) <> ''
   and not exists (select 1 from public.purchase_orders po where po.pr_id = pr.id);
