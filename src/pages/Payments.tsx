import { DateInput } from "../components/DatePicker";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { format, parseISO } from "date-fns";
import { ChevronLeft, ChevronRight, Download, Plus, Search, X, Wallet, Clock, PackageCheck, Trash2, Receipt, LayoutDashboard, ShoppingCart, PiggyBank } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import { canContribute } from "../lib/perms";
import { fmtDate } from "../lib/format";
import type { Budget, PrCategory, PrItem, PrStatus, PurchaseOrder, PurchaseRequest } from "../lib/types";
import {
  PR_CATEGORIES, PR_CATEGORY_LABEL, PR_CATEGORY_STYLE, PR_STATUSES, PR_STATUS_LABEL, PR_STATUS_STYLE,
  PO_STAGE_STYLE, canDeletePr, canEditPr, fyLabel, fyMonths, fyOf, money,
} from "../lib/payments";
import PaymentsDashboard from "../components/payments/PaymentsDashboard";
import PoList from "../components/payments/PoList";
import Budgets from "../components/payments/Budgets";
import { Chip, Dash } from "../components/payments/bits";
import { Avatar, Button, FilterBar, Stat, Card, EmptyState, Field, Input, Modal, PageHeader, Select, Spinner, Tabs, Textarea, cx, useConfirm } from "../components/ui";
import { PersonSelect, ProjectSearchSelect } from "../components/pickers";
import { useToast } from "../components/Toast";

const emptyItem = (): PrItem => ({ description: "", old_asset: "", new_asset: "", order_no: "" });
const monthName = (m: string) => format(parseISO(m), "MMM").toUpperCase();

type View = "dashboard" | "prs" | "pos" | "budgets";
const VIEWS: View[] = ["dashboard", "prs", "pos", "budgets"];

export interface PaymentsData {
  prs: PurchaseRequest[];
  pos: PurchaseOrder[];
  budgets: Budget[];
  /** Cost centers and GLs used before (any year), as suggestions. */
  used: { cc: string[]; gl: string[] };
}
export interface PaymentsViewProps {
  fy: number;
  data: PaymentsData;
  reload: () => void;
  /** Page title, year switcher, the view's own buttons, and the tabs. */
  header: (actions?: ReactNode) => ReactNode;
  goTo: (v: View) => void;
}

export default function Payments() {
  const [params, setParams] = useSearchParams();
  const view: View = VIEWS.includes(params.get("view") as View) ? (params.get("view") as View) : "dashboard";
  const goTo = (v: View) => setParams((p) => { if (v === "dashboard") p.delete("view"); else p.set("view", v); return p; }, { replace: true });
  const [fy, setFy] = useState(() => fyOf(new Date()));
  const [data, setData] = useState<PaymentsData | null>(null);

  const load = useCallback(async () => {
    const [prs, pos, budgets, a, b, c] = await Promise.all([
      supabase.from("purchase_requests").select("*").eq("fy", fy).order("seq"),
      supabase.from("purchase_orders").select("*").eq("fy", fy).order("po_date").order("po_no"),
      supabase.from("budgets").select("*").eq("fy", fy).order("cost_center").order("gl"),
      supabase.from("purchase_requests").select("cost_center, gl").limit(3000),
      supabase.from("budgets").select("cost_center, gl").limit(3000),
      supabase.from("purchase_orders").select("cost_center, gl").limit(3000),
    ]);
    const all = [...(a.data ?? []), ...(b.data ?? []), ...(c.data ?? [])] as { cost_center: string; gl: string }[];
    const uniq = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter(Boolean))].sort((x, y) => x.localeCompare(y));
    setData({
      prs: (prs.data ?? []) as PurchaseRequest[],
      pos: ((pos.data ?? []) as PurchaseOrder[]).map((p) => ({ ...p, amount: p.amount == null ? null : Number(p.amount) })),
      budgets: ((budgets.data ?? []) as Budget[]).map((x) => ({ ...x, amount: Number(x.amount) })),
      used: { cc: uniq(all.map((r) => r.cost_center)), gl: uniq(all.map((r) => r.gl)) },
    });
  }, [fy]);
  useEffect(() => { setData(null); load(); }, [load]);

  const subtitle: Record<View, string> = {
    dashboard: `Budget, spend, PRs and POs for ${fyLabel(fy)}.`,
    prs: `R&D purchase requests for ${fyLabel(fy)}: PR and PO numbers, asset codes, values and GRN.`,
    pos: `Purchase orders for ${fyLabel(fy)}: supplier, amount, status and release stage.`,
    budgets: `Yearly budget per cost center and GL for ${fyLabel(fy)}.`,
  };
  const header = (actions?: ReactNode) => (<>
    <PageHeader icon={<Wallet />} title="Payment tracking" subtitle={subtitle[view]}
      actions={<>
        <div className="flex items-center rounded-lg bg-white ring-1 ring-line shadow-card">
          <button aria-label="Previous year" className="p-2 text-slate-500 hover:text-ink" onClick={() => setFy(fy - 1)}><ChevronLeft className="size-4" /></button>
          <span className="px-1 text-sm font-semibold text-ink tabular-nums">FY {fyLabel(fy)}</span>
          <button aria-label="Next year" className="p-2 text-slate-500 hover:text-ink" onClick={() => setFy(fy + 1)}><ChevronRight className="size-4" /></button>
        </div>
        {actions}
      </>} />
    <div className="mb-4">
      <Tabs value={view} onChange={goTo} tabs={[
        { id: "dashboard", label: "Dashboard", icon: <LayoutDashboard /> },
        { id: "prs", label: "PRs", icon: <Receipt /> },
        { id: "pos", label: "POs", icon: <ShoppingCart /> },
        { id: "budgets", label: "Budgets", icon: <PiggyBank /> },
      ]} />
    </div>
  </>);

  const store = useStore();
  if (!store.ready || !data) return <div className="mx-auto max-w-[1400px]">{header()}<Spinner /></div>;
  const props: PaymentsViewProps = { fy, data, reload: load, header, goTo };
  return (
    <div className="mx-auto max-w-[1400px]">
      {view === "dashboard" ? <PaymentsDashboard key={fy} {...props} />
        : view === "pos" ? <PoList key={fy} {...props} />
        : view === "budgets" ? <Budgets key={fy} {...props} />
        : <PrList key={fy} {...props} />}
    </div>
  );
}

function PrList({ fy, data, reload: load, header }: PaymentsViewProps) {
  const store = useStore();
  const { me } = useAuth();
  const rows = data.prs;
  const used = data.used;
  const [q, setQ] = useState("");
  const [month, setMonth] = useState("");
  const [category, setCategory] = useState<"" | PrCategory>("");
  const [person, setPerson] = useState("");
  const [costCenter, setCostCenter] = useState("");
  const [prStatus, setPrStatus] = useState<"" | PrStatus>("");
  const [grn, setGrn] = useState<"" | PrStatus | "none">("");
  const [project, setProject] = useState("");
  const [editing, setEditing] = useState<PurchaseRequest | "new" | null>(null);

  const match = useCallback((r: PurchaseRequest) => {
    if (month && r.month !== month) return false;
    if (category && r.category !== category) return false;
    if (person && (person === "none" ? r.responsible_id : r.responsible_id !== person)) return false;
    if (costCenter && r.cost_center.trim() !== costCenter) return false;
    if (prStatus && r.pr_status !== prStatus) return false;
    if (grn && (grn === "none" ? r.grn_status : r.grn_status !== grn)) return false;
    if (project && (project === "none" ? r.project_id : r.project_id !== project)) return false;
    if (q) {
      const s = q.toLowerCase();
      const p = r.project_id ? store.projectById.get(r.project_id) : undefined;
      const hay = [String(r.seq), r.pr_no, r.po_no, r.cost_center, r.gl, r.notes, p?.code ?? "", p?.name ?? "",
        r.responsible_id ? store.profileById.get(r.responsible_id)?.full_name ?? "" : "",
        ...r.items.flatMap((i) => [i.description, i.old_asset, i.new_asset, i.order_no])];
      if (!hay.some((x) => x.toLowerCase().includes(s))) return false;
    }
    return true;
  }, [month, category, person, costCenter, prStatus, grn, project, q, store.projectById, store.profileById]);
  const shown = useMemo(() => rows.filter(match), [rows, match]);
  const filtering = !!(q || month || category || person || costCenter || prStatus || grn || project);
  const clear = () => { setQ(""); setMonth(""); setCategory(""); setPerson(""); setCostCenter(""); setPrStatus(""); setGrn(""); setProject(""); };

  const people = useMemo(() => {
    const ids = new Set(rows.map((r) => r.responsible_id).filter(Boolean) as string[]);
    if (person && person !== "none") ids.add(person);
    return [...ids].map((id) => [id, store.profileById.get(id)?.full_name ?? "Former member"] as const).sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows, person, store.profileById]);
  const costCenters = useMemo(() => [...new Set(rows.map((r) => r.cost_center.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)), [rows]);

  const totals = useMemo(() => {
    const live = shown.filter((r) => r.pr_status !== "cancelled");
    return {
      value: live.reduce((s, r) => s + (r.pr_value ?? 0), 0),
      usd: live.reduce((s, r) => s + (r.usd_amount ?? 0), 0),
      count: shown.length,
      pending: shown.filter((r) => r.pr_status === "pending").length,
      grnPending: shown.filter((r) => r.pr_status !== "cancelled" && r.grn_status === "pending").length,
    };
  }, [shown]);

  async function exportExcel() {
    const { default: writeExcelFile } = await import("write-excel-file/browser");
    const h = (v: string) => ({ value: v, fontWeight: "bold" as const });
    const s = (v: string | null | undefined) => (v ? { value: v, type: String } : null);
    const n = (v: number | null) => (v == null ? null : { value: v, type: Number, format: "#,##0.00" });
    const d = (v: string | null) => (v ? { value: parseISO(v), type: Date, format: "m/d/yyyy" } : null);
    const lines = (r: PurchaseRequest, k: keyof PrItem) => s(r.items.map((i) => i[k] || "N/A").join("\n"));
    const data = [
      ["No", "Month", "Category", "Responsible", "Cost center", "GL", "$ Amount", "PR value", "Old asset code", "New asset code", "Order no", "PR date", "PR no", "PR status", "Description / item", "PO no", "GRN status", "Project", "Notes"].map(h),
      ...shown.map((r) => {
        const p = r.project_id ? store.projectById.get(r.project_id) : undefined;
        return [
          { value: r.seq, type: Number }, s(monthName(r.month)), s(PR_CATEGORY_LABEL[r.category]),
          s(r.responsible_id ? store.profileById.get(r.responsible_id)?.full_name : ""), s(r.cost_center), s(r.gl),
          n(r.usd_amount), n(r.pr_value), lines(r, "old_asset"), lines(r, "new_asset"), lines(r, "order_no"),
          d(r.pr_date), s(r.pr_no), s(PR_STATUS_LABEL[r.pr_status]), s(r.items.map((i) => i.description).filter(Boolean).join("\n")),
          s(r.po_no), s(r.grn_status ? PR_STATUS_LABEL[r.grn_status] : ""), s(p ? `${p.code} · ${p.name}` : ""), s(r.notes),
        ];
      }),
    ];
    await writeExcelFile([{ data, sheet: `PR ${fyLabel(fy).replace("/", "-")}`, columns: [6, 8, 10, 18, 24, 12, 12, 14, 14, 16, 12, 12, 14, 11, 30, 14, 11, 30, 40].map((width) => ({ width })) }] as never)
      .toFile(`PR data for R&D ${fyLabel(fy).replace("/", "-")}${filtering ? " (filtered)" : ""}.xlsx`);
  }

  const projects = [...store.projects].sort((a, b) => a.code.localeCompare(b.code));

  return (
    <>
      {header(<>
          <Button icon={<Download className="size-4" />} onClick={exportExcel} disabled={!shown.length}
            title={filtering ? "Exports only the PRs that match the filters" : "Exports every PR in this year"}>Excel</Button>
          {canContribute(me) && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>New PR</Button>}
        </>)}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat icon={<Wallet />} label={filtering ? "PR value (filtered)" : "PR value"} value={money(totals.value)}
          note={totals.usd ? `$ ${money(totals.usd)}` : undefined} />
        <Stat icon={<Receipt />} label="PRs" value={String(totals.count)} />
        <Stat icon={<Clock />} label="PR pending" value={String(totals.pending)}
          onClick={() => setPrStatus(prStatus === "pending" ? "" : "pending")} active={prStatus === "pending"} />
        <Stat icon={<PackageCheck />} label="GRN pending" value={String(totals.grnPending)}
          onClick={() => setGrn(grn === "pending" ? "" : "pending")} active={grn === "pending"} />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5">
          <div className="relative min-w-48 flex-1 sm:max-w-72">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" />
            <Input aria-label="Search PRs" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search PR, PO, asset code, item…" className="pl-8" />
          </div>
          <FilterBar inline active={[month, category, person, costCenter, prStatus, grn, project].filter(Boolean).length}>
          <Select aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-auto">
            <option value="">All months</option>
            {fyMonths(fy).map((m) => <option key={m} value={m}>{format(parseISO(m), "MMMM yyyy")}</option>)}
          </Select>
          <Select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value as "" | PrCategory)} className="w-auto">
            <option value="">All categories</option>
            {PR_CATEGORIES.map((c) => <option key={c} value={c}>{PR_CATEGORY_LABEL[c]}</option>)}
          </Select>
          <Select aria-label="Responsible" value={person} onChange={(e) => setPerson(e.target.value)} className="w-auto">
            <option value="">Everyone</option>
            {people.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            <option value="none">No one responsible</option>
          </Select>
          <Select aria-label="Cost center" value={costCenter} onChange={(e) => setCostCenter(e.target.value)} className="w-auto max-w-56">
            <option value="">All cost centers</option>
            {costCenters.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
          <Select aria-label="PR status" value={prStatus} onChange={(e) => setPrStatus(e.target.value as "" | PrStatus)} className="w-auto">
            <option value="">Any PR status</option>
            {PR_STATUSES.map((s) => <option key={s} value={s}>PR {PR_STATUS_LABEL[s]}</option>)}
          </Select>
          <Select aria-label="GRN status" value={grn} onChange={(e) => setGrn(e.target.value as "" | PrStatus | "none")} className="w-auto">
            <option value="">Any GRN status</option>
            {PR_STATUSES.map((s) => <option key={s} value={s}>GRN {PR_STATUS_LABEL[s]}</option>)}
            <option value="none">No GRN yet</option>
          </Select>
          <Select aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)} className="w-auto max-w-56">
            <option value="">All projects</option>
            <option value="none">No project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
          </Select>
          {filtering && <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={clear}>Clear</Button>}
          </FilterBar>
        </div>

        {shown.length === 0 ? (
          <div className="p-4">
            <EmptyState icon={<Wallet className="size-8" />}
              title={rows.length ? "No PRs match these filters" : `No purchase requests for ${fyLabel(fy)}`}
              text={rows.length ? undefined : "Add a PR when it's raised. Fill in the PO number, asset codes and GRN as it moves along."}
              action={!rows.length && canContribute(me) ? <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>New PR</Button> : undefined} />
          </div>
        ) : (
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full min-w-[1560px] text-sm">
              <thead className="bg-slate-50 text-left text-xs whitespace-nowrap text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-right font-medium">No</th>
                  <th className="px-2 py-2 font-medium">Month</th>
                  <th className="px-2 py-2 font-medium">Category</th>
                  <th className="px-2 py-2 font-medium">Responsible</th>
                  <th className="px-2 py-2 font-medium">Description / item</th>
                  <th className="px-2 py-2 font-medium">Cost center</th>
                  <th className="px-2 py-2 font-medium">GL</th>
                  <th className="px-2 py-2 text-right font-medium">$ Amount</th>
                  <th className="px-2 py-2 text-right font-medium">PR value</th>
                  <th className="px-2 py-2 font-medium">Old asset</th>
                  <th className="px-2 py-2 font-medium">New asset</th>
                  <th className="px-2 py-2 font-medium">Order no</th>
                  <th className="px-2 py-2 font-medium">PR date</th>
                  <th className="px-2 py-2 font-medium">PR no</th>
                  <th className="px-2 py-2 font-medium">PR status</th>
                  <th className="px-2 py-2 font-medium">PO no</th>
                  <th className="px-2 py-2 font-medium">GRN</th>
                  <th className="px-2 py-2 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {shown.map((r) => <PrRow key={r.id} r={r} onOpen={() => setEditing(r)} />)}
              </tbody>
              {shown.length > 1 && (
                <tfoot className="border-t border-line bg-slate-50 text-sm font-semibold text-ink">
                  <tr>
                    <td className="px-3 py-2" colSpan={7}>Total{totals.count > shown.filter((r) => r.pr_status !== "cancelled").length ? <span className="font-normal text-slate-500"> (cancelled PRs left out)</span> : null}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{totals.usd ? money(totals.usd) : ""}</td>
                    <td className="px-2 py-2 text-right tabular-nums">{money(totals.value)}</td>
                    <td colSpan={9} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </Card>

      {editing && (
        <PrForm pr={editing === "new" ? null : editing} fy={fy} costCenters={used.cc} gls={used.gl}
          pos={data.pos.filter((p) => editing !== "new" && p.pr_id === editing.id)}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />
      )}
    </>
  );
}


function PrRow({ r, onOpen }: { r: PurchaseRequest; onOpen: () => void }) {
  const store = useStore();
  const owner = r.responsible_id ? store.profileById.get(r.responsible_id) : undefined;
  const p = r.project_id ? store.projectById.get(r.project_id) : undefined;
  const items = r.items.length ? r.items : [emptyItem()];
  /** One line per asset, like the merged rows in the Excel sheet. */
  const perItem = (k: keyof PrItem, mono = true) => (
    <div className="space-y-1">{items.map((i, n) => <div key={n} className={cx("whitespace-nowrap", mono && "tabular-nums")}>{i[k] || <span className="text-slate-300">N/A</span>}</div>)}</div>
  );
  return (
    <tr className={cx("cursor-pointer align-top hover:bg-slate-50", r.pr_status === "cancelled" && "text-slate-400 [&_td]:opacity-70")} onClick={onOpen}>
      <td className="px-3 py-2.5 text-right font-semibold tabular-nums text-ink">{r.seq}</td>
      <td className="px-2 py-2.5 font-medium text-slate-700">{monthName(r.month)}</td>
      <td className="px-2 py-2.5"><Chip label={PR_CATEGORY_LABEL[r.category]} style={PR_CATEGORY_STYLE[r.category]} /></td>
      <td className="px-2 py-2.5">{owner ? <span className="flex items-center gap-1.5 whitespace-nowrap text-slate-700"><Avatar person={owner} size={20} />{owner.full_name.split(" ")[0]}</span> : <Dash />}</td>
      <td className="max-w-56 px-2 py-2.5 text-slate-700">
        <div className="space-y-1">{items.map((i, n) => <div key={n} className="line-clamp-2">{i.description || (n === 0 && items.length === 1 ? <Dash /> : <span className="text-slate-300">–</span>)}</div>)}</div>
        {p && <Link to={`/projects/${p.id}`} onClick={(e) => e.stopPropagation()} className="mt-1 block truncate text-xs font-medium text-slate-500 hover:text-brand-600"><span className="font-mono">{p.code}</span> {p.name}</Link>}
      </td>
      <td className="whitespace-nowrap px-2 py-2.5 text-slate-700">{r.cost_center || <Dash />}</td>
      <td className="px-2 py-2.5 tabular-nums text-slate-700">{r.gl || <Dash />}</td>
      <td className="whitespace-nowrap px-2 py-2.5 text-right tabular-nums text-slate-700">{r.usd_amount != null ? `$ ${money(r.usd_amount)}` : <Dash />}</td>
      <td className="whitespace-nowrap px-2 py-2.5 text-right font-semibold tabular-nums text-ink">{r.pr_value != null ? money(r.pr_value) : <Dash />}</td>
      <td className="px-2 py-2.5 text-slate-700">{perItem("old_asset")}</td>
      <td className="px-2 py-2.5 text-slate-700">{perItem("new_asset")}</td>
      <td className="px-2 py-2.5 text-slate-700">{perItem("order_no")}</td>
      <td className="whitespace-nowrap px-2 py-2.5 text-slate-700">{r.pr_date ? fmtDate(r.pr_date, "d MMM yyyy") : <Dash />}</td>
      <td className="px-2 py-2.5 tabular-nums text-slate-700">{r.pr_no || <Dash />}</td>
      <td className="px-2 py-2.5"><Chip label={PR_STATUS_LABEL[r.pr_status]} style={PR_STATUS_STYLE[r.pr_status]} /></td>
      <td className="px-2 py-2.5 tabular-nums text-slate-700">{r.po_no || <Dash />}</td>
      <td className="px-2 py-2.5">{r.grn_status ? <Chip label={PR_STATUS_LABEL[r.grn_status]} style={PR_STATUS_STYLE[r.grn_status]} /> : <Dash />}</td>
      <td className="max-w-56 px-2 py-2.5 text-slate-600"><span className="line-clamp-2 whitespace-pre-wrap">{r.notes}</span></td>
    </tr>
  );
}

const numOrNull = (v: string) => { const n = Number(v.replace(/[,\s$]/g, "")); return v.trim() && Number.isFinite(n) ? n : null; };

function PrForm({ pr, fy, costCenters, gls, pos, onClose, onSaved }: {
  pr: PurchaseRequest | null; fy: number; costCenters: string[]; gls: string[]; pos: PurchaseOrder[]; onClose: () => void; onSaved: () => void;
}) {
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const editable = pr ? canEditPr(me, pr) : canContribute(me);
  const today = format(new Date(), "yyyy-MM-dd");
  // a new PR goes in this month when the year on screen is this year, else in the year's first month
  const defMonth = fyOf(new Date()) === fy ? format(new Date(), "yyyy-MM") : fyMonths(fy)[0].slice(0, 7);
  const [d, setD] = useState({
    month: pr ? pr.month.slice(0, 7) : defMonth,
    category: pr?.category ?? ("local" as PrCategory),
    responsible_id: pr?.responsible_id ?? me?.id ?? null,
    cost_center: pr?.cost_center ?? "",
    gl: pr?.gl ?? "",
    usd_amount: pr?.usd_amount != null ? String(pr.usd_amount) : "",
    pr_value: pr?.pr_value != null ? String(pr.pr_value) : "",
    pr_date: pr?.pr_date ?? (pr ? "" : today),
    pr_no: pr?.pr_no ?? "",
    pr_status: pr?.pr_status ?? ("pending" as PrStatus),
    grn_status: (pr?.grn_status ?? "") as PrStatus | "",
    project_id: pr?.project_id ?? "",
    notes: pr?.notes ?? "",
  });
  const [items, setItems] = useState<PrItem[]>(() => (pr?.items.length ? pr.items.map((i) => ({ ...emptyItem(), ...i })) : [emptyItem()]));
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD((x) => ({ ...x, [k]: v }));
  const setItem = (n: number, patch: Partial<PrItem>) => setItems((xs) => xs.map((x, i) => (i === n ? { ...x, ...patch } : x)));

  async function save() {
    if (!d.month) { toast.error("Pick the month."); return; }
    const usd = numOrNull(d.usd_amount), value = numOrNull(d.pr_value);
    if (d.usd_amount.trim() && usd == null) { toast.error("The $ amount isn't a number."); return; }
    if (d.pr_value.trim() && value == null) { toast.error("The PR value isn't a number."); return; }
    const clean = items.map((i) => ({ description: i.description.trim(), old_asset: i.old_asset.trim(), new_asset: i.new_asset.trim(), order_no: i.order_no.trim() }))
      .filter((i) => i.description || i.old_asset || i.new_asset || i.order_no);
    const row = {
      month: `${d.month}-01`, category: d.category, responsible_id: d.responsible_id || null,
      cost_center: d.cost_center.trim(), gl: d.gl.trim(), usd_amount: usd, pr_value: value,
      pr_date: d.pr_date || null, pr_no: d.pr_no.trim(), pr_status: d.pr_status,
      grn_status: d.grn_status, project_id: d.project_id || null, notes: d.notes.trim(), items: clean,
    };
    setBusy(true);
    const r = pr
      ? await supabase.from("purchase_requests").update(row).eq("id", pr.id).select("id, seq, fy")
      : await supabase.from("purchase_requests").insert(row).select("id, seq, fy");
    setBusy(false);
    if (r.error) { toast.error(errorText(r.error)); return; }
    if (!r.data?.length) { toast.error("You can't change this PR."); return; }
    const saved = r.data[0] as { seq: number; fy: number };
    toast.success(`PR ${saved.seq} saved${saved.fy !== fy ? ` in ${fyLabel(saved.fy)}` : ""}`);
    onSaved();
  }
  async function remove() {
    if (!pr || !(await confirm({ title: `Delete PR ${pr.seq}?`, text: "This removes it from Payment tracking for everyone.", confirm: "Delete", danger: true }))) return;
    const r = await supabase.from("purchase_requests").delete().eq("id", pr.id).select("id");
    if (r.error) { toast.error(errorText(r.error)); return; }
    if (!r.data?.length) { toast.error("You can't delete this PR."); return; }
    toast.success(`PR ${pr.seq} deleted`);
    onSaved();
  }

  return (
    <Modal open wide onClose={onClose} title={pr ? `PR ${pr.seq} · ${fyLabel(pr.fy)}` : "New purchase request"}
      footer={<>
        {pr && canDeletePr(me, pr) && <Button variant="ghost" className="mr-auto !text-red-600 hover:!bg-red-50" icon={<Trash2 className="size-4" />} onClick={remove}>Delete</Button>}
        <Button variant="secondary" onClick={onClose}>{editable ? "Cancel" : "Close"}</Button>
        {editable && <Button variant="primary" loading={busy} onClick={save}>{pr ? "Save" : "Add PR"}</Button>}
      </>}>
      <fieldset disabled={!editable} className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        <Field label="Month"><DateInput mode="month" aria-label="Month" value={d.month} onChange={(e) => set("month", e.target.value)} /></Field>
        <Field label="Category">
          <Select value={d.category} onChange={(e) => set("category", e.target.value as PrCategory)}>
            {PR_CATEGORIES.map((c) => <option key={c} value={c}>{PR_CATEGORY_LABEL[c]}</option>)}
          </Select>
        </Field>
        <Field label="Responsible person"><PersonSelect value={d.responsible_id} onChange={(v) => set("responsible_id", v)} placeholder="No one" label="Responsible person" /></Field>
        <Field label="Project (optional)"><ProjectSearchSelect value={d.project_id} onChange={(v) => set("project_id", v)} /></Field>
        <Field label="Cost center">
          <Input list="pr-cost-centers" value={d.cost_center} onChange={(e) => set("cost_center", e.target.value)} placeholder="2911170101 - Core" />
          <datalist id="pr-cost-centers">{costCenters.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="GL">
          <Input list="pr-gls" value={d.gl} onChange={(e) => set("gl", e.target.value)} placeholder="35015350" />
          <datalist id="pr-gls">{gls.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="$ Amount" hint="Imports"><Input inputMode="decimal" value={d.usd_amount} onChange={(e) => set("usd_amount", e.target.value)} placeholder="0.00" /></Field>
        <Field label="PR value"><Input inputMode="decimal" value={d.pr_value} onChange={(e) => set("pr_value", e.target.value)} placeholder="0" /></Field>
        <Field label="PR date"><DateInput value={d.pr_date} onChange={(e) => set("pr_date", e.target.value)} /></Field>
        <Field label="PR no"><Input value={d.pr_no} onChange={(e) => set("pr_no", e.target.value)} placeholder="6000000346" /></Field>
        <Field label="PR status">
          <Select value={d.pr_status} onChange={(e) => set("pr_status", e.target.value as PrStatus)}>
            {PR_STATUSES.map((s) => <option key={s} value={s}>{PR_STATUS_LABEL[s]}</option>)}
          </Select>
        </Field>
        <Field label="PO no" hint="Add POs in the POs tab">
          <div className="flex min-h-10 flex-wrap items-center gap-1.5 rounded-lg bg-slate-50 px-3 py-1.5 text-sm ring-1 ring-line-soft">
            {pos.length ? pos.map((po) => <Chip key={po.id} label={po.po_no} style={PO_STAGE_STYLE[po.release_stage]} />)
              : pr?.po_no ? <span className="tabular-nums text-slate-700">{pr.po_no}</span>
              : <span className="text-slate-400">No PO yet</span>}
          </div>
        </Field>
        <Field label="GRN status">
          <Select value={d.grn_status} onChange={(e) => set("grn_status", e.target.value as PrStatus | "")}>
            <option value="">Not yet</option>
            {PR_STATUSES.map((s) => <option key={s} value={s}>{PR_STATUS_LABEL[s]}</option>)}
          </Select>
        </Field>

        <div className="sm:col-span-2">
          <p className="mb-1.5 text-sm font-medium text-slate-700">Items and assets</p>
          <div className="space-y-2">
            {items.map((i, n) => (
              <div key={n} className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-2.5 ring-1 ring-line-soft sm:grid-cols-[1.6fr_1fr_1fr_1fr_auto]">
                <Input aria-label={`Item ${n + 1} description`} value={i.description} onChange={(e) => setItem(n, { description: e.target.value })} placeholder="Description / item" className="col-span-2 sm:col-span-1" />
                <Input aria-label={`Item ${n + 1} old asset code`} value={i.old_asset} onChange={(e) => setItem(n, { old_asset: e.target.value })} placeholder="Old asset code" />
                <Input aria-label={`Item ${n + 1} new asset code`} value={i.new_asset} onChange={(e) => setItem(n, { new_asset: e.target.value })} placeholder="New asset code" />
                <Input aria-label={`Item ${n + 1} order no`} value={i.order_no} onChange={(e) => setItem(n, { order_no: e.target.value })} placeholder="Order no" />
                {editable && items.length > 1
                  ? <button type="button" aria-label={`Remove item ${n + 1}`} onClick={() => setItems((xs) => xs.filter((_, k) => k !== n))} className="grid place-items-center rounded-lg px-2 text-slate-400 hover:bg-slate-100 hover:text-red-600"><X className="size-4" /></button>
                  : <span className="hidden sm:block sm:w-8" />}
              </div>
            ))}
          </div>
          {editable && <Button size="sm" variant="ghost" className="mt-1.5" icon={<Plus className="size-4" />} onClick={() => setItems((xs) => [...xs, emptyItem()])}>Add another asset</Button>}
        </div>

        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={d.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Anything to remember about this PR" /></Field>
      </fieldset>
    </Modal>
  );
}
