import { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { BarChart3, Download, FileText, Gauge, Hourglass, Layers, LineChart, PieChart, PiggyBank, Receipt, Scale, ShoppingCart, Wallet, X } from "lucide-react";
import { useAuth } from "../../lib/auth";
import { fmtDate } from "../../lib/format";
import type { PoStage, PoStatus, PrStatus, PurchaseOrder, PurchaseRequest } from "../../lib/types";
import {
  PO_STAGES, PO_STAGE_BAR, PO_STAGE_LABEL, PO_STAGE_STYLE, PO_STATUSES, PO_STATUS_LABEL, PO_STATUS_STYLE,
  PR_STATUSES, PR_STATUS_LABEL, PR_STATUS_STYLE, canEditBudgets, fyLabel, fyMonths, isExpense, money, norm, poPendingRelease,
} from "../../lib/payments";
import { Button, FilterBar, Select, Stat, cx } from "../ui";
import type { PaymentsViewProps } from "../../pages/Payments";
import { Chip, Dash, Donut, Panel, SERIES_BG, SERIES_TEXT, short } from "./bits";

const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const pct = (a: number, b: number) => (b > 0 ? (a / b) * 100 : null);
const fmtPct = (p: number | null) => (p == null ? "–" : `${p.toFixed(1)}%`);

interface Row { key: string; cc: string; gl: string; glName: string; budget: number; spent: number; prs: number }

export default function PaymentsDashboard({ fy, data, header, goTo }: PaymentsViewProps) {
  const { me } = useAuth();
  const [month, setMonth] = useState("");
  const [cc, setCc] = useState("");
  const [gl, setGl] = useState("");
  const [prStatus, setPrStatus] = useState<"" | PrStatus>("");
  const [poStatus, setPoStatus] = useState<"" | PoStatus>("");
  const [stage, setStage] = useState<"" | PoStage>("");
  const filtering = !!(month || cc || gl || prStatus || poStatus || stage);
  const clear = () => { setMonth(""); setCc(""); setGl(""); setPrStatus(""); setPoStatus(""); setStage(""); };

  // Cost centers and GLs are typed by hand: group them by a trimmed, case-free key, show the first spelling.
  const { ccLabel, ccOptions, glOptions } = useMemo(() => {
    const label = new Map<string, string>();
    const gls = new Map<string, string>();
    for (const r of [...data.budgets, ...data.prs, ...data.pos]) {
      const k = norm(r.cost_center);
      if (k && !label.has(k)) label.set(k, r.cost_center.trim());
      const g = norm(r.gl);
      if (g && (!cc || k === cc) && !gls.has(g)) gls.set(g, r.gl.trim());
    }
    const sort = (m: Map<string, string>) => [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
    return { ccLabel: label, ccOptions: sort(label), glOptions: sort(gls) };
  }, [data, cc]);
  const ccName = (k: string) => (k ? ccLabel.get(k) ?? k : "No cost center");

  const prById = useMemo(() => new Map(data.prs.map((p) => [p.id, p])), [data.prs]);
  const where = (r: { cost_center: string; gl: string }) => (!cc || norm(r.cost_center) === cc) && (!gl || norm(r.gl) === gl);

  const f = useMemo(() => {
    const poOk = (p: PurchaseOrder) => (!poStatus || p.status === poStatus) && (!stage || p.release_stage === stage);
    const budgets = data.budgets.filter(where);
    const yearBudget = budgets.reduce((s, b) => s + b.amount, 0);
    const budget = month ? yearBudget / 12 : yearBudget;
    // PRs: when a PO filter is on, only PRs with a PO that matches it
    const prsWithPo = new Set(data.pos.filter(poOk).map((p) => p.pr_id).filter(Boolean) as string[]);
    const prsAllMonths = data.prs.filter((r) => where(r) && (!prStatus || r.pr_status === prStatus) && (!(poStatus || stage) || prsWithPo.has(r.id)));
    const prs = month ? prsAllMonths.filter((r) => r.month === month) : prsAllMonths;
    const spentPrs = prs.filter(isExpense);
    const expenses = spentPrs.reduce((s, r) => s + (r.pr_value ?? 0), 0);
    const pos = data.pos.filter((p) => where(p) && poOk(p) && (!month || monthStart(p.po_date) === month)
      && (!prStatus || (p.pr_id && prById.get(p.pr_id)?.pr_status === prStatus)));

    // per cost center + GL
    const rows = new Map<string, Row>();
    const row = (c: string, g: string) => {
      const key = `${norm(c)}|${norm(g)}`;
      let r = rows.get(key);
      if (!r) rows.set(key, (r = { key, cc: norm(c), gl: g.trim(), glName: "", budget: 0, spent: 0, prs: 0 }));
      return r;
    };
    for (const b of budgets) { const r = row(b.cost_center, b.gl); r.budget += month ? b.amount / 12 : b.amount; r.glName ||= b.gl_name; }
    for (const p of spentPrs) { const r = row(p.cost_center, p.gl); r.spent += p.pr_value ?? 0; r.prs += 1; }
    const table = [...rows.values()].sort((a, b) => ccName(a.cc).localeCompare(ccName(b.cc)) || a.gl.localeCompare(b.gl));

    // per cost center
    const byCc = new Map<string, { cc: string; budget: number; spent: number }>();
    for (const r of table) {
      const c = byCc.get(r.cc) ?? { cc: r.cc, budget: 0, spent: 0 };
      c.budget += r.budget; c.spent += r.spent; byCc.set(r.cc, c);
    }
    const centers = [...byCc.values()].sort((a, b) => b.budget - a.budget || b.spent - a.spent);

    // month by month (all months, so the trend stays whole when a month is picked)
    const now = format(new Date(), "yyyy-MM-01");
    const months = fyMonths(fy).map((m) => ({
      m, budget: yearBudget / 12, future: m > now,
      spent: prsAllMonths.filter((r) => r.month === m && isExpense(r)).reduce((s, r) => s + (r.pr_value ?? 0), 0),
    }));

    return { budget, expenses, prs, pos, table, centers, months };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, month, cc, gl, prStatus, poStatus, stage, fy, prById]);

  const balance = f.budget - f.expenses;
  const used = pct(f.expenses, f.budget);
  const pendingRelease = f.pos.filter(poPendingRelease).length;

  async function exportExcel() {
    const { default: writeExcelFile } = await import("write-excel-file/browser");
    const h = (v: string) => ({ value: v, fontWeight: "bold" as const });
    const s = (v: string | null | undefined) => (v ? { value: v, type: String } : null);
    const n = (v: number | null | undefined) => (v == null ? null : { value: Math.round(v * 100) / 100, type: Number, format: "#,##0.00" });
    const d = (v: string | null) => (v ? { value: parseISO(v), type: Date, format: "d mmm yyyy" } : null);
    const sheets = [
      {
        sheet: "Budget vs expenses",
        columns: [30, 14, 30, 16, 16, 16, 10].map((width) => ({ width })),
        data: [
          ["Cost center", "GL", "GL description", "Budget", "Expenses", "Balance", "Used %"].map(h),
          ...f.table.map((r) => [s(ccName(r.cc)), s(r.gl), s(r.glName), n(r.budget), n(r.spent), n(r.budget - r.spent), n(pct(r.spent, r.budget))]),
          [h("Total"), null, null, n(f.budget), n(f.expenses), n(balance), n(used)],
        ],
      },
      {
        sheet: "PRs",
        columns: [6, 14, 12, 28, 12, 40, 14, 11, 20].map((width) => ({ width })),
        data: [
          ["No", "PR no", "PR date", "Cost center", "GL", "Description / item", "PR value", "PR status", "PO no"].map(h),
          ...f.prs.map((r) => [{ value: r.seq, type: Number }, s(r.pr_no), d(r.pr_date), s(r.cost_center), s(r.gl),
            s(r.items.map((i) => i.description).filter(Boolean).join("\n")), n(r.pr_value), s(PR_STATUS_LABEL[r.pr_status]), s(r.po_no)]),
        ],
      },
      {
        sheet: "POs",
        columns: [14, 12, 28, 14, 28, 12, 14, 9, 18].map((width) => ({ width })),
        data: [
          ["PO no", "PO date", "Supplier", "PR", "Cost center", "GL", "Amount", "Status", "Release stage"].map(h),
          ...f.pos.map((p) => {
            const pr = p.pr_id ? prById.get(p.pr_id) : undefined;
            return [s(p.po_no), d(p.po_date), s(p.supplier), s(pr ? pr.pr_no || `PR ${pr.seq}` : ""), s(p.cost_center), s(p.gl), n(p.amount),
              s(PO_STATUS_LABEL[p.status]), s(PO_STAGE_LABEL[p.release_stage])];
          }),
        ],
      },
    ];
    await writeExcelFile(sheets as never).toFile(`Budget dashboard ${fyLabel(fy).replace("/", "-")}${filtering ? " (filtered)" : ""}.xlsx`);
  }

  const monthLabel = month ? format(parseISO(month), "MMMM yyyy") : "";
  const recentPrs = [...f.prs].sort((a, b) => (b.pr_date ?? b.month).localeCompare(a.pr_date ?? a.month) || b.seq - a.seq).slice(0, 8);
  const recentPos = [...f.pos].sort((a, b) => b.po_date.localeCompare(a.po_date)).slice(0, 8);

  return (
    <>
      {header(<Button icon={<Download className="size-4" />} onClick={exportExcel}
        title={filtering ? "Budget table, PRs and POs that match the filters" : "Budget table, PRs and POs for this year"}>Excel</Button>)}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <FilterBar inline active={[month, cc, gl, prStatus, poStatus, stage].filter(Boolean).length}>
          <Select aria-label="Month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-auto">
            <option value="">All months</option>
            {fyMonths(fy).map((m) => <option key={m} value={m}>{format(parseISO(m), "MMMM yyyy")}</option>)}
          </Select>
          <Select aria-label="Cost center" value={cc} onChange={(e) => { setCc(e.target.value); setGl(""); }} className="w-auto max-w-60">
            <option value="">All cost centers</option>
            {ccOptions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
          <Select aria-label="GL" value={gl} onChange={(e) => setGl(e.target.value)} className="w-auto max-w-48">
            <option value="">All GLs</option>
            {glOptions.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </Select>
          <Select aria-label="PR status" value={prStatus} onChange={(e) => setPrStatus(e.target.value as "" | PrStatus)} className="w-auto">
            <option value="">Any PR status</option>
            {PR_STATUSES.map((s) => <option key={s} value={s}>PR {PR_STATUS_LABEL[s]}</option>)}
          </Select>
          <Select aria-label="PO status" value={poStatus} onChange={(e) => setPoStatus(e.target.value as "" | PoStatus)} className="w-auto">
            <option value="">Any PO status</option>
            {PO_STATUSES.map((s) => <option key={s} value={s}>PO {PO_STATUS_LABEL[s]}</option>)}
          </Select>
          <Select aria-label="PO release stage" value={stage} onChange={(e) => setStage(e.target.value as "" | PoStage)} className="w-auto">
            <option value="">Any release stage</option>
            {PO_STAGES.map((s) => <option key={s} value={s}>{PO_STAGE_LABEL[s]}</option>)}
          </Select>
          {filtering && <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={clear}>Clear</Button>}
        </FilterBar>
      </div>

      {data.budgets.length === 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-xl bg-brand-50/60 px-4 py-3 text-sm text-slate-700 ring-1 ring-brand-200">
          <PiggyBank className="size-5 shrink-0 text-brand-600" />
          <span className="min-w-0 flex-1">No budgets for {fyLabel(fy)} yet, so balance and use show as blank.
            {canEditBudgets(me) ? " Add them by hand or import an Excel sheet." : " An Admin, Manager or Network Planner adds them."}</span>
          <Button size="sm" onClick={() => goTo("budgets")}>Open Budgets</Button>
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4 xl:grid-cols-7">
        <Stat icon={<PiggyBank />} label={month ? "Budget (month)" : "Total budget"} value={short(f.budget)} note={money(f.budget)} />
        <Stat icon={<Wallet />} label="Expenses" value={short(f.expenses)} note={money(f.expenses)} />
        <Stat icon={<Scale />} label="Balance" value={short(balance)} note={money(balance)} tone={balance < 0 ? "danger" : undefined} />
        <Stat icon={<Gauge />} label="Budget used" value={fmtPct(used)} tone={used != null && used > 100 ? "danger" : undefined}
          note={used == null ? "No budget" : used > 100 ? "Over budget" : undefined} />
        <Stat icon={<Receipt />} label="PRs" value={f.prs.length} onClick={() => goTo("prs")} />
        <Stat icon={<ShoppingCart />} label="POs" value={f.pos.length} onClick={() => goTo("pos")} />
        <Stat icon={<Hourglass />} label="To release" value={pendingRelease}
          onClick={() => setStage(stage === "pending_approval" ? "" : "pending_approval")} active={stage === "pending_approval"} />
      </div>

      <div className="mb-4 grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        <Panel title="Budget vs expenses by cost center" icon={<BarChart3 />}>
          <CenterBars rows={f.centers} name={ccName} />
        </Panel>
        <Panel title="Expenses by cost center" icon={<PieChart />}>
          <ExpenseSplit rows={f.centers} total={f.expenses} name={ccName} />
        </Panel>
        <Panel title="Monthly budget vs expenses" icon={<LineChart />} className="lg:col-span-2 xl:col-span-1">
          <Trend months={f.months} picked={month} />
        </Panel>
      </div>

      <Panel title={`Budget by cost center and GL${monthLabel ? ` · ${monthLabel}` : ""}`} icon={<Layers />} className="mb-4" bodyClass="p-0">
        <BudgetTable rows={f.table} name={ccName} budget={f.budget} spent={f.expenses} />
      </Panel>

      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-[1.1fr_1.25fr_0.75fr]">
        <Panel title="PR tracking" icon={<FileText />} bodyClass="p-0"
          action={<Button size="sm" variant="ghost" onClick={() => goTo("prs")}>See all</Button>}>
          {recentPrs.length === 0 ? <p className="p-4 text-sm text-slate-500">No PRs here.</p> : (
            <div className="overflow-x-auto scroll-thin">
              <table className="w-full min-w-[560px] text-sm">
                <thead className="bg-slate-50 text-left text-xs whitespace-nowrap text-slate-500">
                  <tr><th className="px-3 py-2 font-medium">PR no</th><th className="px-2 py-2 font-medium">Date</th><th className="px-2 py-2 font-medium">Cost center</th>
                    <th className="px-2 py-2 font-medium">Item</th><th className="px-2 py-2 text-right font-medium">Value</th><th className="px-3 py-2 font-medium">Status</th></tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {recentPrs.map((r) => <PrLine key={r.id} r={r} />)}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
        <Panel title="PO tracking" icon={<ShoppingCart />} bodyClass="p-0"
          action={<Button size="sm" variant="ghost" onClick={() => goTo("pos")}>See all</Button>}>
          {recentPos.length === 0 ? <p className="p-4 text-sm text-slate-500">No POs here.</p> : (
            <div className="overflow-x-auto scroll-thin">
              <table className="w-full min-w-[620px] text-sm">
                <thead className="bg-slate-50 text-left text-xs whitespace-nowrap text-slate-500">
                  <tr><th className="px-3 py-2 font-medium">PO no</th><th className="px-2 py-2 font-medium">Date</th><th className="px-2 py-2 font-medium">Supplier</th>
                    <th className="px-2 py-2 font-medium">PR</th><th className="px-2 py-2 text-right font-medium">Amount</th><th className="px-2 py-2 font-medium">Status</th><th className="px-3 py-2 font-medium">Release</th></tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {recentPos.map((p) => {
                    const pr = p.pr_id ? prById.get(p.pr_id) : undefined;
                    return (
                      <tr key={p.id}>
                        <td className="px-3 py-2 font-medium tabular-nums whitespace-nowrap text-ink">{p.po_no}</td>
                        <td className="px-2 py-2 whitespace-nowrap text-slate-600">{fmtDate(p.po_date, "d MMM")}</td>
                        <td className="max-w-40 truncate px-2 py-2 text-slate-700">{p.supplier || <Dash />}</td>
                        <td className="px-2 py-2 tabular-nums whitespace-nowrap text-slate-600">{pr ? pr.pr_no || `PR ${pr.seq}` : <Dash />}</td>
                        <td className="px-2 py-2 text-right tabular-nums whitespace-nowrap text-ink">{p.amount != null ? money(p.amount) : <Dash />}</td>
                        <td className="px-2 py-2"><Chip label={PO_STATUS_LABEL[p.status]} style={PO_STATUS_STYLE[p.status]} /></td>
                        <td className="px-3 py-2"><Chip label={PO_STAGE_LABEL[p.release_stage]} style={PO_STAGE_STYLE[p.release_stage]} /></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Panel>
        <Panel title="PO release stages" icon={<Hourglass />} bodyClass="p-0" className="lg:col-span-2 2xl:col-span-1">
          <StageSummary pos={f.pos} picked={stage} onPick={(s) => setStage(stage === s ? "" : s)} />
        </Panel>
      </div>
    </>
  );
}

function PrLine({ r }: { r: PurchaseRequest }) {
  const item = r.items.map((i) => i.description).filter(Boolean).join(", ");
  return (
    <tr className={cx(r.pr_status === "cancelled" && "opacity-60")}>
      <td className="px-3 py-2 font-medium tabular-nums whitespace-nowrap text-ink">{r.pr_no || `PR ${r.seq}`}</td>
      <td className="px-2 py-2 whitespace-nowrap text-slate-600">{r.pr_date ? fmtDate(r.pr_date, "d MMM") : format(parseISO(r.month), "MMM")}</td>
      <td className="max-w-36 truncate px-2 py-2 text-slate-700">{r.cost_center || <Dash />}</td>
      <td className="max-w-48 truncate px-2 py-2 text-slate-700">{item || <Dash />}</td>
      <td className="px-2 py-2 text-right tabular-nums whitespace-nowrap text-ink">{r.pr_value != null ? money(r.pr_value) : <Dash />}</td>
      <td className="px-3 py-2"><Chip label={PR_STATUS_LABEL[r.pr_status]} style={PR_STATUS_STYLE[r.pr_status]} /></td>
    </tr>
  );
}

const Legend = ({ items }: { items: { cls: string; label: string }[] }) => (
  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
    {items.map((i) => <span key={i.label} className="flex items-center gap-1.5"><span className={cx("size-2.5 rounded-sm", i.cls)} />{i.label}</span>)}
  </div>
);
const Empty = ({ text }: { text: string }) => <p className="grid h-40 place-items-center text-center text-sm text-slate-500">{text}</p>;

/** Two bars per cost center (budget, expenses), drawn sideways so long names fit on phones. */
function CenterBars({ rows, name }: { rows: { cc: string; budget: number; spent: number }[]; name: (k: string) => string }) {
  if (!rows.length) return <Empty text="Nothing to show yet." />;
  const max = Math.max(1, ...rows.flatMap((r) => [r.budget, r.spent]));
  return (
    <>
      <div className="max-h-72 space-y-3 overflow-y-auto scroll-thin pr-1">
        {rows.map((r) => {
          const over = r.budget > 0 && r.spent > r.budget;
          return (
            <div key={r.cc} title={`${name(r.cc)}\nBudget ${money(r.budget)}\nExpenses ${money(r.spent)}`}>
              <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
                <span className="truncate font-medium text-slate-700">{name(r.cc)}</span>
                <span className={cx("shrink-0 tabular-nums", over ? "font-semibold text-red-600" : "text-slate-500")}>{short(r.spent)} / {short(r.budget)}</span>
              </div>
              <div className="space-y-0.5">
                <div className="h-2 rounded-r-sm bg-navy-500" style={{ width: `${(r.budget / max) * 100}%` }} />
                <div className={cx("h-2 rounded-r-sm", over ? "bg-red-500" : "bg-brand-500")} style={{ width: `${Math.max((r.spent / max) * 100, r.spent ? 1 : 0)}%` }} />
              </div>
            </div>
          );
        })}
      </div>
      <Legend items={[{ cls: "bg-navy-500", label: "Budget" }, { cls: "bg-brand-500", label: "Expenses" }, { cls: "bg-red-500", label: "Over budget" }]} />
    </>
  );
}

function ExpenseSplit({ rows, total, name }: { rows: { cc: string; spent: number }[]; total: number; name: (k: string) => string }) {
  const parts = rows.filter((r) => r.spent > 0).sort((a, b) => b.spent - a.spent);
  if (!parts.length) return <Empty text="No expenses yet." />;
  const top = parts.slice(0, 7).map((r, i) => ({ label: name(r.cc), value: r.spent, i }));
  const rest = parts.slice(7).reduce((s, r) => s + r.spent, 0);
  if (rest > 0) top.push({ label: "Other", value: rest, i: 7 });
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col 2xl:flex-row">
      <div className="w-44 shrink-0">
        <Donut parts={top.map((p) => ({ label: p.label, value: p.value, cls: SERIES_TEXT[p.i] }))}
          center={<div><div className="text-lg leading-6 font-semibold tabular-nums text-ink">{short(total)}</div><div className="text-[11px] text-slate-500">expenses</div></div>} />
      </div>
      <ul className="w-full min-w-0 space-y-1.5 text-xs">
        {top.map((p) => (
          <li key={p.label} className="flex items-center gap-2">
            <span className={cx("size-2.5 shrink-0 rounded-sm", SERIES_BG[p.i])} />
            <span className="min-w-0 flex-1 truncate text-slate-700">{p.label}</span>
            <span className="shrink-0 tabular-nums text-slate-500">{money(p.value)}</span>
            <span className="w-11 shrink-0 text-right font-medium tabular-nums text-ink">{((p.value / total) * 100).toFixed(1)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Lines for monthly budget (yearly / 12) and monthly expenses across the financial year. */
function Trend({ months, picked }: { months: { m: string; budget: number; spent: number; future: boolean }[]; picked: string }) {
  const max = Math.max(1, ...months.flatMap((x) => [x.budget, x.spent])) * 1.1;
  const y = (v: number) => 100 - (v / max) * 100;
  const x = (i: number) => ((i + 0.5) / months.length) * 100;
  // expenses stop at this month; months still ahead have none yet
  const line = (k: "budget" | "spent") => months.map((p, i) => (k === "spent" && p.future && !p.spent ? null : `${x(i)},${y(p[k])}`)).filter(Boolean).join(" ");
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => max * t);
  if (!months.some((p) => p.budget || p.spent)) return <Empty text="No budget or expenses this year yet." />;
  return (
    <>
      <div className="flex gap-2">
        <div className="relative w-9 shrink-0 text-right text-[10px] text-slate-400 tabular-nums">
          {ticks.map((t) => <span key={t} className="absolute right-0 -translate-y-1/2" style={{ top: `${y(t) * 0.01 * 160}px` }}>{short(t)}</span>)}
        </div>
        <div className="relative h-40 min-w-0 flex-1">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full overflow-visible" aria-hidden>
            {ticks.map((t) => <line key={t} x1="0" x2="100" y1={y(t)} y2={y(t)} className="stroke-line" strokeWidth="1" vectorEffect="non-scaling-stroke" />)}
            <polyline points={line("budget")} fill="none" stroke="currentColor" strokeWidth="2" strokeDasharray="5 4" className="text-navy-500" vectorEffect="non-scaling-stroke" />
            <polyline points={line("spent")} fill="none" stroke="currentColor" strokeWidth="2.5" className="text-brand-500" vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
          </svg>
          {months.map((p, i) => (
            <div key={p.m} className={cx("group absolute inset-y-0", p.m === picked && "bg-brand-50/70")} style={{ left: `${(i / months.length) * 100}%`, width: `${100 / months.length}%` }}
              title={`${format(parseISO(p.m), "MMMM yyyy")}\nBudget ${money(p.budget)}\nExpenses ${money(p.spent)}`}>
              {!(p.future && !p.spent) && <span className="absolute left-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand-500 ring-2 ring-white group-hover:size-2.5" style={{ top: `${y(p.spent)}%` }} />}
            </div>
          ))}
        </div>
      </div>
      <div className="ml-11 grid grid-cols-12 text-center text-[10px] text-slate-500">
        {months.map((p) => <span key={p.m} className={cx(p.m === picked && "font-semibold text-ink")}>{format(parseISO(p.m), "MMMMM")}<span className="max-sm:hidden">{format(parseISO(p.m), "MMMM").slice(1, 3)}</span></span>)}
      </div>
      <Legend items={[{ cls: "bg-navy-500", label: "Monthly budget (year ÷ 12)" }, { cls: "bg-brand-500", label: "Monthly expenses" }]} />
    </>
  );
}

function BudgetTable({ rows, name, budget, spent }: { rows: Row[]; name: (k: string) => string; budget: number; spent: number }) {
  if (!rows.length) return <p className="p-4 text-sm text-slate-500">No budgets or expenses here yet.</p>;
  const groups: { cc: string; rows: Row[] }[] = [];
  for (const r of rows) {
    const g = groups[groups.length - 1];
    if (g && g.cc === r.cc) g.rows.push(r); else groups.push({ cc: r.cc, rows: [r] });
  }
  const Bal = ({ b, s }: { b: number; s: number }) => {
    const p = pct(s, b);
    return <>
      <td className={cx("px-2 py-1.5 text-right tabular-nums whitespace-nowrap", b - s < 0 ? "font-semibold text-red-600" : "text-ink")}>{money(b - s)}</td>
      <td className="px-3 py-1.5">
        <div className="flex items-center justify-end gap-2">
          <span className={cx("w-14 text-right tabular-nums", p != null && p > 100 ? "font-semibold text-red-600" : "text-slate-600")}>{fmtPct(p)}</span>
          <span className="hidden h-1.5 w-16 overflow-hidden rounded-full bg-slate-100 sm:block">
            <span className={cx("block h-full rounded-full", p != null && p > 100 ? "bg-red-500" : "bg-brand-500")} style={{ width: `${Math.min(p ?? (s ? 100 : 0), 100)}%` }} />
          </span>
        </div>
      </td>
    </>;
  };
  return (
    <div className="overflow-x-auto scroll-thin">
      <table className="w-full min-w-[820px] text-sm">
        <thead className="bg-slate-50 text-left text-xs whitespace-nowrap text-slate-500">
          <tr>
            <th className="px-3 py-2 font-medium">Cost center</th><th className="px-2 py-2 font-medium">GL</th><th className="px-2 py-2 font-medium">GL description</th>
            <th className="px-2 py-2 text-right font-medium">Budget</th><th className="px-2 py-2 text-right font-medium">Expenses</th>
            <th className="px-2 py-2 text-right font-medium">Balance</th><th className="px-3 py-2 text-right font-medium">Used</th>
          </tr>
        </thead>
        {groups.map((g) => {
          const b = g.rows.reduce((s, r) => s + r.budget, 0), s = g.rows.reduce((t, r) => t + r.spent, 0);
          return (
            <tbody key={g.cc} className="border-t border-line">
              {g.rows.map((r, i) => (
                <tr key={r.key} className={cx(r.spent > r.budget && "bg-red-50/70")}>
                  {i === 0 && <td rowSpan={g.rows.length + (g.rows.length > 1 ? 1 : 0)} className="max-w-56 px-3 py-1.5 align-top font-semibold text-ink">{name(g.cc)}</td>}
                  <td className="px-2 py-1.5 tabular-nums text-slate-700">{r.gl || <Dash />}</td>
                  <td className="max-w-64 truncate px-2 py-1.5 text-slate-600">{r.glName || (r.budget ? "" : <span className="text-xs text-red-600">No budget set</span>)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap text-slate-700">{money(r.budget)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap text-slate-700">{money(r.spent)}</td>
                  <Bal b={r.budget} s={r.spent} />
                </tr>
              ))}
              {g.rows.length > 1 && (
                <tr className="bg-slate-50/70 text-xs font-semibold text-slate-600">
                  <td className="px-2 py-1.5" colSpan={2}>Cost center total</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{money(b)}</td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{money(s)}</td>
                  <Bal b={b} s={s} />
                </tr>
              )}
            </tbody>
          );
        })}
        <tfoot className="border-t-2 border-line bg-slate-50 font-semibold text-ink">
          <tr>
            <td className="px-3 py-2" colSpan={3}>Total</td>
            <td className="px-2 py-2 text-right tabular-nums">{money(budget)}</td>
            <td className="px-2 py-2 text-right tabular-nums">{money(spent)}</td>
            <Bal b={budget} s={spent} />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function StageSummary({ pos, picked, onPick }: { pos: PurchaseOrder[]; picked: string; onPick: (s: PoStage) => void }) {
  const total = pos.length;
  return (
    <table className="w-full text-sm">
      <thead className="bg-slate-50 text-left text-xs text-slate-500">
        <tr><th className="px-3 py-2 font-medium">Stage</th><th className="px-2 py-2 text-right font-medium">POs</th><th className="px-2 py-2 text-right font-medium">%</th><th className="w-[30%] px-3 py-2" /></tr>
      </thead>
      <tbody className="divide-y divide-line-soft">
        {PO_STAGES.map((s) => {
          const n = pos.filter((p) => p.release_stage === s).length;
          const p = total ? (n / total) * 100 : 0;
          return (
            <tr key={s} onClick={() => onPick(s)} className={cx("cursor-pointer hover:bg-slate-50", picked === s && "bg-brand-50/60")}>
              <td className="px-3 py-2 text-slate-700">{PO_STAGE_LABEL[s]}</td>
              <td className="px-2 py-2 text-right font-medium tabular-nums text-ink">{n}</td>
              <td className="px-2 py-2 text-right tabular-nums text-slate-500">{p.toFixed(1)}%</td>
              <td className="px-3 py-2"><div className="h-2 overflow-hidden rounded-full bg-slate-100"><div className={cx("h-full rounded-full", PO_STAGE_BAR[s])} style={{ width: `${p}%` }} /></div></td>
            </tr>
          );
        })}
      </tbody>
      <tfoot className="border-t border-line bg-slate-50 font-semibold text-ink">
        <tr><td className="px-3 py-2">Total POs</td><td className="px-2 py-2 text-right tabular-nums">{total}</td><td className="px-2 py-2 text-right tabular-nums">{total ? "100%" : "–"}</td><td /></tr>
      </tfoot>
    </table>
  );
}
