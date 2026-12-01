import { useCallback, useEffect, useMemo, useState } from "react";
import { addMonths, format, parseISO, startOfMonth, endOfMonth } from "date-fns";
import { ChevronLeft, ChevronRight, ClipboardList, Download, FlaskConical, PenLine, Plus, Search, X, CalendarClock, CheckCircle2, AlertTriangle, Lock, ListTree } from "lucide-react";
import { Link } from "react-router-dom";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
import { canContribute } from "../lib/perms";
import { fmtDate } from "../lib/format";
import { TRIAL_RESULT_LABEL, TRIAL_RESULT_STYLE, TRIAL_STATUS_LABEL, TRIAL_STATUS_STYLE } from "../lib/trials";
import type { Trial, TrialLink, TrialNote, TrialStatus } from "../lib/types";
import { Avatar, Button, Card, EmptyState, Input, Modal, PageHeader, Select, Spinner, cx } from "../components/ui";
import { useToast } from "../components/Toast";
import { errorText } from "../lib/supabase";
import { TrialForm, canEditTrial } from "../components/TrialForm";
import { TrialDetail } from "../components/TrialDetail";
import { TrialSheet } from "../components/TrialSheet";
import { formProgress, formTitle } from "../lib/trialForms";

export type { Trial, TrialStatus } from "../lib/types";

const STATUS_LABEL = TRIAL_STATUS_LABEL;
const STATUS_STYLE = TRIAL_STATUS_STYLE;

const isLate = (t: Trial) => !!t.actual_date && !!t.planned_date && t.actual_date > t.planned_date;
const isOverdue = (t: Trial) => t.status === "planned" && !!t.planned_date && t.planned_date < format(new Date(), "yyyy-MM-dd");
const lateDays = (t: Trial) => Math.round((parseISO(t.actual_date!).getTime() - parseISO(t.planned_date!).getTime()) / 86400000);

export default function Trials() {
  const store = useStore();
  const { me } = useAuth();
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [rows, setRows] = useState<Trial[] | null>(null);
  const [moulds, setMoulds] = useState<string[]>([]);
  const [q, setQ] = useState("");
  const [project, setProject] = useState("");
  const [status, setStatus] = useState<"" | TrialStatus>("");
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  /** Feedback notes and document links of the trials on screen, by trial. */
  const [notes, setNotes] = useState<Map<string, TrialNote[]>>(new Map());
  const [docs, setDocs] = useState<Map<string, TrialLink[]>>(new Map());
  /** Signatures asked for and given, by trial. */
  const [signs, setSigns] = useState<Map<string, { asked: number; signed: number; failed: number }>>(new Map());
  const [formId, setFormId] = useState<string | null>(null);
  /** Trials planned in an earlier month and still not done: shown first, in red, in the current month. */
  const [carried, setCarried] = useState<Set<string>>(new Set());
  const [moving, setMoving] = useState<Trial | null>(null);

  const load = useCallback(async () => {
    const from = format(startOfMonth(month), "yyyy-MM-dd");
    const to = format(endOfMonth(month), "yyyy-MM-dd");
    const thisMonth = format(startOfMonth(new Date()), "yyyy-MM-dd") === from;
    const [{ data }, { data: m }, { data: old }] = await Promise.all([
      supabase.from("trials").select("*").gte("list_date", from).lte("list_date", to).order("list_date").order("created_at"),
      supabase.from("trials").select("mould").neq("mould", "").limit(1000),
      thisMonth
        ? supabase.from("trials").select("*").in("status", ["planned", "postponed"]).lt("planned_date", from).order("planned_date").order("created_at")
        : Promise.resolve({ data: [] }),
    ]);
    const older = (old ?? []) as Trial[];
    setCarried(new Set(older.map((t) => t.id)));
    const list = [...older, ...((data ?? []) as Trial[])];
    const ids = list.map((t) => t.id);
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
    setRows(list);
    setMoulds([...new Set((m ?? []).map((r) => r.mould as string))].sort((a, b) => a.localeCompare(b)));
  }, [month]);
  useEffect(() => { setRows(null); load(); }, [load]);

  const shown = useMemo(() => (rows ?? []).filter((t) => {
    if (project && (project === "none" ? t.project_id : t.project_id !== project)) return false;
    if (status && t.status !== status) return false;
    if (q) {
      const s = q.toLowerCase();
      const p = t.project_id ? store.projectById.get(t.project_id) : undefined;
      if (![t.trial_no ?? "", t.mould, t.purpose, t.feedback, t.intern_name, p?.code ?? "", p?.name ?? "", ...(notes.get(t.id) ?? []).map((x) => x.body)].some((x) => x.toLowerCase().includes(s))) return false;
    }
    return true;
  }), [rows, project, status, q, store.projectById, notes]);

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
      ["Trial No", "Request date", "Planned date", "Actual date", "Product", "Purpose", "Project", "Responsible", "Status", "Result", "Late (days)", "Document links", "Feedback"].map(h),
      ...shown.map((t) => {
        const p = t.project_id ? store.projectById.get(t.project_id) : undefined;
        const late = isLate(t) ? lateDays(t) : 0;
        return [
          s(t.trial_no), d(t.request_date), d(t.planned_date), d(t.actual_date), s(t.mould), s(t.purpose), s(p ? `${p.code} · ${p.name}` : ""),
          s(t.owner_id ? (t.intern_name ? `${t.intern_name} (${store.profileById.get(t.owner_id)?.full_name ?? "Intern"})` : store.profileById.get(t.owner_id)?.full_name) : ""), s(STATUS_LABEL[t.status]),
          s(t.result ? TRIAL_RESULT_LABEL[t.result] : ""),
          late ? { value: late, type: Number } : null,
          s([t.doc_url, ...(docs.get(t.id) ?? []).map((l) => (l.label ? `${l.label}: ${l.url}` : l.url))].filter(Boolean).join("\n")),
          s([t.feedback, ...(notes.get(t.id) ?? []).map((x) => `${store.profileById.get(x.author_id ?? "")?.full_name ?? "Someone"} (${format(parseISO(x.created_at), "d MMM yyyy")}): ${x.body}`)].filter(Boolean).join("\n\n")),
        ];
      }),
    ];
    await writeExcelFile([{ data, sheet: format(month, "MMM yyyy"), columns: [12, 12, 12, 20, 36, 30, 20, 11, 16, 10, 40, 60].map((width) => ({ width })) }] as never)
      .toFile(`R&D trials ${format(month, "yyyy-MM")}.xlsx`);
  }

  if (!store.ready) return <Spinner />;
  const projects = [...store.projects].sort((a, b) => a.code.localeCompare(b.code));

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader icon={<FlaskConical />} title="R&D Trials" subtitle="Product trials by month: when they were requested and planned, when they ran, and what came out of them."
        actions={<>
          <div className="flex items-center rounded-lg bg-white ring-1 ring-line shadow-card">
            <button aria-label="Previous month" className="p-2 text-slate-500 hover:text-ink" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft className="size-4" /></button>
            <input type="month" aria-label="Month" value={format(month, "yyyy-MM")}
              onChange={(e) => e.target.value && setMonth(startOfMonth(parseISO(`${e.target.value}-01`)))}
              className="w-[8.5rem] bg-transparent text-center text-sm font-semibold text-ink outline-none" />
            <button aria-label="Next month" className="p-2 text-slate-500 hover:text-ink" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight className="size-4" /></button>
          </div>
          <Button icon={<Download className="size-4" />} onClick={exportMonth} disabled={!shown.length}>Excel</Button>
          {canContribute(me) && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>New trial</Button>}
        </>} />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat icon={<FlaskConical />} tint="bg-brand-50 text-brand-600" label="Trials this month" value={counts.total} />
        <Stat icon={<CalendarClock />} tint="bg-sky-50 text-sky-600" label="Planned" value={counts.planned} tone="text-sky-700" onClick={() => setStatus(status === "planned" ? "" : "planned")} active={status === "planned"} />
        <Stat icon={<CheckCircle2 />} tint="bg-emerald-50 text-emerald-600" label="Done" value={counts.done} tone="text-emerald-700" onClick={() => setStatus(status === "done" ? "" : "done")} active={status === "done"} />
        <Stat icon={<AlertTriangle />} tint="bg-red-50 text-red-600" label="Late or overdue" value={counts.late + counts.carried} tone={counts.late + counts.carried ? "text-red-600" : undefined} />
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2.5">
          <div className="relative min-w-48 flex-1 sm:max-w-72">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" />
            <Input aria-label="Search trials" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search product, purpose, feedback…" className="pl-8" />
          </div>
          <Select aria-label="Project" value={project} onChange={(e) => setProject(e.target.value)} className="w-auto">
            <option value="">All projects</option>
            <option value="none">No project</option>
            {projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
          </Select>
          <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as "" | TrialStatus)} className="w-auto">
            <option value="">Any status</option>
            {(Object.keys(STATUS_LABEL) as TrialStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </Select>
          {(q || project || status) && <Button size="sm" variant="ghost" icon={<X className="size-4" />} onClick={() => { setQ(""); setProject(""); setStatus(""); }}>Clear</Button>}
        </div>

        {rows === null ? <Spinner /> : shown.length === 0 ? (
          <div className="p-4">
            <EmptyState icon={<FlaskConical className="size-8" />}
              title={rows.length ? "No trials match these filters" : `No trials for ${format(month, "MMMM yyyy")}`}
              text={rows.length ? undefined : "Log a trial when it's requested. Add the planned date when you know it, and the actual date, document and feedback after it runs."}
              action={!rows.length && canContribute(me) ? <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setAdding(true)}>New trial</Button> : undefined} />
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
                {shown.map((t) => <TrialRow key={t.id} t={t} carried={carried.has(t.id)} notes={notes.get(t.id) ?? []} sign={signs.get(t.id)} onOpen={() => setOpenId(t.id)} onForm={() => setFormId(t.id)} onMove={() => setMoving(t)} />)}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {adding && (
        <TrialForm trial={null} month={month} moulds={moulds} internNames={(rows ?? []).map((t) => t.intern_name)}
          onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); load(); store.refresh(); setOpenId(id); }} />
      )}
      {moving && <MoveTrial t={moving} onClose={() => setMoving(null)} onDone={() => { setMoving(null); load(); store.refresh(); }} />}
      {formId && rows?.find((t) => t.id === formId) && (
        <TrialSheet trial={rows.find((t) => t.id === formId)!} onClose={() => setFormId(null)} onSaved={() => load()} />
      )}
      {openId && (
        <TrialDetail key={openId} trialId={openId} month={month} moulds={moulds} internNames={(rows ?? []).map((t) => t.intern_name)}
          onClose={() => setOpenId(null)} onChanged={() => { load(); store.refresh(); }} />
      )}
    </div>
  );
}

function Stat({ icon, tint, label, value, tone, onClick, active }: { icon: React.ReactNode; tint: string; label: string; value: number; tone?: string; onClick?: () => void; active?: boolean }) {
  const C = onClick ? "button" : "div";
  return (
    <C onClick={onClick} className={cx("flex flex-col rounded-xl bg-white p-4 text-left shadow-card ring-1 ring-line", onClick && "hover:ring-slate-300", active && "ring-2 ring-brand-500")}>
      <span className="flex items-center gap-2.5 text-[13px] font-medium text-slate-600 max-sm:flex-col max-sm:items-start max-sm:gap-2"><span className={cx("grid size-8 shrink-0 place-items-center rounded-lg [&>svg]:size-4", tint)} aria-hidden>{icon}</span>{label}</span>
      <span className={cx("mt-3 text-2xl leading-none font-semibold tabular-nums text-ink", tone === "text-red-600" && tone)}>{value}</span>
    </C>
  );
}

function TrialRow({ t, carried, notes, sign, onOpen, onForm, onMove }: { t: Trial; carried: boolean; notes: TrialNote[]; sign?: { asked: number; signed: number; failed: number }; onOpen: () => void; onForm: () => void; onMove: () => void }) {
  const { me } = useAuth();
  const store = useStore();
  const p = t.project_id ? store.projectById.get(t.project_id) : undefined;
  const owner = t.owner_id ? store.profileById.get(t.owner_id) : undefined;
  const late = isLate(t);
  const overdue = isOverdue(t);
  const links = store.taskTrials.filter((l) => l.trial_id === t.id);
  return (
    <tr className={cx("cursor-pointer align-top", carried ? "bg-red-50 hover:bg-red-100/70 [&>td:first-child]:border-l-4 [&>td:first-child]:border-red-500" : "hover:bg-slate-50")} onClick={onOpen}>
      <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">{fmtDate(t.request_date, "d MMM")}</td>
      <td className="whitespace-nowrap px-2 py-2.5 font-medium text-ink">{t.planned_date ? fmtDate(t.planned_date, "d MMM") : <span className="font-normal text-slate-400">Not set</span>}
        {(overdue || carried) && <span className="block text-[11px] font-semibold text-red-600">{carried ? `Not done, from ${fmtDate(t.planned_date!, "MMM")}` : "Not run yet"}</span>}
        {carried && canEditTrial(me, t) && (
          <button type="button" onClick={(e) => { e.stopPropagation(); onMove(); }}
            className="mt-1 flex items-center gap-1 rounded-md bg-white px-1.5 py-0.5 text-[11px] font-semibold text-red-700 ring-1 ring-red-300 hover:bg-red-100">
            <CalendarClock className="size-3" /> Reschedule
          </button>
        )}</td>
      <td className="whitespace-nowrap px-2 py-2.5 text-slate-700">{t.actual_date ? fmtDate(t.actual_date, "d MMM") : <span className="text-slate-300">–</span>}
        {late && <span className="block text-[11px] font-semibold text-amber-700">{lateDays(t)} days late</span>}</td>
      <td className="max-w-44 px-2 py-2.5 font-medium text-ink"><span className="block font-mono text-[11px] font-normal text-slate-500">{t.trial_no}</span><span className="line-clamp-2">{t.mould || <span className="text-slate-300">–</span>}</span></td>
      <td className="max-w-64 px-2 py-2.5 text-slate-700"><span className="line-clamp-2">{t.purpose}</span>
        {links.map((l) => {
          const task = store.taskById.get(l.task_id);
          if (!task) return null;
          return (
            <Link key={l.task_id} to={`/projects/${task.project_id}?task=${task.id}`} onClick={(e) => e.stopPropagation()}
              className="mt-1 flex max-w-full items-center gap-1 text-xs font-medium text-slate-500 hover:text-brand-600">
              {l.kind === "predecessor" ? <Lock className="size-3 shrink-0" /> : <ListTree className="size-3 shrink-0" />}
              <span className="truncate">{l.kind === "predecessor" ? "Before" : "Subtask of"} "{task.title}"</span>
            </Link>
          );
        })}</td>
      <td className="max-w-44 px-2 py-2.5 text-slate-600">{p ? <span className="line-clamp-2"><span className="font-mono text-xs">{p.code}</span> {p.name}</span> : <span className="text-slate-300">–</span>}</td>
      <td className="px-2 py-2.5">{owner ? <span className="flex items-center gap-1.5 whitespace-nowrap text-slate-700" title={t.intern_name ? `${t.intern_name} (${owner.full_name})` : owner.full_name}><Avatar person={owner} size={20} />{t.intern_name || owner.full_name.split(" ")[0]}
        {owner.role === "intern" && <span className="rounded-full bg-sky-500/10 px-1.5 text-[10px] font-semibold text-sky-600 ring-1 ring-sky-500/30">Intern</span>}</span> : <span className="text-slate-300">–</span>}</td>
      <td className="whitespace-nowrap px-2 py-2.5">
        <span className={cx("inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ring-1", STATUS_STYLE[t.status])}>{STATUS_LABEL[t.status]}</span>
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
      <Input type="date" aria-label="New planned date" value={date} min={min} max={max} onChange={(e) => setDate(e.target.value)} className="w-48" />
    </Modal>
  );
}
