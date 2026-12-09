import { DateInput } from "../components/DatePicker";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { addMonths, format, parseISO, startOfMonth, endOfMonth } from "date-fns";
import { ChevronLeft, ChevronRight, ClipboardList, Download, FlaskConical, PenLine, Plus, Search, X, CalendarClock, CheckCircle2, AlertTriangle, Lock, ListTree, ChevronDown, Layers, Check, Share2 } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { useStore, taskHref } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
import { fmtDate } from "../lib/format";
import { TRIAL_RESULT_LABEL, TRIAL_RESULT_STYLE, TRIAL_STATUS_LABEL, TRIAL_STATUS_STYLE } from "../lib/trials";
import type { Trial, TrialLink, TrialNote, TrialStatus } from "../lib/types";
import { Avatar, Button, FilterBar, MultiSelect, Stat, Card, EmptyState, Input, Modal, PageHeader, Spinner, Tabs, cx, useWeekendCheck } from "../components/ui";
import { TrialShares } from "../components/TrialShares";
import { useToast } from "../components/Toast";
import { errorText } from "../lib/supabase";
import { TrialForm, canAddTrial, canEditTrial } from "../components/TrialForm";
import { TrialDetail } from "../components/TrialDetail";
import { TrialSheet } from "../components/TrialSheet";
import { TrialSheetsList } from "../components/TrialSheetsList";
import { formProgress, formTitle } from "../lib/trialForms";
import { categoryCode } from "../lib/projectCode";

export type { Trial, TrialStatus } from "../lib/types";

const STATUS_LABEL = TRIAL_STATUS_LABEL;
const STATUS_STYLE = TRIAL_STATUS_STYLE;
const STATUS_DOT: Record<TrialStatus, string> = { planned: "bg-sky-500", in_progress: "bg-violet-500", done: "bg-emerald-500", postponed: "bg-amber-500", cancelled: "bg-slate-400" };

const isLate = (t: Trial) => !!t.actual_date && !!t.planned_date && t.actual_date > t.planned_date;
const isOverdue = (t: Trial) => t.status === "planned" && !!t.planned_date && t.planned_date < format(new Date(), "yyyy-MM-dd");
/** The person filter's key for a trial: its responsible person, or the intern on a shared Intern login. */
const personKey = (t: Pick<Trial, "owner_id" | "intern_name">) => (t.owner_id ? (t.intern_name ? `${t.owner_id}|${t.intern_name}` : t.owner_id) : "none");
/** List order: open trials past their planned date first (oldest first), then open trials by planned date (nearest first),
 *  then open trials with no planned date, then done/cancelled trials by planned date. Ties keep the order they came in. */
const OPEN: TrialStatus[] = ["planned", "in_progress", "postponed"];
function byPlannedDate(list: Trial[]): Trial[] {
  const today = format(new Date(), "yyyy-MM-dd");
  const rank = (t: Trial) => !OPEN.includes(t.status) ? 3 : !t.planned_date ? 2 : t.planned_date < today ? 0 : 1;
  return list.map((t, i) => [t, i] as const).sort(([a, i], [b, j]) =>
    rank(a) - rank(b) || (a.planned_date ?? "9999").localeCompare(b.planned_date ?? "9999") || i - j).map(([t]) => t);
}
const lateDays = (t: Trial) => Math.round((parseISO(t.actual_date!).getTime() - parseISO(t.planned_date!).getTime()) / 86400000);

export default function Trials() {
  const store = useStore();
  const { me } = useAuth();
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [rows, setRows] = useState<Trial[] | null>(null);
  const [moulds, setMoulds] = useState<string[]>([]);
  const [q, setQ] = useState("");
  // filters: any number of values each; none ticked = no filter
  const [project, setProject] = useState<string[]>([]);
  const [category, setCategory] = useState<string[]>([]);
  const [plant, setPlant] = useState<string[]>([]);
  const [person, setPerson] = useState<string[]>([]);
  const [status, setStatus] = useState<TrialStatus[]>([]);
  const [sharing, setSharing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  // /trials?trial=<id> (from a trial reminder) opens that trial
  const [params, setParams] = useSearchParams();
  const linked = params.get("trial");
  // /trials?view=sheets: every trial form in one list
  const view = params.get("view") === "sheets" ? "sheets" : "list";
  const setView = (v: "list" | "sheets") => setParams((p) => { if (v === "sheets") p.set("view", "sheets"); else p.delete("view"); return p; }, { replace: true });
  /** A form opened from the sheets list (its trial may be from any month). */
  const [sheet, setSheet] = useState<Trial | null>(null);
  const [sheetsKey, setSheetsKey] = useState(0);
  const reloadSheets = () => setSheetsKey((k) => k + 1);
  useEffect(() => {
    if (!linked) return;
    setOpenId(linked);
    setParams((p) => { p.delete("trial"); return p; }, { replace: true });
  }, [linked, setParams]);
  /** Feedback notes and document links of the trials on screen, by trial. */
  const [notes, setNotes] = useState<Map<string, TrialNote[]>>(new Map());
  const [docs, setDocs] = useState<Map<string, TrialLink[]>>(new Map());
  /** Signatures asked for and given, by trial. */
  const [signs, setSigns] = useState<Map<string, { asked: number; signed: number; failed: number }>>(new Map());
  const [formId, setFormId] = useState<string | null>(null);
  /** Trials planned in an earlier month and still not done: shown first, in red, in the current month. */
  const [carried, setCarried] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState<Trial | null>(null);
  /** Trials inside each MPT on screen (from any month), and the MPT of trials whose MPT isn't on screen. */
  const [kidsOf, setKidsOf] = useState<Map<string, Trial[]>>(new Map());
  const [parents, setParents] = useState<Map<string, Pick<Trial, "id" | "trial_no" | "mould" | "purpose">>>(new Map());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const load = useCallback(async () => {
    const from = format(startOfMonth(month), "yyyy-MM-dd");
    const to = format(endOfMonth(month), "yyyy-MM-dd");
    const thisMonth = format(startOfMonth(new Date()), "yyyy-MM-dd") === from;
    const [{ data }, { data: m }, { data: old }] = await Promise.all([
      supabase.from("trials").select("*").gte("list_date", from).lte("list_date", to).order("list_date").order("created_at"),
      supabase.from("trials").select("mould").neq("mould", "").limit(1000),
      thisMonth
        ? supabase.from("trials").select("*").in("status", ["planned", "in_progress", "postponed"]).lt("planned_date", from).order("planned_date").order("created_at")
        : Promise.resolve({ data: [] }),
    ]);
    const older = (old ?? []) as Trial[];
    setCarried(new Set(older.map((t) => t.id)));
    const list = [...older, ...((data ?? []) as Trial[])];
    const inView = new Set(list.map((t) => t.id));
    const mpts = list.filter((t) => t.is_mpt).map((t) => t.id);
    const outside = [...new Set(list.filter((t) => t.parent_id && !inView.has(t.parent_id)).map((t) => t.parent_id!))];
    const [{ data: k }, { data: pa }] = await Promise.all([
      mpts.length ? supabase.from("trials").select("*").in("parent_id", mpts).order("trial_no") : Promise.resolve({ data: [] }),
      outside.length ? supabase.from("trials").select("id, trial_no, mould, purpose").in("id", outside) : Promise.resolve({ data: [] }),
    ]);
    const km = new Map<string, Trial[]>();
    for (const x of (k ?? []) as Trial[]) km.set(x.parent_id!, [...(km.get(x.parent_id!) ?? []), x]);
    for (const [id, ks] of km) km.set(id, byPlannedDate(ks));
    setKidsOf(km);
    // an MPT with a trial left over from an earlier month opens, so the red row is seen
    const late = new Set(older.map((t) => t.id));
    setExpanded((e) => new Set([...e, ...[...km].filter(([, ks]) => ks.some((x) => late.has(x.id))).map(([id]) => id)]));
    setParents(new Map(((pa ?? []) as Trial[]).map((x) => [x.id, x])));
    const ids = [...new Set([...list.map((t) => t.id), ...((k ?? []) as Trial[]).map((t) => t.id)])];
    const [{ data: n }, { data: l }, { data: so }] = ids.length ? await Promise.all([
      supabase.from("trial_notes").select("*").in("trial_id", ids).order("created_at"),
      supabase.from("trial_links").select("*").in("trial_id", ids).order("created_at"),
      supabase.from("trial_signoffs").select("trial_id, signed_at, result").in("trial_id", ids),
    ]) : [{ data: [] }, { data: [] }, { data: [] }];
    const sg = new Map<string, { asked: number; signed: number; failed: number }>();
    for (const x of (so ?? []) as { trial_id: string; signed_at: string | null; result: string }[]) {
      const c = sg.get(x.trial_id) ?? { asked: 0, signed: 0, failed: 0 };
      c.asked++; if (x.signed_at) c.signed++; if (x.result === "failed") c.failed++;
      sg.set(x.trial_id, c);
    }
    setSigns(sg);
    const group = <T extends { trial_id: string }>(xs: T[]) => {
      const m = new Map<string, T[]>();
      for (const x of xs) m.set(x.trial_id, [...(m.get(x.trial_id) ?? []), x]);
      return m;
    };
    setNotes(group((n ?? []) as TrialNote[]));
    setDocs(group((l ?? []) as TrialLink[]));
    setRows(byPlannedDate(list));
    setMoulds([...new Set((m ?? []).map((r) => r.mould as string))].sort((a, b) => a.localeCompare(b)));
  }, [month]);
  useEffect(() => { setRows(null); load(); }, [load]);

  const match = useCallback((t: Trial) => {
    if (project.length && !project.includes(t.project_id ?? "none")) return false;
    if (category.length && !category.includes(t.category_id ?? "")) return false;
    if (plant.length && !plant.includes(t.plant_id ?? "none")) return false;
    if (person.length && !person.includes(personKey(t)) && !store.trialCollaborators.some((c) => c.trial_id === t.id && person.includes(personKey({ owner_id: c.user_id, intern_name: c.intern_name })))) return false;
    if (status.length && !status.includes(t.status)) return false;
    if (q) {
      const s = q.toLowerCase();
      const p = t.project_id ? store.projectById.get(t.project_id) : undefined;
      const pl = t.plant_id ? store.plantById.get(t.plant_id)?.name ?? "" : "";
      if (![t.trial_no ?? "", pl, t.mould, t.purpose, t.feedback, t.intern_name, p?.code ?? "", p?.name ?? "", ...(notes.get(t.id) ?? []).map((x) => x.body)].some((x) => x.toLowerCase().includes(s))) return false;
    }
    return true;
  }, [project, category, plant, person, status, q, store.projectById, store.plantById, store.trialCollaborators, notes]);
  /** Top-level rows: trials inside an MPT on screen are listed under it. An MPT shows when it or one of its trials matches. */
  const shown = useMemo(() => {
    const ids = new Set((rows ?? []).map((t) => t.id));
    return (rows ?? []).filter((t) => !(t.parent_id && ids.has(t.parent_id)) && (match(t) || (kidsOf.get(t.id) ?? []).some(match)));
  }, [rows, kidsOf, match]);
  const filtering = !!q || [project, category, plant, person, status].some((f) => f.length > 0);
  /** Everyone responsible for or collaborating on a trial on screen (interns on a shared login one by one), for the person filter. */
  const people = useMemo(() => {
    const m = new Map<string, string>();
    const add = (t: Pick<Trial, "owner_id" | "intern_name">) => {
      if (!t.owner_id) return;
      const o = store.profileById.get(t.owner_id);
      m.set(personKey(t), t.intern_name ? `${t.intern_name} (Intern)` : o?.full_name ?? "Former member");
    };
    const onScreen = [...(rows ?? []), ...[...kidsOf.values()].flat()];
    const ids = new Set(onScreen.map((t) => t.id));
    for (const t of onScreen) add(t);
    for (const c of store.trialCollaborators) if (ids.has(c.trial_id)) add({ owner_id: c.user_id, intern_name: c.intern_name });
    // keep the chosen person in the list when moving to a month where they have no trials
    for (const k of person) {
      if (k === "none" || m.has(k)) continue;
      const [id, intern] = k.split("|");
      m.set(k, intern ? `${intern} (Intern)` : store.profileById.get(id)?.full_name ?? "Former member");
    }
    return [...m].sort((a, b) => a[1].localeCompare(b[1]));
  }, [rows, kidsOf, person, store.profileById, store.trialCollaborators]);
  const toggle = (id: string) => setExpanded((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const counts = useMemo(() => {
    const r = (rows ?? []).filter((t) => !carried.has(t.id));
    return {
      total: r.length,
      planned: r.filter((t) => t.status === "planned").length,
      done: r.filter((t) => t.status === "done").length,
      late: r.filter((t) => isLate(t) || isOverdue(t)).length,
      other: r.filter((t) => t.status === "postponed" || t.status === "cancelled").length,
      carried: carried.size,
    };
  }, [rows, carried]);

  async function exportMonth() {
    const { default: writeExcelFile } = await import("write-excel-file/browser");
    const h = (v: string) => ({ value: v, fontWeight: "bold" as const });
    const s = (v: string | null | undefined) => (v ? { value: v, type: String } : null);
    const d = (v: string | null) => (v ? { value: parseISO(v), type: Date, format: "yyyy-mm-dd" } : null);
    const data = [
      ["Trial No", "Category", "Plant", "In MPT", "Request date", "Planned date", "Actual date", "Product", "Purpose", "Project", "Responsible", "Status", "Result", "Late (days)", "Document links", "Feedback"].map(h),
      // only the trials that match the filters on screen (all of them when nothing is filtered)
      ...[...new Map(shown.flatMap((t) => [t, ...(kidsOf.get(t.id) ?? [])]).filter(match).map((t) => [t.id, t])).values()].map((t) => {
        const c = t.category_id ? store.categoryById.get(t.category_id) : undefined;
        const p = t.project_id ? store.projectById.get(t.project_id) : undefined;
        const late = isLate(t) ? lateDays(t) : 0;
        return [
          s(t.trial_no), s(c ? `${categoryCode(c)} · ${c.name}` : ""), s(t.plant_id ? store.plantById.get(t.plant_id)?.name : ""), s(t.parent_id ? (rows?.find((x) => x.id === t.parent_id) ?? parents.get(t.parent_id))?.trial_no : ""), d(t.request_date), d(t.planned_date), d(t.actual_date), s(t.mould), s(t.purpose), s(p ? `${p.code} · ${p.name}` : ""),
          s(t.owner_id ? (t.intern_name ? `${t.intern_name} (${store.profileById.get(t.owner_id)?.full_name ?? "Intern"})` : store.profileById.get(t.owner_id)?.full_name) : ""), s(STATUS_LABEL[t.status]),
          s(t.result ? TRIAL_RESULT_LABEL[t.result] : ""),
          late ? { value: late, type: Number } : null,
          s([t.doc_url, ...(docs.get(t.id) ?? []).map((l) => (l.label ? `${l.label}: ${l.url}` : l.url))].filter(Boolean).join("\n")),
          s([t.feedback, ...(notes.get(t.id) ?? []).map((x) => `${store.profileById.get(x.author_id ?? "")?.full_name ?? "Someone"} (${format(parseISO(x.created_at), "d MMM yyyy")}): ${x.body}`)].filter(Boolean).join("\n\n")),
        ];
      }),
    ];
    await writeExcelFile([{ data, sheet: format(month, "MMM yyyy"), columns: [13, 22, 12, 13, 12, 12, 12, 20, 36, 30, 20, 11, 16, 10, 40, 60].map((width) => ({ width })) }] as never)
      .toFile(`R&D trials ${format(month, "yyyy-MM")}${filtering ? " (filtered)" : ""}.xlsx`);
  }

  const allTrials = new Map([...(rows ?? []), ...[...kidsOf.values()].flat()].map((t) => [t.id, t]));
  if (!store.ready) return <Spinner />;
  const projects = [...store.projects].sort((a, b) => a.code.localeCompare(b.code));
  const onlyStatus = (s: TrialStatus) => status.length === 1 && status[0] === s;

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader icon={<FlaskConical />} title="R&D Trials" subtitle="Product trials by month: when they were requested and planned, when they ran, and what came out of them."
        actions={<>
          {view === "list" && <>
          <div className="flex items-center rounded-lg bg-white ring-1 ring-line shadow-card">
            <button aria-label="Previous month" className="p-2 text-slate-500 hover:text-ink" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft className="size-4" /></button>
            <div className="w-[9.5rem]"><DateInput mode="month" variant="bare" required aria-label="Month" value={format(month, "yyyy-MM")}
              onChange={(e) => e.target.value && setMonth(startOfMonth(parseISO(`${e.target.value}-01`)))}
              className="justify-center gap-1.5 py-2 text-center text-sm font-semibold text-ink outline-none [&>span]:flex-none" /></div>
            <button aria-label="Next month" className="p-2 text-slate-500 hover:text-ink" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight className="size-4" /></button>
          </div>
          <Button icon={<Download className="size-4" />} onClick={exportMonth} disabled={!shown.length}
            title={filtering ? "Exports only the trials that match the filters" : "Exports all trials in this month"}>Excel</Button>
          </>}
          {me?.role === "admin" && <Button icon={<Share2 className="size-4" />} onClick={() => setSharing(true)} title="View-only links for people outside the app">Share</Button>}
          {canAddTrial(me) && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>New trial</Button>}
        </>} />

      <div className="mb-4">
        <Tabs value={view} onChange={setView} tabs={[{ id: "list", label: "Trials", icon: <FlaskConical /> }, { id: "sheets", label: "Trial sheets", icon: <ClipboardList /> }]} />
      </div>

      {view === "sheets" ? (
        <TrialSheetsList reloadKey={sheetsKey} onOpenSheet={setSheet} onOpenTrial={setOpenId} />
      ) : <>
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat icon={<FlaskConical />} label="Trials this month" value={counts.total} />
        <Stat icon={<CalendarClock />} label="Planned" value={counts.planned} onClick={() => setStatus(onlyStatus("planned") ? [] : ["planned"])} active={onlyStatus("planned")} />
        <Stat icon={<CheckCircle2 />} label="Done" value={counts.done} onClick={() => setStatus(onlyStatus("done") ? [] : ["done"])} active={onlyStatus("done")} />
        <Stat icon={<AlertTriangle />} label="Late or overdue" value={counts.late + counts.carried} tone={counts.late + counts.carried ? "danger" : undefined} />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5">
          <div className="relative min-w-48 flex-1 sm:max-w-72">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" />
            <Input aria-label="Search trials" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search product, purpose, feedback…" className="pl-8" />
          </div>
          <FilterBar inline active={[category, plant, person, project, status].filter((f) => f.length > 0).length}>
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
            options={(Object.keys(STATUS_LABEL) as TrialStatus[]).map((s) => ({ value: s, label: STATUS_LABEL[s] }))} />
          {filtering && <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={() => { setQ(""); setProject([]); setCategory([]); setPlant([]); setPerson([]); setStatus([]); }}>Clear</Button>}
          </FilterBar>
        </div>

        {rows === null ? <Spinner /> : shown.length === 0 ? (
          <div className="p-4">
            <EmptyState icon={<FlaskConical className="size-8" />}
              title={rows.length ? "No trials match these filters" : `No trials for ${format(month, "MMMM yyyy")}`}
              text={rows.length ? undefined : "Log a trial when it's requested. Add the planned date when you know it, and the actual date, document and feedback after it runs."}
              action={!rows.length && canAddTrial(me) ? <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>New trial</Button> : undefined} />
          </div>
        ) : (
          <div className="overflow-x-auto scroll-thin">
            <table className="w-full min-w-[1080px] text-sm">
              <thead className="bg-slate-50 text-left text-xs text-slate-500">
                <tr>
                  <th className="px-4 py-2 font-medium">Requested</th>
                  <th className="px-2 py-2 font-medium">Planned</th>
                  <th className="px-2 py-2 font-medium">Actual</th>
                  <th className="px-2 py-2 font-medium">Product</th>
                  <th className="px-2 py-2 font-medium">Purpose</th>
                  <th className="px-2 py-2 font-medium">Project</th>
                  <th className="px-2 py-2 font-medium">Responsible</th>
                  <th className="px-2 py-2 font-medium">Status</th>
                  <th className="px-2 py-2 font-medium">Trial form</th>
                  <th className="px-2 py-2 font-medium">Feedback</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line-soft">
                {shown.map((t) => {
                  const kids = kidsOf.get(t.id) ?? [];
                  // while filtering, open MPTs whose trials match so the match is visible
                  const open = t.is_mpt && kids.length > 0 && (expanded.has(t.id) || (filtering && !match(t)));
                  const row = (x: Trial, child?: boolean) => (
                    <TrialRow key={x.id} t={x} carried={carried.has(x.id)} notes={notes.get(x.id) ?? []} sign={signs.get(x.id)} child={child}
                      kids={child ? undefined : kids.length} open={open} onToggle={() => toggle(t.id)}
                      parent={!child && x.parent_id ? parents.get(x.parent_id) : undefined}
                      onOpen={() => setOpenId(x.id)} onDated={() => { load(); store.refresh(); }} onForm={() => setFormId(x.id)} onMove={() => setMoving(x)} />
                  );
                  return [row(t), ...(open ? kids.map((x) => row(x, true)) : [])];
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      </>}

      {sharing && (
        <Modal open wide onClose={() => setSharing(false)} title="Share trials"
          footer={<Button onClick={() => setSharing(false)}>Done</Button>}>
          <TrialShares />
        </Modal>
      )}

      {adding && (
        <TrialForm trial={null} month={month} moulds={moulds} internNames={(rows ?? []).map((t) => t.intern_name)}
          onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); load(); reloadSheets(); store.refresh(); setOpenId(id); }} />
      )}
      {moving && <MoveTrial t={moving} onClose={() => setMoving(null)} onDone={() => { setMoving(null); load(); store.refresh(); }} />}
      {formId && allTrials.get(formId) && (
        <TrialSheet trial={allTrials.get(formId)!} onClose={() => setFormId(null)} onSaved={() => load()} />
      )}
      {sheet && <TrialSheet trial={sheet} onClose={() => { setSheet(null); reloadSheets(); }} onSaved={() => { load(); reloadSheets(); }} />}
      {openId && (
        <TrialDetail key={openId} trialId={openId} month={month} moulds={moulds} internNames={(rows ?? []).map((t) => t.intern_name)}
          onClose={() => setOpenId(null)} onChanged={() => { load(); reloadSheets(); store.refresh(); }} />
      )}
    </div>
  );
}


function TrialRow({ t, carried, notes, sign, child, kids, open, onToggle, parent, onOpen, onDated, onForm, onMove }: {
  t: Trial; carried: boolean; notes: TrialNote[]; sign?: { asked: number; signed: number; failed: number };
  /** A trial listed under its MPT. */
  child?: boolean;
  /** For an MPT: how many trials it has, whether they're showing, and the button that shows them. */
  kids?: number; open?: boolean; onToggle?: () => void;
  /** The MPT of a trial whose MPT isn't on screen. */
  parent?: Pick<Trial, "trial_no" | "mould" | "purpose">;
  onOpen: () => void; onDated: () => void; onForm: () => void; onMove: () => void;
}) {
  const { me } = useAuth();
  const store = useStore();
  const p = t.project_id ? store.projectById.get(t.project_id) : undefined;
  const owner = t.owner_id ? store.profileById.get(t.owner_id) : undefined;
  const late = isLate(t);
  const overdue = isOverdue(t);
  const links = store.taskTrials.filter((l) => l.trial_id === t.id);
  const plantName = t.plant_id ? store.plantById.get(t.plant_id)?.name : "";
  const nCollabs = store.trialCollaborators.filter((c) => c.trial_id === t.id).length;
  return (
    <tr className={cx("cursor-pointer align-top", carried ? "bg-red-50 hover:bg-red-100/70 [&>td:first-child]:border-l-4 [&>td:first-child]:border-red-500" : child ? "bg-slate-50/70 hover:bg-slate-100/70" : "hover:bg-slate-50")} onClick={onOpen}>
      <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">{fmtDate(t.request_date, "d MMM")}</td>
      <td className="whitespace-nowrap px-2 py-2.5 font-medium text-ink">{canEditTrial(me, t, store.trialCollaborators) && t.status !== "done"
          ? <PlannedDate t={t} onSaved={onDated} />
          : t.planned_date ? fmtDate(t.planned_date, "d MMM") : <span className="font-normal text-slate-400">Not set</span>}
        {(overdue || carried) && <span className="block text-[11px] font-semibold text-red-600">{carried ? `Not done, from ${fmtDate(t.planned_date!, "MMM")}` : "Not run yet"}</span>}
        {carried && canEditTrial(me, t, store.trialCollaborators) && (
          <button type="button" onClick={(e) => { e.stopPropagation(); onMove(); }}
            className="mt-1 flex items-center gap-1 rounded-md bg-white px-1.5 py-0.5 text-[11px] font-semibold text-red-700 ring-1 ring-red-300 hover:bg-red-100">
            <CalendarClock className="size-3" /> Reschedule
          </button>
        )}</td>
      <td className="whitespace-nowrap px-2 py-2.5 text-slate-700">{t.actual_date ? fmtDate(t.actual_date, "d MMM") : <span className="text-slate-300">–</span>}
        {late && <span className="block text-[11px] font-semibold text-amber-700">{lateDays(t)} days late</span>}</td>
      <td className={cx("max-w-52 px-2 py-2.5 font-medium text-ink", child && "pl-6")}>
        <div className={cx(child && "border-l-2 border-brand-200 pl-2.5")}>
          <span className="block whitespace-nowrap font-mono text-[11px] font-normal text-slate-500">{t.trial_no}{plantName && <span className="font-sans"> · {plantName}</span>}</span>
          <span className="line-clamp-2">{t.mould || <span className="text-slate-300">–</span>}</span>
          {t.is_mpt && (kids ? (
            <button type="button" onClick={(e) => { e.stopPropagation(); onToggle?.(); }} aria-expanded={open}
              className="mt-1 flex items-center gap-1 rounded-md bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-brand-700 ring-1 ring-brand-200 hover:bg-brand-100">
              {open ? <ChevronDown className="size-3" /> : <ChevronRight className="size-3" />}<Layers className="size-3" /> MPT · {kids} trial{kids > 1 ? "s" : ""}
            </button>
          ) : <span className="mt-1 flex w-fit items-center gap-1 rounded-md bg-brand-50 px-1.5 py-0.5 text-[11px] font-semibold text-brand-700"><Layers className="size-3" /> MPT</span>)}
          {parent && <span className="mt-1 block text-[11px] font-normal text-slate-500">Part of MPT <span className="font-mono">{parent.trial_no}</span></span>}
        </div>
      </td>
      <td className="max-w-64 px-2 py-2.5 text-slate-700"><span className="line-clamp-2">{t.purpose}</span>
        {links.map((l) => {
          const task = store.taskById.get(l.task_id);
          if (!task) return null;
          return (
            <Link key={l.task_id} to={taskHref(task)} onClick={(e) => e.stopPropagation()}
              className="mt-1 flex max-w-full items-center gap-1 text-xs font-medium text-slate-500 hover:text-brand-600">
              {l.kind === "predecessor" ? <Lock className="size-3 shrink-0" /> : <ListTree className="size-3 shrink-0" />}
              <span className="truncate">{l.kind === "predecessor" ? "Before" : "Subtask of"} "{task.title}"</span>
            </Link>
          );
        })}</td>
      <td className="max-w-44 px-2 py-2.5 text-slate-600">{p ? <span className="line-clamp-2"><span className="font-mono text-xs">{p.code}</span> {p.name}</span> : <span className="text-slate-300">–</span>}</td>
      <td className="px-2 py-2.5">{owner ? <span className="flex items-center gap-1.5 whitespace-nowrap text-slate-700" title={t.intern_name ? `${t.intern_name} (${owner.full_name})` : owner.full_name}><Avatar person={owner} size={20} />{t.intern_name || owner.full_name.split(" ")[0]}
        {owner.role === "intern" && <span className="rounded-full bg-sky-500/10 px-1.5 text-[10px] font-semibold text-sky-600 ring-1 ring-sky-500/30">Intern</span>}
        {nCollabs > 0 && <span className="text-xs text-slate-500" title={`${nCollabs} collaborator${nCollabs > 1 ? "s" : ""}`}>+{nCollabs}</span>}</span> : <span className="text-slate-300">–</span>}</td>
      <td className="whitespace-nowrap px-2 py-2.5">
        {canEditTrial(me, t, store.trialCollaborators)
          ? <StatusMenu t={t} onSaved={onDated} />
          : <span className={cx("inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ring-1", STATUS_STYLE[t.status])}>{STATUS_LABEL[t.status]}</span>}
        {t.result && <span className={cx("mt-1 flex w-fit rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1", TRIAL_RESULT_STYLE[t.result])}>{TRIAL_RESULT_LABEL[t.result]}</span>}
      </td>
      <td className="px-2 py-2.5" onClick={(e) => e.stopPropagation()}><FormCell t={t} sign={sign} onOpen={onForm} /></td>
      <td className="max-w-72 px-2 py-2.5 text-slate-600"><LatestFeedback t={t} notes={notes} /></td>
    </tr>
  );
}

/** The trial's form: which one, how far it is filled in, and its signatures. Opens the form. */
function FormCell({ t, sign, onOpen }: { t: Trial; sign?: { asked: number; signed: number; failed: number }; onOpen: () => void }) {
  const name = formTitle(t);
  if (!name) return <span className="text-slate-300">–</span>;
  const p = formProgress(t);
  return (
    <button type="button" onClick={onOpen} title="Open the trial form" className="group flex max-w-44 flex-col items-start text-left">
      <span className="flex items-center gap-1 font-medium text-brand-600 group-hover:underline">
        <ClipboardList className="size-3.5 shrink-0" /><span className="truncate">{t.is_mpt ? "MPT sheet" : name.replace(" (Trial Requisition)", "")}</span>
      </span>
      {sign?.asked
        ? <span className={cx("mt-0.5 flex items-center gap-1 text-[11px]", sign.failed ? "font-semibold text-red-600" : sign.signed === sign.asked ? "font-semibold text-emerald-600" : "text-slate-500")}>
            <PenLine className="size-3" />{sign.signed} of {sign.asked} signed{sign.failed ? ` · ${sign.failed} Failed` : ""}
          </span>
        : p && <span className="mt-0.5 text-[11px] text-slate-500">{p.filled ? `${p.filled} of ${p.total} filled in` : "Not filled in yet"}</span>}
    </button>
  );
}

/** The planned date, set or changed right in the list with the calendar. */
function PlannedDate({ t, onSaved }: { t: Trial; onSaved: () => void }) {
  const toast = useToast();
  const weekendOk = useWeekendCheck();
  const [busy, setBusy] = useState(false);
  async function save(v: string) {
    if (v && t.request_date && v < t.request_date) { toast.error("The planned date can't be before the request date."); return; }
    if (!v && t.actual_date) { toast.error("This trial has an actual date, so it needs a planned date."); return; }
    if (v && !(await weekendOk(v, "The planned date"))) return;
    setBusy(true);
    const r = await supabase.from("trials").update({ planned_date: v || null }).eq("id", t.id).select("id");
    setBusy(false);
    if (r.error) { toast.error(errorText(r.error)); return; }
    if (!r.data?.length) { toast.error("You can't change this trial."); return; }
    toast.success(v ? `${t.trial_no} planned for ${format(parseISO(v), "d MMM")}` : `${t.trial_no}: planned date cleared`);
    onSaved();
  }
  return (
    <div onClick={(e) => e.stopPropagation()} className="-mx-1.5 w-fit">
      <DateInput variant="bare" aria-label="Planned date" placeholder="Not set" labelFormat="d MMM" disabled={busy}
        title={t.planned_date ? "Change the planned date" : "Set the planned date"}
        min={t.request_date || undefined} value={t.planned_date ?? ""} onChange={(e) => save(e.target.value)}
        className={cx("rounded-md px-1.5 py-0.5 hover:bg-slate-100", !t.planned_date && "font-normal")} />
    </div>
  );
}

/** The status pill opens a short list to change the status right in the row. */
function StatusMenu({ t, onSaved }: { t: Trial; onSaved: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({});
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!btn.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    window.addEventListener("scroll", close, true); window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close);
    };
  }, [open]);
  function toggle() {
    if (open) { setOpen(false); return; }
    const r = btn.current!.getBoundingClientRect();
    const h = 5 * 36 + 8;
    setPos(window.innerHeight - r.bottom < h + 8 ? { left: r.left, bottom: window.innerHeight - r.top + 4 } : { left: r.left, top: r.bottom + 4 });
    setOpen(true);
  }
  async function pick(s: TrialStatus) {
    setOpen(false);
    if (s === t.status) return;
    const today = format(new Date(), "yyyy-MM-dd");
    // the actual date goes with Done: set it when done, clear it when the trial is reopened
    const row: Partial<Trial> = s === "done"
      ? { status: s, actual_date: t.actual_date ?? today, planned_date: t.planned_date ?? t.actual_date ?? today }
      : { status: s, actual_date: null };
    setBusy(true);
    const r = await supabase.from("trials").update(row).eq("id", t.id).select("id");
    setBusy(false);
    if (r.error) { toast.error(errorText(r.error)); return; }
    if (!r.data?.length) { toast.error("You can't change this trial."); return; }
    toast.success(`${t.trial_no} is now ${STATUS_LABEL[s].toLowerCase()}`);
    onSaved();
  }
  return (
    <>
      <button ref={btn} type="button" disabled={busy} onClick={(e) => { e.stopPropagation(); toggle(); }}
        aria-haspopup="menu" aria-expanded={open} title="Change the status"
        className={cx("inline-flex items-center gap-0.5 rounded-full py-0.5 pl-2 pr-1 text-xs font-semibold ring-1 hover:brightness-95 disabled:opacity-60", STATUS_STYLE[t.status])}>
        {STATUS_LABEL[t.status]}<ChevronDown className="size-3 opacity-70" />
      </button>
      {open && (
        <div ref={menu} role="menu" style={{ position: "fixed", ...pos }} onClick={(e) => e.stopPropagation()}
          className="anim-pop z-[100] w-40 rounded-xl bg-white p-1 shadow-pop ring-1 ring-line">
          {(Object.keys(STATUS_LABEL) as TrialStatus[]).map((s) => (
            <button key={s} type="button" role="menuitem" onClick={() => pick(s)}
              className={cx("flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-slate-100", s === t.status ? "font-semibold text-ink" : "text-slate-700")}>
              <span className={cx("size-2 rounded-full", STATUS_DOT[s])} />
              <span className="flex-1">{STATUS_LABEL[s]}</span>
              {s === t.status && <Check className="size-4 text-brand-600" />}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/** The newest feedback note (or the one typed in the form, for older trials). */
function LatestFeedback({ t, notes }: { t: Trial; notes: TrialNote[] }) {
  const store = useStore();
  const last = notes[notes.length - 1];
  const count = notes.length + (t.feedback ? 1 : 0);
  if (!count) return null;
  return (
    <>
      <span className="line-clamp-2 whitespace-pre-wrap">{last ? last.body : t.feedback}</span>
      <span className="mt-0.5 flex items-center gap-1 text-[11px] text-slate-400">
        {last && <>{store.profileById.get(last.author_id ?? "")?.full_name.split(" ")[0] ?? "Someone"} · {fmtDate(last.created_at, "d MMM")}</>}
        {count > 1 && <> · {count} notes</>}
      </span>
    </>
  );
}

/** Move a trial left over from an earlier month to a day in this month. */
function MoveTrial({ t, onClose, onDone }: { t: Trial; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const now = new Date();
  const min = format(startOfMonth(now), "yyyy-MM-dd");
  const max = format(endOfMonth(now), "yyyy-MM-dd");
  const [date, setDate] = useState(format(now, "yyyy-MM-dd"));
  const [busy, setBusy] = useState(false);
  async function save() {
    if (date < min || date > max) { toast.error(`Pick a day in ${format(now, "MMMM")}.`); return; }
    setBusy(true);
    const r = await supabase.from("trials").update({ planned_date: date, status: "planned" }).eq("id", t.id).select("id");
    setBusy(false);
    if (r.error) { toast.error(errorText(r.error)); return; }
    if (!r.data?.length) { toast.error("You can't change this trial."); return; }
    toast.success(`${t.trial_no} moved to ${format(parseISO(date), "d MMM")}`);
    onDone();
  }
  return (
    <Modal open onClose={onClose} title="Reschedule to this month"
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Reschedule</Button></>}>
      <p className="mb-3 text-sm text-slate-600">
        <span className="font-mono">{t.trial_no}</span> {t.mould || t.purpose} was planned for {fmtDate(t.planned_date!, "d MMM yyyy")} and hasn't been done. Pick its new date in {format(now, "MMMM")}.
      </p>
      <DateInput aria-label="New planned date" value={date} min={min} max={max} onChange={(e) => setDate(e.target.value)} className="w-48" />
    </Modal>
  );
}
