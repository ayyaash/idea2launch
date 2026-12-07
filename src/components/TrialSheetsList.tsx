import { useCallback, useEffect, useMemo, useState } from "react";
import { ClipboardList, FileCheck2, FilePen, PenLine, Search, X, AlertTriangle, ChevronRight } from "lucide-react";
import { useStore } from "../lib/store";
import { supabase } from "../lib/supabase";
import { fmtDate } from "../lib/format";
import { TRIAL_STATUS_LABEL, TRIAL_STATUS_STYLE } from "../lib/trials";
import { FORM_TYPES, FORM_TYPE_LABEL, formProgress, trialFormKind } from "../lib/trialForms";
import { categoryCode } from "../lib/projectCode";
import type { Trial, TrialStatus } from "../lib/types";
import { Avatar, Button, Card, EmptyState, FilterBar, Input, MultiSelect, Spinner, Stat, cx } from "./ui";

/** Where a sheet is: not started, being filled in, out for signatures, all signed, or signed with a Failed. */
type SheetState = "empty" | "filling" | "signing" | "signed" | "failed";
const STATE_LABEL: Record<SheetState, string> = {
  empty: "Not filled in", filling: "Being filled in", signing: "Waiting for signatures", signed: "All signed", failed: "Has a Failed",
};
const STATE_STYLE: Record<SheetState, string> = {
  empty: "text-slate-500",
  filling: "text-slate-600",
  signing: "text-amber-700",
  signed: "font-semibold text-emerald-600",
  failed: "font-semibold text-red-600",
};
type Sign = { asked: number; signed: number; failed: number };

function sheetState(t: Trial, s?: Sign): SheetState {
  if (s?.failed) return "failed";
  if (s?.asked) return s.signed === s.asked ? "signed" : "signing";
  return formProgress(t)?.filled ? "filling" : "empty";
}
/** The person filter's key, as on the trials list: the responsible person, or the intern on a shared Intern login. */
const personKey = (t: Pick<Trial, "owner_id" | "intern_name">) => (t.owner_id ? (t.intern_name ? `${t.owner_id}|${t.intern_name}` : t.owner_id) : "none");
const sheetName = (t: Trial) => (t.is_mpt ? "MPT sheet" : t.form_type ? FORM_TYPE_LABEL[t.form_type].replace(" (Trial Requisition)", "") : "");
const PAGE = 60;

/**
 * Every trial form in one list, from all months: which sheet, how far it is filled in, and its signatures.
 * Opens the form straight away; the trial's own Trial form button stays as it is.
 */
export function TrialSheetsList({ onOpenSheet, onOpenTrial, reloadKey }: {
  onOpenSheet: (t: Trial) => void; onOpenTrial: (id: string) => void;
  /** Changes when a trial or form was saved elsewhere on the page, to load the list again. */
  reloadKey: number;
}) {
  const store = useStore();
  const [rows, setRows] = useState<Trial[] | null>(null);
  const [signs, setSigns] = useState<Map<string, Sign>>(new Map());
  const [q, setQ] = useState("");
  const [project, setProject] = useState<string[]>([]);
  const [category, setCategory] = useState<string[]>([]);
  const [plant, setPlant] = useState<string[]>([]);
  const [person, setPerson] = useState<string[]>([]);
  const [status, setStatus] = useState<TrialStatus[]>([]);
  const [form, setForm] = useState<string[]>([]);
  const [state, setState] = useState<SheetState[]>([]);
  const [limit, setLimit] = useState(PAGE);

  const load = useCallback(async () => {
    const { data } = await supabase.from("trials").select("*").order("list_date", { ascending: false }).order("created_at", { ascending: false }).limit(3000);
    const list = ((data ?? []) as Trial[]).filter((t) => trialFormKind(t));
    const ids = list.map((t) => t.id);
    const sg = new Map<string, Sign>();
    // ask in chunks, so a long list doesn't make the address too long
    for (let i = 0; i < ids.length; i += 200) {
      const { data: so } = await supabase.from("trial_signoffs").select("trial_id, signed_at, result").in("trial_id", ids.slice(i, i + 200));
      for (const x of (so ?? []) as { trial_id: string; signed_at: string | null; result: string }[]) {
        const c = sg.get(x.trial_id) ?? { asked: 0, signed: 0, failed: 0 };
        c.asked++; if (x.signed_at) c.signed++; if (x.result === "failed") c.failed++;
        sg.set(x.trial_id, c);
      }
    }
    setSigns(sg);
    setRows(list);
  }, []);
  useEffect(() => { load(); }, [load, reloadKey]);

  const byId = useMemo(() => new Map((rows ?? []).map((t) => [t.id, t])), [rows]);
  const people = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of rows ?? []) {
      if (!t.owner_id) continue;
      m.set(personKey(t), t.intern_name ? `${t.intern_name} (Intern)` : store.profileById.get(t.owner_id)?.full_name ?? "Former member");
    }
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows, store.profileById]);

  // every filter but the sheet state, so the counts on top follow the other filters
  const base = useMemo(() => (rows ?? []).filter((t) => {
    if (project.length && !project.includes(t.project_id ?? "none")) return false;
    if (category.length && !category.includes(t.category_id ?? "")) return false;
    if (plant.length && !plant.includes(t.plant_id ?? "none")) return false;
    if (person.length && !person.includes(personKey(t)) && !store.trialCollaborators.some((c) => c.trial_id === t.id && person.includes(personKey({ owner_id: c.user_id, intern_name: c.intern_name })))) return false;
    if (status.length && !status.includes(t.status)) return false;
    if (form.length && !form.includes(trialFormKind(t)!)) return false;
    if (q) {
      const s = q.toLowerCase();
      const p = t.project_id ? store.projectById.get(t.project_id) : undefined;
      const pl = t.plant_id ? store.plantById.get(t.plant_id)?.name ?? "" : "";
      if (![t.trial_no ?? "", pl, t.mould, t.purpose, t.intern_name, sheetName(t), p?.code ?? "", p?.name ?? ""].some((x) => x.toLowerCase().includes(s))) return false;
    }
    return true;
  }), [rows, project, category, plant, person, status, form, q, store.projectById, store.plantById, store.trialCollaborators]);
  const shown = useMemo(() => base.filter((t) => !state.length || state.includes(sheetState(t, signs.get(t.id)))), [base, state, signs]);
  const count = (s: SheetState[]) => base.filter((t) => s.includes(sheetState(t, signs.get(t.id)))).length;
  const only = (s: SheetState[]) => state.length === s.length && s.every((x) => state.includes(x));
  const pick = (s: SheetState[]) => setState(only(s) ? [] : s);
  const filtering = !!q || [project, category, plant, person, status, form, state].some((f) => f.length > 0);
  useEffect(() => setLimit(PAGE), [q, project, category, plant, person, status, form, state]);

  if (rows === null) return <Spinner />;
  const projects = [...store.projects].sort((a, b) => a.code.localeCompare(b.code));

  return (
    <>
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat icon={<ClipboardList />} label="Trial sheets" value={base.length} onClick={() => setState([])} active={!state.length && filtering} />
        <Stat icon={<FilePen />} label="Not filled in" value={count(["empty"])} onClick={() => pick(["empty"])} active={only(["empty"])} />
        <Stat icon={<PenLine />} label="Waiting for signatures" value={count(["signing"])} onClick={() => pick(["signing"])} active={only(["signing"])} />
        <Stat icon={<FileCheck2 />} label="All signed" value={count(["signed"])} onClick={() => pick(["signed"])} active={only(["signed"])}
          note={count(["failed"]) ? <button type="button" className="font-semibold text-red-600 hover:underline" onClick={(e) => { e.stopPropagation(); pick(["failed"]); }}>{count(["failed"])} with a Failed</button> : undefined} />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5">
          <div className="relative min-w-48 flex-1 sm:max-w-72">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" />
            <Input aria-label="Search trial sheets" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search trial no., product, sheet…" className="pl-8" />
          </div>
          <FilterBar inline active={[form, state, category, plant, person, project, status].filter((f) => f.length > 0).length}>
            <MultiSelect label="Sheets" all="All sheets" value={form} onChange={setForm}
              options={[{ value: "mpt", label: "MPT sheet" }, ...FORM_TYPES.map((f) => ({ value: f, label: FORM_TYPE_LABEL[f] }))]} />
            <MultiSelect label="Sheet states" all="Any sheet state" value={state} onChange={(v) => setState(v as SheetState[])}
              options={(Object.keys(STATE_LABEL) as SheetState[]).map((s) => ({ value: s, label: STATE_LABEL[s] }))} />
            <MultiSelect label="Categories" all="All categories" value={category} onChange={setCategory}
              options={store.categories.map((c) => ({ value: c.id, label: `${categoryCode(c)} · ${c.name}` }))} />
            {store.plants.length > 0 && (
              <MultiSelect label="Plants" all="All plants" value={plant} onChange={setPlant}
                options={[...store.plants.map((p) => ({ value: p.id, label: p.name })), { value: "none", label: "No plant" }]} />
            )}
            <MultiSelect label="People" all="Everyone" value={person} onChange={setPerson}
              options={[...people.map(([k, label]) => ({ value: k, label })), { value: "none", label: "No one responsible" }]} />
            <MultiSelect label="Projects" all="All projects" value={project} onChange={setProject} search
              options={[{ value: "none", label: "No project" }, ...projects.map((p) => ({ value: p.id, label: `${p.code} · ${p.name}` }))]} />
            <MultiSelect label="Statuses" all="Any status" value={status} onChange={(v) => setStatus(v as TrialStatus[])}
              options={(Object.keys(TRIAL_STATUS_LABEL) as TrialStatus[]).map((s) => ({ value: s, label: TRIAL_STATUS_LABEL[s] }))} />
            {filtering && <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={() => { setQ(""); setProject([]); setCategory([]); setPlant([]); setPerson([]); setStatus([]); setForm([]); setState([]); }}>Clear</Button>}
          </FilterBar>
        </div>

        {shown.length === 0 ? (
          <div className="p-4">
            <EmptyState icon={<ClipboardList className="size-8" />}
              title={rows.length ? "No trial sheets match these filters" : "No trial sheets yet"}
              text={rows.length ? undefined : "A trial gets its sheet when you pick a form (or make it an MPT) on the trial."} />
          </div>
        ) : (
          <>
            {/* phones: one card per sheet */}
            <ul className="divide-y divide-line-soft md:hidden">
              {shown.slice(0, limit).map((t) => (
                <li key={t.id}>
                  <SheetCard t={t} sign={signs.get(t.id)} mpt={t.parent_id ? byId.get(t.parent_id) : undefined} onOpen={() => onOpenSheet(t)} onTrial={() => onOpenTrial(t.id)} />
                </li>
              ))}
            </ul>
            {/* wider screens: a table */}
            <div className="max-md:hidden overflow-x-auto scroll-thin">
              <table className="w-full min-w-[960px] text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500">
                  <tr>
                    <th className="px-4 py-2 font-medium">Trial</th>
                    <th className="px-2 py-2 font-medium">Sheet</th>
                    <th className="px-2 py-2 font-medium">Product</th>
                    <th className="px-2 py-2 font-medium">Project</th>
                    <th className="px-2 py-2 font-medium">Responsible</th>
                    <th className="px-2 py-2 font-medium">Trial date</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-2 py-2 font-medium">Filled in</th>
                    <th className="px-2 py-2 font-medium">Signatures</th>
                    <th className="px-4 py-2"><span className="sr-only">Open</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line-soft">
                  {shown.slice(0, limit).map((t) => <SheetRow key={t.id} t={t} sign={signs.get(t.id)} mpt={t.parent_id ? byId.get(t.parent_id) : undefined}
                    onOpen={() => onOpenSheet(t)} onTrial={() => onOpenTrial(t.id)} />)}
                </tbody>
              </table>
            </div>
            {shown.length > limit && (
              <div className="border-t border-line px-4 py-3 text-center">
                <Button size="sm" variant="secondary" onClick={() => setLimit((n) => n + PAGE)}>Show more ({shown.length - limit} left)</Button>
              </div>
            )}
          </>
        )}
      </Card>
    </>
  );
}

function Progress({ t }: { t: Trial }) {
  const p = formProgress(t);
  if (!p) return null;
  const pct = p.total ? Math.round((p.filled / p.total) * 100) : 0;
  return (
    <span className="flex items-center gap-2" title={`${p.filled} of ${p.total} filled in`}>
      <span className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-200" aria-hidden>
        <span className={cx("block h-full rounded-full", pct === 100 ? "bg-emerald-500" : "bg-brand-500")} style={{ width: `${pct}%` }} />
      </span>
      <span className="text-xs whitespace-nowrap text-slate-600 tabular-nums">{p.filled}/{p.total}</span>
    </span>
  );
}

function Signs({ t, sign }: { t: Trial; sign?: Sign }) {
  const s = sheetState(t, sign);
  return (
    <span className={cx("flex items-center gap-1 text-xs whitespace-nowrap", STATE_STYLE[s])}>
      {sign?.asked ? <><PenLine className="size-3 shrink-0" />{sign.signed} of {sign.asked} signed{sign.failed ? ` · ${sign.failed} Failed` : ""}</> : "Not asked yet"}
      {s === "failed" && <AlertTriangle className="size-3 shrink-0" />}
    </span>
  );
}

function Who({ t }: { t: Trial }) {
  const store = useStore();
  const owner = t.owner_id ? store.profileById.get(t.owner_id) : undefined;
  if (!owner) return <span className="text-slate-300">–</span>;
  return <span className="flex items-center gap-1.5 whitespace-nowrap text-slate-700"><Avatar person={owner} size={20} />{t.intern_name || owner.full_name.split(" ")[0]}</span>;
}

const trialDate = (t: Trial) => t.actual_date ?? t.planned_date;

function SheetRow({ t, sign, mpt, onOpen, onTrial }: { t: Trial; sign?: Sign; mpt?: Trial; onOpen: () => void; onTrial: () => void }) {
  const store = useStore();
  const p = t.project_id ? store.projectById.get(t.project_id) : undefined;
  const plantName = t.plant_id ? store.plantById.get(t.plant_id)?.name : "";
  const d = trialDate(t);
  return (
    <tr className="cursor-pointer align-top hover:bg-slate-50" onClick={onOpen}>
      <td className="whitespace-nowrap px-4 py-2.5">
        <button type="button" onClick={(e) => { e.stopPropagation(); onTrial(); }} title="Open the trial" className="font-mono text-xs text-slate-600 hover:text-brand-600 hover:underline">{t.trial_no}</button>
        {plantName && <span className="block text-[11px] text-slate-500">{plantName}</span>}
        {mpt && <span className="block text-[11px] text-slate-500">In MPT <span className="font-mono">{mpt.trial_no}</span></span>}
      </td>
      <td className="px-2 py-2.5">
        <span className="flex max-w-48 items-center gap-1 font-medium text-ink"><ClipboardList className="size-3.5 shrink-0 text-brand-600" /><span className="truncate">{sheetName(t)}</span></span>
      </td>
      <td className="max-w-56 px-2 py-2.5"><span className="line-clamp-2 font-medium text-ink">{t.mould || <span className="font-normal text-slate-300">–</span>}</span>
        {t.purpose && <span className="line-clamp-1 text-xs text-slate-500">{t.purpose}</span>}</td>
      <td className="max-w-44 px-2 py-2.5 text-slate-600">{p ? <span className="line-clamp-2"><span className="font-mono text-xs">{p.code}</span> {p.name}</span> : <span className="text-slate-300">–</span>}</td>
      <td className="px-2 py-2.5"><Who t={t} /></td>
      <td className="whitespace-nowrap px-2 py-2.5 text-slate-700">{d ? fmtDate(d, "d MMM yyyy") : <span className="text-slate-400">Not set</span>}</td>
      <td className="whitespace-nowrap px-2 py-2.5"><span className={cx("inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ring-1", TRIAL_STATUS_STYLE[t.status])}>{TRIAL_STATUS_LABEL[t.status]}</span></td>
      <td className="px-2 py-2.5"><Progress t={t} /></td>
      <td className="px-2 py-2.5"><Signs t={t} sign={sign} /></td>
      <td className="px-4 py-2 text-right">
        <Button size="sm" variant="secondary" icon={<ClipboardList className="size-4" />} onClick={(e) => { e.stopPropagation(); onOpen(); }}>Open</Button>
      </td>
    </tr>
  );
}

function SheetCard({ t, sign, mpt, onOpen, onTrial }: { t: Trial; sign?: Sign; mpt?: Trial; onOpen: () => void; onTrial: () => void }) {
  const store = useStore();
  const plantName = t.plant_id ? store.plantById.get(t.plant_id)?.name : "";
  const d = trialDate(t);
  return (
    <div className="flex items-start gap-3 px-3 py-3">
      <button type="button" onClick={onOpen} className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-1.5 text-[11px] text-slate-500">
          <span className="font-mono">{t.trial_no}</span>{plantName && <>· {plantName}</>}{d && <>· {fmtDate(d, "d MMM")}</>}
        </span>
        <span className="mt-0.5 flex items-center gap-1 text-sm font-semibold text-ink"><ClipboardList className="size-3.5 shrink-0 text-brand-600" /><span className="truncate">{sheetName(t)}</span></span>
        <span className="mt-0.5 block truncate text-sm text-slate-700">{t.mould || t.purpose || "–"}</span>
        {mpt && <span className="block text-[11px] text-slate-500">In MPT <span className="font-mono">{mpt.trial_no}</span></span>}
        <span className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className={cx("inline-flex rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1", TRIAL_STATUS_STYLE[t.status])}>{TRIAL_STATUS_LABEL[t.status]}</span>
          <Progress t={t} />
          <Signs t={t} sign={sign} />
        </span>
      </button>
      <div className="flex shrink-0 flex-col items-end gap-2">
        <Button size="sm" variant="secondary" onClick={onOpen}>Open</Button>
        <button type="button" onClick={onTrial} className="flex items-center text-xs font-medium text-slate-500 hover:text-brand-600">Trial<ChevronRight className="size-3.5" /></button>
      </div>
    </div>
  );
}
