import { useMemo, useState } from "react";
import { format, parseISO } from "date-fns";
import { Download, Plus, Search, ShoppingCart, Trash2, X } from "lucide-react";
import { useAuth } from "../../lib/auth";
import { supabase, errorText } from "../../lib/supabase";
import { canContribute } from "../../lib/perms";
import { fmtDate } from "../../lib/format";
import type { PoStage, PoStatus, PurchaseOrder, PurchaseRequest } from "../../lib/types";
import {
  PO_STAGES, PO_STAGE_LABEL, PO_STAGE_STYLE, PO_STATUSES, PO_STATUS_LABEL, PO_STATUS_STYLE,
  canDeletePo, canEditPo, fyLabel, money, norm, poPendingRelease,
} from "../../lib/payments";
import { Button, Card, EmptyState, Field, FilterBar, Input, Modal, Select, Stat, Textarea, useConfirm } from "../ui";
import { DateInput } from "../DatePicker";
import { useToast } from "../Toast";
import type { PaymentsViewProps } from "../../pages/Payments";
import { Chip, Dash } from "./bits";
import { Hourglass, Wallet, CheckCircle2 } from "lucide-react";

const prName = (pr: PurchaseRequest) => {
  const item = pr.items.map((i) => i.description).filter(Boolean).join(", ");
  return `${pr.pr_no || `PR ${pr.seq}`}${item ? ` · ${item}` : ""}`;
};

export default function PoList({ fy, data, reload, header }: PaymentsViewProps) {
  const { me } = useAuth();
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"" | PoStatus>("");
  const [stage, setStage] = useState<"" | PoStage>("");
  const [cc, setCc] = useState("");
  const [editing, setEditing] = useState<PurchaseOrder | "new" | null>(null);
  const prById = useMemo(() => new Map(data.prs.map((p) => [p.id, p])), [data.prs]);

  const ccs = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of data.pos) { const k = norm(p.cost_center); if (k && !m.has(k)) m.set(k, p.cost_center.trim()); }
    return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [data.pos]);
  const shown = data.pos.filter((p) => {
    if (status && p.status !== status) return false;
    if (stage && p.release_stage !== stage) return false;
    if (cc && norm(p.cost_center) !== cc) return false;
    if (q) {
      const pr = p.pr_id ? prById.get(p.pr_id) : undefined;
      const hay = [p.po_no, p.supplier, p.cost_center, p.gl, p.notes, pr?.pr_no ?? "", ...(pr?.items.map((i) => i.description) ?? [])].join(" ").toLowerCase();
      if (!hay.includes(q.toLowerCase())) return false;
    }
    return true;
  });
  const filtering = !!(q || status || stage || cc);
  const total = shown.reduce((s, p) => s + (p.amount ?? 0), 0);

  async function exportExcel() {
    const { default: writeExcelFile } = await import("write-excel-file/browser");
    const h = (v: string) => ({ value: v, fontWeight: "bold" as const });
    const s = (v: string | null | undefined) => (v ? { value: v, type: String } : null);
    const n = (v: number | null) => (v == null ? null : { value: v, type: Number, format: "#,##0.00" });
    const data2 = [
      ["PO no", "PO date", "Supplier", "PR no", "PR item", "Cost center", "GL", "Amount", "Status", "Release stage", "Notes"].map(h),
      ...shown.map((p) => {
        const pr = p.pr_id ? prById.get(p.pr_id) : undefined;
        return [s(p.po_no), { value: parseISO(p.po_date), type: Date, format: "d mmm yyyy" }, s(p.supplier), s(pr ? pr.pr_no || `PR ${pr.seq}` : ""),
          s(pr?.items.map((i) => i.description).filter(Boolean).join("\n")), s(p.cost_center), s(p.gl), n(p.amount),
          s(PO_STATUS_LABEL[p.status]), s(PO_STAGE_LABEL[p.release_stage]), s(p.notes)];
      }),
    ];
    await writeExcelFile([{ data: data2, sheet: `PO ${fyLabel(fy).replace("/", "-")}`, columns: [14, 12, 28, 14, 30, 26, 12, 14, 9, 18, 30].map((width) => ({ width })) }] as never)
      .toFile(`PO data ${fyLabel(fy).replace("/", "-")}${filtering ? " (filtered)" : ""}.xlsx`);
  }

  return (
    <>
      {header(<>
        <Button icon={<Download className="size-4" />} onClick={exportExcel} disabled={!shown.length}>Excel</Button>
        {canContribute(me) && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>New PO</Button>}
      </>)}

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat icon={<ShoppingCart />} label="POs" value={shown.length} />
        <Stat icon={<Wallet />} label={filtering ? "PO amount (filtered)" : "PO amount"} value={money(total)} />
        <Stat icon={<Hourglass />} label="Pending release" value={shown.filter(poPendingRelease).length}
          onClick={() => setStage(stage === "pending_approval" ? "" : "pending_approval")} active={stage === "pending_approval"} />
        <Stat icon={<CheckCircle2 />} label="Fully released" value={shown.filter((p) => p.release_stage === "fully_released").length}
          onClick={() => setStage(stage === "fully_released" ? "" : "fully_released")} active={stage === "fully_released"} />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5">
          <div className="relative min-w-48 flex-1 sm:max-w-72">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" />
            <Input aria-label="Search POs" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search PO, supplier, PR…" className="pl-8" />
          </div>
          <FilterBar inline active={[status, stage, cc].filter(Boolean).length}>
            <Select aria-label="PO status" value={status} onChange={(e) => setStatus(e.target.value as "" | PoStatus)} className="w-auto">
              <option value="">Any status</option>
              {PO_STATUSES.map((s) => <option key={s} value={s}>{PO_STATUS_LABEL[s]}</option>)}
            </Select>
            <Select aria-label="Release stage" value={stage} onChange={(e) => setStage(e.target.value as "" | PoStage)} className="w-auto">
              <option value="">Any release stage</option>
              {PO_STAGES.map((s) => <option key={s} value={s}>{PO_STAGE_LABEL[s]}</option>)}
            </Select>
            <Select aria-label="Cost center" value={cc} onChange={(e) => setCc(e.target.value)} className="w-auto max-w-56">
              <option value="">All cost centers</option>
              {ccs.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </Select>
            {filtering && <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={() => { setQ(""); setStatus(""); setStage(""); setCc(""); }}>Clear</Button>}
          </FilterBar>
        </div>
        {shown.length === 0 ? (
          <div className="p-4">
            <EmptyState icon={<ShoppingCart className="size-8" />} title={data.pos.length ? "No POs match these filters" : `No purchase orders for ${fyLabel(fy)}`}
              text={data.pos.length ? undefined : "Add a PO when a PR turns into an order, and move its release stage along."}
              action={!data.pos.length && canContribute(me) ? <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>New PO</Button> : undefined} />
          </div>
        ) : (
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full min-w-[1100px] text-sm">
              <thead className="bg-slate-50 text-left text-xs whitespace-nowrap text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-medium">PO no</th><th className="px-2 py-2 font-medium">PO date</th><th className="px-2 py-2 font-medium">Supplier</th>
                  <th className="px-2 py-2 font-medium">PR</th><th className="px-2 py-2 font-medium">Cost center</th><th className="px-2 py-2 font-medium">GL</th>
                  <th className="px-2 py-2 text-right font-medium">Amount</th><th className="px-2 py-2 font-medium">Status</th><th className="px-2 py-2 font-medium">Release stage</th>
                  <th className="px-3 py-2 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {shown.map((p) => {
                  const pr = p.pr_id ? prById.get(p.pr_id) : undefined;
                  return (
                    <tr key={p.id} className="cursor-pointer align-top hover:bg-slate-50" onClick={() => setEditing(p)}>
                      <td className="px-3 py-2.5 font-semibold tabular-nums whitespace-nowrap text-ink">{p.po_no}</td>
                      <td className="px-2 py-2.5 whitespace-nowrap text-slate-700">{fmtDate(p.po_date, "d MMM yyyy")}</td>
                      <td className="max-w-52 px-2 py-2.5 text-slate-700">{p.supplier || <Dash />}</td>
                      <td className="max-w-56 px-2 py-2.5 text-slate-700"><span className="line-clamp-2">{pr ? prName(pr) : <Dash />}</span></td>
                      <td className="px-2 py-2.5 whitespace-nowrap text-slate-700">{p.cost_center || <Dash />}</td>
                      <td className="px-2 py-2.5 tabular-nums text-slate-700">{p.gl || <Dash />}</td>
                      <td className="px-2 py-2.5 text-right font-semibold tabular-nums whitespace-nowrap text-ink">{p.amount != null ? money(p.amount) : <Dash />}</td>
                      <td className="px-2 py-2.5"><Chip label={PO_STATUS_LABEL[p.status]} style={PO_STATUS_STYLE[p.status]} /></td>
                      <td className="px-2 py-2.5"><Chip label={PO_STAGE_LABEL[p.release_stage]} style={PO_STAGE_STYLE[p.release_stage]} /></td>
                      <td className="max-w-56 px-3 py-2.5 text-slate-600"><span className="line-clamp-2 whitespace-pre-wrap">{p.notes}</span></td>
                    </tr>
                  );
                })}
              </tbody>
              {shown.length > 1 && (
                <tfoot className="border-t border-line bg-slate-50 text-sm font-semibold text-ink">
                  <tr><td className="px-3 py-2" colSpan={6}>Total</td><td className="px-2 py-2 text-right tabular-nums">{money(total)}</td><td colSpan={3} /></tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </Card>

      {editing && (
        <PoForm po={editing === "new" ? null : editing} prs={data.prs} costCenters={data.used.cc} gls={data.used.gl}
          onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
    </>
  );
}

const numOrNull = (v: string) => { const n = Number(v.replace(/[,\s$]/g, "")); return v.trim() && Number.isFinite(n) ? n : null; };

function PoForm({ po, prs, costCenters, gls, onClose, onSaved }: {
  po: PurchaseOrder | null; prs: PurchaseRequest[]; costCenters: string[]; gls: string[]; onClose: () => void; onSaved: () => void;
}) {
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const linked = po?.pr_id ? prs.find((p) => p.id === po.pr_id) : undefined;
  const editable = po ? canEditPo(me, po, linked) : canContribute(me);
  const [d, setD] = useState({
    po_no: po?.po_no ?? "",
    po_date: po?.po_date ?? format(new Date(), "yyyy-MM-dd"),
    supplier: po?.supplier ?? "",
    pr_id: po?.pr_id ?? "",
    cost_center: po?.cost_center ?? "",
    gl: po?.gl ?? "",
    amount: po?.amount != null ? String(po.amount) : "",
    status: po?.status ?? ("open" as PoStatus),
    release_stage: po?.release_stage ?? ("draft" as PoStage),
    notes: po?.notes ?? "",
  });
  const [busy, setBusy] = useState(false);
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD((x) => ({ ...x, [k]: v }));
  // PRs of this year that are not cancelled, plus the linked one
  const choices = prs.filter((p) => p.pr_status !== "cancelled" || p.id === d.pr_id);

  function pickPr(id: string) {
    const pr = prs.find((p) => p.id === id);
    // fill the blanks from the PR
    setD((x) => ({
      ...x, pr_id: id,
      cost_center: x.cost_center || pr?.cost_center || "",
      gl: x.gl || pr?.gl || "",
      amount: x.amount || (pr?.pr_value != null ? String(pr.pr_value) : ""),
    }));
  }

  async function save() {
    if (!d.po_no.trim()) { toast.error("Type the PO number."); return; }
    if (!d.po_date) { toast.error("Pick the PO date."); return; }
    const amount = numOrNull(d.amount);
    if (d.amount.trim() && amount == null) { toast.error("The amount isn't a number."); return; }
    const row = {
      po_no: d.po_no.trim(), po_date: d.po_date, supplier: d.supplier.trim(), pr_id: d.pr_id || null,
      cost_center: d.cost_center.trim(), gl: d.gl.trim(), amount, status: d.status,
      // a closed PO is at the Closed stage
      release_stage: d.status === "closed" && d.release_stage !== "fully_released" ? "closed" : d.release_stage,
      notes: d.notes.trim(),
    };
    setBusy(true);
    const r = po
      ? await supabase.from("purchase_orders").update(row).eq("id", po.id).select("id, fy")
      : await supabase.from("purchase_orders").insert(row).select("id, fy");
    setBusy(false);
    if (r.error) { toast.error(errorText(r.error)); return; }
    if (!r.data?.length) { toast.error("You can't change this PO."); return; }
    const saved = r.data[0] as { fy: number };
    toast.success(`PO ${row.po_no} saved${po && saved.fy !== po.fy ? ` in ${fyLabel(saved.fy)}` : ""}`);
    onSaved();
  }
  async function remove() {
    if (!po || !(await confirm({ title: `Delete PO ${po.po_no}?`, text: "This removes it for everyone. Its PR stays.", confirm: "Delete", danger: true }))) return;
    const r = await supabase.from("purchase_orders").delete().eq("id", po.id).select("id");
    if (r.error) { toast.error(errorText(r.error)); return; }
    if (!r.data?.length) { toast.error("You can't delete this PO."); return; }
    toast.success(`PO ${po.po_no} deleted`);
    onSaved();
  }

  return (
    <Modal open wide onClose={onClose} title={po ? `PO ${po.po_no}` : "New purchase order"}
      footer={<>
        {po && canDeletePo(me, po) && <Button variant="ghost" className="mr-auto !text-red-600 hover:!bg-red-50" icon={<Trash2 className="size-4" />} onClick={remove}>Delete</Button>}
        <Button variant="secondary" onClick={onClose}>{editable ? "Cancel" : "Close"}</Button>
        {editable && <Button variant="primary" loading={busy} onClick={save}>{po ? "Save" : "Add PO"}</Button>}
      </>}>
      <fieldset disabled={!editable} className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
        <Field label="PO no"><Input value={d.po_no} onChange={(e) => set("po_no", e.target.value)} placeholder="1200001111" autoFocus={!po} /></Field>
        <Field label="PO date"><DateInput value={d.po_date} onChange={(e) => set("po_date", e.target.value)} /></Field>
        <Field label="Supplier" className="sm:col-span-2"><Input value={d.supplier} onChange={(e) => set("supplier", e.target.value)} placeholder="Supplier name" /></Field>
        <Field label="PR" hint="Picking a PR fills cost center, GL and amount when they are blank" className="sm:col-span-2">
          <Select value={d.pr_id} onChange={(e) => pickPr(e.target.value)}>
            <option value="">No PR</option>
            {choices.map((p) => <option key={p.id} value={p.id}>{p.seq}. {prName(p)}{p.pr_value != null ? ` (${money(p.pr_value)})` : ""}</option>)}
            {linked && !choices.includes(linked) && <option value={linked.id}>{prName(linked)}</option>}
          </Select>
        </Field>
        <Field label="Cost center">
          <Input list="po-cost-centers" value={d.cost_center} onChange={(e) => set("cost_center", e.target.value)} placeholder="2911170101 - Core" />
          <datalist id="po-cost-centers">{costCenters.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="GL">
          <Input list="po-gls" value={d.gl} onChange={(e) => set("gl", e.target.value)} placeholder="35015350" />
          <datalist id="po-gls">{gls.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
        <Field label="Amount"><Input inputMode="decimal" value={d.amount} onChange={(e) => set("amount", e.target.value)} placeholder="0" /></Field>
        <Field label="Status">
          <Select value={d.status} onChange={(e) => set("status", e.target.value as PoStatus)}>
            {PO_STATUSES.map((s) => <option key={s} value={s}>{PO_STATUS_LABEL[s]}</option>)}
          </Select>
        </Field>
        <Field label="Release stage" className="sm:col-span-2">
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Release stage">
            {PO_STAGES.map((s) => (
              <button key={s} type="button" role="radio" aria-checked={d.release_stage === s} onClick={() => set("release_stage", s)}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ${d.release_stage === s ? `${PO_STAGE_STYLE[s]} ring-2` : "bg-white text-slate-600 ring-slate-300 hover:bg-slate-50"}`}>
                {PO_STAGE_LABEL[s]}
              </button>
            ))}
          </div>
        </Field>
        <Field label="Notes" className="sm:col-span-2"><Textarea rows={2} value={d.notes} onChange={(e) => set("notes", e.target.value)} placeholder="Anything to remember about this PO" /></Field>
      </fieldset>
    </Modal>
  );
}
