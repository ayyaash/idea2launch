import { useMemo, useRef, useState } from "react";
import { Copy, Download, FileSpreadsheet, PiggyBank, Plus, Trash2, Upload, Wallet, Scale } from "lucide-react";
import { useAuth } from "../../lib/auth";
import { supabase, errorText } from "../../lib/supabase";
import type { Budget } from "../../lib/types";
import { canEditBudgets, fyLabel, isExpense, money, norm } from "../../lib/payments";
import { Button, Card, EmptyState, Field, Input, Modal, MoreMenu, Stat, Textarea, cx, useConfirm } from "../ui";
import { useToast } from "../Toast";
import type { PaymentsViewProps } from "../../pages/Payments";
import { Dash } from "./bits";

type Cell = string | number | boolean | Date | null;
const numOf = (v: Cell) => {
  if (typeof v === "number") return v;
  const n = Number(String(v ?? "").replace(/[,\s$]/g, ""));
  return String(v ?? "").trim() && Number.isFinite(n) ? n : null;
};
const text = (v: Cell) => (v == null ? "" : v instanceof Date ? "" : String(v).trim());

/** Budget lines from an Excel sheet with columns like Cost center, GL, GL description, Budget. */
export function budgetsFromSheet(rows: Cell[][]) {
  const at = rows.findIndex((r) => r.some((c) => /cost\s*cent/i.test(text(c))));
  if (at < 0) throw new Error('No "Cost center" column found. Use the template: Cost center, GL, GL description, Budget amount.');
  const head = rows[at].map((c) => text(c).toLowerCase());
  const col = (re: RegExp, not?: RegExp) => head.findIndex((h) => re.test(h) && !(not && not.test(h)));
  const cc = col(/cost\s*cent/);
  const gl = col(/\bgl\b|g\/l|account/, /desc|name/);
  const name = col(/desc|name/);
  const amount = col(/budget|amount|value/);
  if (amount < 0) throw new Error('No "Budget amount" column found.');
  const out = new Map<string, { cost_center: string; gl: string; gl_name: string; amount: number }>();
  let skipped = 0;
  for (const r of rows.slice(at + 1)) {
    const c = text(r[cc]), a = numOf(r[amount]);
    if (!c || /^total/i.test(c)) { if (r.some((x) => text(x))) skipped++; continue; }
    if (a == null || a < 0) { skipped++; continue; }
    const g = gl >= 0 ? text(r[gl]) : "";
    const key = `${norm(c)}|${norm(g)}`;
    const prev = out.get(key);
    // the same cost center + GL twice: add them up
    out.set(key, { cost_center: c.slice(0, 80), gl: g.slice(0, 40), gl_name: (name >= 0 ? text(r[name]) : prev?.gl_name ?? "").slice(0, 120) || prev?.gl_name || "", amount: (prev?.amount ?? 0) + a });
  }
  return { lines: [...out.values()], skipped };
}

export default function Budgets({ fy, data, reload, header }: PaymentsViewProps) {
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const editable = canEditBudgets(me);
  const [editing, setEditing] = useState<Budget | "new" | null>(null);
  const file = useRef<HTMLInputElement>(null);

  // spent per cost center + GL (same rule as the dashboard)
  const spent = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of data.prs) if (isExpense(p)) { const k = `${norm(p.cost_center)}|${norm(p.gl)}`; m.set(k, (m.get(k) ?? 0) + (p.pr_value ?? 0)); }
    return m;
  }, [data.prs]);
  const groups = useMemo(() => {
    const g = new Map<string, Budget[]>();
    for (const b of data.budgets) { const k = norm(b.cost_center); g.set(k, [...(g.get(k) ?? []), b]); }
    return [...g.values()].map((rows) => rows.sort((a, b) => a.gl.localeCompare(b.gl))).sort((a, b) => a[0].cost_center.localeCompare(b[0].cost_center));
  }, [data.budgets]);
  const total = data.budgets.reduce((s, b) => s + b.amount, 0);
  const totalSpent = data.budgets.reduce((s, b) => s + (spent.get(`${norm(b.cost_center)}|${norm(b.gl)}`) ?? 0), 0);

  /** Saves lines, replacing a line with the same cost center + GL. */
  async function upsert(lines: { cost_center: string; gl: string; gl_name: string; amount: number }[]) {
    const byKey = new Map(data.budgets.map((b) => [`${norm(b.cost_center)}|${norm(b.gl)}`, b]));
    const rows = lines.map((l) => {
      const old = byKey.get(`${norm(l.cost_center)}|${norm(l.gl)}`);
      // keep the spelling already saved so the unique key matches
      return { fy, cost_center: old?.cost_center ?? l.cost_center, gl: old?.gl ?? l.gl, gl_name: l.gl_name || old?.gl_name || "", amount: l.amount };
    });
    const r = await supabase.from("budgets").upsert(rows, { onConflict: "fy,cost_center,gl" }).select("id");
    if (r.error) { toast.error(errorText(r.error)); return false; }
    return true;
  }

  async function importFile(f: File) {
    try {
      if (!/\.xlsx$|\.xlsm$/i.test(f.name)) throw new Error("Choose an Excel (.xlsx) file.");
      const { default: readXlsxFile } = await import("read-excel-file");
      const { lines, skipped } = budgetsFromSheet((await readXlsxFile(f)) as Cell[][]);
      if (!lines.length) throw new Error("No budget lines found in that sheet.");
      const sum = lines.reduce((s, l) => s + l.amount, 0);
      if (!(await confirm({
        title: `Import ${lines.length} budget line${lines.length === 1 ? "" : "s"} into ${fyLabel(fy)}?`,
        text: `Total ${money(sum)}. A line with the same cost center and GL as one already here replaces it.${skipped ? ` ${skipped} row${skipped === 1 ? " has" : "s have"} no cost center or amount and will be skipped.` : ""}`,
        confirm: "Import",
      }))) return;
      if (await upsert(lines)) { toast.success(`${lines.length} budget line${lines.length === 1 ? "" : "s"} imported`); reload(); }
    } catch (e) { toast.error(e instanceof Error ? e.message : String(e)); }
  }

  async function copyLastYear() {
    const { data: prev, error } = await supabase.from("budgets").select("cost_center, gl, gl_name, amount").eq("fy", fy - 1);
    if (error) { toast.error(errorText(error)); return; }
    if (!prev?.length) { toast.error(`No budgets in ${fyLabel(fy - 1)} to copy.`); return; }
    if (!(await confirm({ title: `Copy ${prev.length} budget lines from ${fyLabel(fy - 1)}?`, text: "Same cost centers, GLs and amounts. Lines already here with the same cost center and GL are replaced.", confirm: "Copy" }))) return;
    if (await upsert(prev.map((p) => ({ ...p, amount: Number(p.amount) })))) { toast.success("Budgets copied"); reload(); }
  }

  async function template() {
    const { default: writeExcelFile } = await import("write-excel-file/browser");
    const h = (v: string) => ({ value: v, fontWeight: "bold" as const });
    const rows = data.budgets.length
      ? data.budgets.map((b) => [{ value: b.cost_center, type: String }, b.gl ? { value: b.gl, type: String } : null, b.gl_name ? { value: b.gl_name, type: String } : null, { value: b.amount, type: Number, format: "#,##0.00" }])
      : [[{ value: "2911170101 - Core", type: String }, { value: "35015350", type: String }, { value: "R&D consumables", type: String }, { value: 1200000, type: Number, format: "#,##0.00" }]];
    await writeExcelFile([{ sheet: "Budgets", columns: [32, 14, 34, 18].map((width) => ({ width })), data: [["Cost center", "GL", "GL description", "Budget amount"].map(h), ...rows] }] as never)
      .toFile(`Budgets ${fyLabel(fy).replace("/", "-")}.xlsx`);
  }

  return (
    <>
      {header(<>
        <Button icon={<Download className="size-4" />} onClick={template} title={data.budgets.length ? "This year's budgets as Excel (same layout as the import)" : "An Excel sheet to fill in and import"}>
          {data.budgets.length ? "Excel" : "Template"}
        </Button>
        {editable && <>
          <MoreMenu label="Import or copy budgets" items={[
            { label: "Import from Excel", icon: <Upload />, onClick: () => file.current?.click() },
            { label: `Copy from ${fyLabel(fy - 1)}`, icon: <Copy />, onClick: copyLastYear },
          ]} />
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add budget</Button>
        </>}
        <input ref={file} type="file" accept=".xlsx,.xlsm" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ""; }} />
      </>)}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat icon={<PiggyBank />} label="Total budget" value={money(total)} />
        <Stat icon={<Wallet />} label="Spent against it" value={money(totalSpent)} />
        <Stat icon={<Scale />} label="Balance" value={money(total - totalSpent)} tone={total - totalSpent < 0 ? "danger" : undefined} />
        <Stat icon={<FileSpreadsheet />} label="Budget lines" value={data.budgets.length} note={`${groups.length} cost center${groups.length === 1 ? "" : "s"}`} />
      </div>

      <Card className="overflow-hidden">
        {groups.length === 0 ? (
          <div className="p-4">
            <EmptyState icon={<PiggyBank className="size-8" />} title={`No budgets for ${fyLabel(fy)}`}
              text={editable ? "Add one amount per cost center and GL for the year, import them from Excel (download the template first), or copy last year's." : "An Admin, Manager or Network Planner sets the budgets."}
              action={editable ? <div className="flex flex-wrap justify-center gap-2">
                <Button icon={<Upload className="size-4" />} onClick={() => file.current?.click()}>Import Excel</Button>
                <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>Add budget</Button>
              </div> : undefined} />
          </div>
        ) : (
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-slate-50 text-left text-xs whitespace-nowrap text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">Cost center</th><th className="px-2 py-2 font-medium">GL</th><th className="px-2 py-2 font-medium">GL description</th>
                  <th className="px-2 py-2 text-right font-medium">Yearly budget</th><th className="px-2 py-2 text-right font-medium">Per month</th>
                  <th className="px-2 py-2 text-right font-medium">Spent</th><th className="px-3 py-2 text-right font-medium">Balance</th>
                </tr>
              </thead>
              {groups.map((rows) => (
                <tbody key={rows[0].id} className="border-t border-line">
                  {rows.map((b, i) => {
                    const s = spent.get(`${norm(b.cost_center)}|${norm(b.gl)}`) ?? 0;
                    return (
                      <tr key={b.id} onClick={() => setEditing(b)} className={cx("cursor-pointer hover:bg-slate-50", s > b.amount && "bg-red-50/70")}>
                        {i === 0 && <td rowSpan={rows.length} className="max-w-60 px-3 py-2 align-top font-semibold text-ink">{b.cost_center}</td>}
                        <td className="px-2 py-2 tabular-nums text-slate-700">{b.gl || <Dash />}</td>
                        <td className="max-w-72 truncate px-2 py-2 text-slate-600">{b.gl_name || <Dash />}</td>
                        <td className="px-2 py-2 text-right font-semibold tabular-nums text-ink">{money(b.amount)}</td>
                        <td className="px-2 py-2 text-right tabular-nums text-slate-500">{money(b.amount / 12, 0)}</td>
                        <td className="px-2 py-2 text-right tabular-nums text-slate-700">{money(s)}</td>
                        <td className={cx("px-3 py-2 text-right tabular-nums", b.amount - s < 0 ? "font-semibold text-red-600" : "text-ink")}>{money(b.amount - s)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
              <tfoot className="border-t-2 border-line bg-slate-50 font-semibold text-ink">
                <tr>
                  <td className="px-3 py-2" colSpan={3}>Total</td>
                  <td className="px-2 py-2 text-right tabular-nums">{money(total)}</td>
                  <td className="px-2 py-2 text-right tabular-nums text-slate-500">{money(total / 12, 0)}</td>
                  <td className="px-2 py-2 text-right tabular-nums">{money(totalSpent)}</td>
                  <td className={cx("px-3 py-2 text-right tabular-nums", total - totalSpent < 0 && "text-red-600")}>{money(total - totalSpent)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </Card>
      <p className="mt-2 text-xs text-slate-500">Spent counts PR value of PRs that are not cancelled and are Done or have a PO.</p>

      {editing && <BudgetForm b={editing === "new" ? null : editing} fy={fy} editable={editable} costCenters={data.used.cc} gls={data.used.gl}
        onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

function BudgetForm({ b, fy, editable, costCenters, gls, onClose, onSaved }: {
  b: Budget | null; fy: number; editable: boolean; costCenters: string[]; gls: string[]; onClose: () => void; onSaved: () => void;
}) {
  const toast = useToast();
  const confirm = useConfirm();
  const [d, setD] = useState({ cost_center: b?.cost_center ?? "", gl: b?.gl ?? "", gl_name: b?.gl_name ?? "", amount: b ? String(b.amount) : "", notes: b?.notes ?? "" });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof d>(k: K, v: string) => setD((x) => ({ ...x, [k]: v }));

  async function save() {
    const amount = numOf(d.amount);
    if (!d.cost_center.trim()) { toast.error("Type the cost center."); return; }
    if (amount == null || amount < 0) { toast.error("The budget isn't a number."); return; }
    const row = { fy, cost_center: d.cost_center.trim(), gl: d.gl.trim(), gl_name: d.gl_name.trim(), amount, notes: d.notes.trim() };
    setBusy(true);
    const r = b ? await supabase.from("budgets").update(row).eq("id", b.id).select("id") : await supabase.from("budgets").insert(row).select("id");
    setBusy(false);
    if (r.error) {
      toast.error(r.error.code === "23505" ? "There is already a budget for this cost center and GL this year." : errorText(r.error));
      return;
    }
    if (!r.data?.length) { toast.error("You can't change budgets."); return; }
    toast.success("Budget saved");
    onSaved();
  }
  async function remove() {
    if (!b || !(await confirm({ title: "Delete this budget line?", text: `${b.cost_center}${b.gl ? ` · GL ${b.gl}` : ""}: ${money(b.amount)}`, confirm: "Delete", danger: true }))) return;
    const r = await supabase.from("budgets").delete().eq("id", b.id).select("id");
    if (r.error || !r.data?.length) { toast.error(r.error ? errorText(r.error) : "You can't delete budgets."); return; }
    toast.success("Budget deleted");
    onSaved();
  }

  return (
    <Modal open onClose={onClose} title={b ? "Budget line" : `New budget · ${fyLabel(fy)}`}
      footer={<>
        {b && editable && <Button variant="ghost" className="mr-auto !text-red-600 hover:!bg-red-50" icon={<Trash2 className="size-4" />} onClick={remove}>Delete</Button>}
        <Button variant="secondary" onClick={onClose}>{editable ? "Cancel" : "Close"}</Button>
        {editable && <Button variant="primary" loading={busy} onClick={save}>{b ? "Save" : "Add budget"}</Button>}
      </>}>
      <fieldset disabled={!editable} className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        <Field label="Cost center" className="sm:col-span-2">
          <Input list="bd-cost-centers" value={d.cost_center} onChange={(e) => set("cost_center", e.target.value)} placeholder="2911170101 - Core" autoFocus={!b} />
          <datalist id="bd-cost-centers">{costCenters.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="GL">
          <Input list="bd-gls" value={d.gl} onChange={(e) => set("gl", e.target.value)} placeholder="35015350" />
          <datalist id="bd-gls">{gls.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="Yearly budget" hint={numOf(d.amount) ? `${money((numOf(d.amount) ?? 0) / 12)} a month` : undefined}>
          <Input inputMode="decimal" value={d.amount} onChange={(e) => set("amount", e.target.value)} placeholder="0" />
        </Field>
        <Field label="GL description" className="sm:col-span-2"><Input value={d.gl_name} onChange={(e) => set("gl_name", e.target.value)} placeholder="R&D consumables" /></Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={d.notes} onChange={(e) => set("notes", e.target.value)} /></Field>
      </fieldset>
    </Modal>
  );
}
