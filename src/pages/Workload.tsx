import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { addDays, addMonths, addWeeks, endOfDay, endOfMonth, format, isSameDay, isSameMonth, isSameWeek, isWeekend, parseISO, startOfMonth } from "date-fns";
import { ChevronLeft, ChevronRight, AlertTriangle, CalendarDays, FlaskConical, Info, X, Users } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { PRIORITIES, PRIORITY_LABEL, ROLES, ROLE_LABEL, TASK_STATUS_LABEL } from "../lib/format";
import { overlaps, taskWindow, today, weekRange, isOverdue, isoToday } from "../lib/metrics";
import { supabase } from "../lib/supabase";
import { trialName } from "../lib/trials";
import type { Priority, Role, Task, TaskStatus, Trial } from "../lib/types";
import { Avatar, Button, Card, Input, PageHeader, Select, Spinner, cx } from "../components/ui";
import { DueBadge } from "../components/TaskPanel";
import { TrialDetail } from "../components/TrialDetail";

type Unit = "week" | "month";
type CountAs = "both" | "owner" | "collab";
/** What counts as work: tasks and subtasks, R&D trials, or both. */
type Kinds = "all" | "tasks" | "trials";
/** One piece of open work in a cell: a task (or subtask), or a trial the person is responsible for. */
type Item = { kind: "task"; task: Task } | { kind: "trial"; trial: Trial };
interface Filters {
  unit: Unit; count: number; from: string; category: string; project: string; role: "" | Role; person: string;
  status: "" | TaskStatus; priority: "" | Priority; countAs: CountAs; kinds: Kinds; hideEmpty: boolean; days: boolean;
}
const OPEN_STATUSES: TaskStatus[] = ["todo", "in_progress", "review"];
const DEFAULTS: Filters = { unit: "week", count: 8, from: "", category: "", project: "", role: "", person: "", status: "", priority: "", countAs: "both", kinds: "all", hideEmpty: false, days: false };
const STORE_KEY = "i2l.workloadFilters";
function loadFilters(): Filters {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}"), from: "" }; } catch { return DEFAULTS; }
}

/** Planned and postponed trials are still to do; Done and Cancelled ones aren't work any more. */
const OPEN_TRIAL = new Set(["planned", "postponed"]);
/** A trial takes its planned day (or the day it was requested, until it is planned). A late one counts up to today. */
function trialWindow(t: Trial, now = today()) {
  const d = parseISO(t.planned_date ?? t.request_date);
  return { start: d, end: d < now ? now : d };
}
const trialLate = (t: Trial) => (t.planned_date ?? t.request_date) < isoToday();

export default function Workload() {
  const store = useStore();
  const { me } = useAuth();
  const [f, setF] = useState<Filters>(loadFilters);
  const set = <K extends keyof Filters>(k: K, v: Filters[K]) => setF((o) => {
    const n = { ...o, [k]: v, ...(k === "category" ? { project: "" } : {}) };
    try { localStorage.setItem(STORE_KEY, JSON.stringify(n)); } catch { /* ignore */ }
    return n;
  });
  // week: a column index, "none" for undated, or { day } for one day of the week shown by day
  const [trials, setTrials] = useState<Trial[]>([]);
  const [openTrial, setOpenTrial] = useState<Trial | null>(null);
  const loadTrials = useCallback(async () => {
    const { data } = await supabase.from("trials").select("*").in("status", [...OPEN_TRIAL]).limit(2000);
    setTrials((data ?? []) as Trial[]);
  }, []);
  useEffect(() => { loadTrials(); }, [loadTrials]);
  const [selected, setSelected] = useState<{ person: string; week: number | "none" | { day: number } } | null>(null);
  const threshold = Number(store.settings.overload_threshold) || 25;
  const ws = store.settings.week_starts_on;
  // the overload limit is per week; a month column allows about 4.3 weeks of it
  const limit = f.unit === "month" ? Math.round(threshold * 4.3) : threshold;
  // a day allows a fifth of the weekly limit (five working days)
  const dayLimit = Math.max(1, Math.round(threshold / 5));

  const fromDate = f.from ? parseISO(f.from) : today();
  const weeks = useMemo(() => Array.from({ length: f.count }, (_, i) => f.unit === "week"
    ? weekRange(addWeeks(fromDate, i), ws)
    : { start: startOfMonth(addMonths(fromDate, i)), end: endOfMonth(addMonths(fromDate, i)) }),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [f.from, f.unit, f.count, ws]);
  // the week that holds the From date, one column per day
  const days = useMemo(() => {
    if (!f.days) return [];
    const ws0 = weekRange(fromDate, ws).start;
    return Array.from({ length: 7 }, (_, i) => { const d = addDays(ws0, i); return { start: d, end: endOfDay(d) }; });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [f.from, f.days, ws]);
  const shift = (dir: number) => {
    const step = Math.max(1, Math.floor(f.count / 2)) * dir;
    const d = f.unit === "week" ? addWeeks(fromDate, step) : addMonths(fromDate, step);
    set("from", format(d, "yyyy-MM-dd"));
  };
  const people = useMemo(() => store.profiles.filter((p) => p.is_active && p.role !== "viewer"
    && (!f.role || p.role === f.role) && (!f.person || p.id === f.person)), [store.profiles, f.role, f.person]);
  const projects = useMemo(() => store.projects.filter((p) => !f.category || p.category_id === f.category)
    .sort((a, b) => a.code.localeCompare(b.code)), [store.projects, f.category]);

  const openTasks = useMemo(() => f.kinds === "trials" ? [] : store.tasks.filter((t) => {
    if (t.status === "done") return false;
    if (f.status && t.status !== f.status) return false;
    if (f.priority && t.priority !== f.priority) return false;
    if (f.project && t.project_id !== f.project) return false;
    if (f.category && store.projectById.get(t.project_id)?.category_id !== f.category) return false;
    return true;
  }), [store.tasks, store.projectById, f.kinds, f.status, f.priority, f.project, f.category]);
  // Trials have no status of the task kind, no priority and no collaborators, so those filters leave them out.
  const openTrials = useMemo(() => f.kinds === "tasks" || f.status || f.priority || f.countAs === "collab" ? [] : trials.filter((t) => {
    if (!t.owner_id || !OPEN_TRIAL.has(t.status)) return false;
    if (f.project && t.project_id !== f.project) return false;
    if (f.category && (!t.project_id || store.projectById.get(t.project_id)?.category_id !== f.category)) return false;
    return true;
  }), [trials, store.projectById, f.kinds, f.status, f.priority, f.countAs, f.project, f.category]);

  const grid = useMemo(() => {
    const rows = new Map<string, { weeks: Item[][]; days: Item[][]; none: Item[]; total: number; overdue: number }>();
    for (const p of people) rows.set(p.id, { weeks: weeks.map(() => []), days: days.map(() => []), none: [], total: 0, overdue: 0 });
    // A task counts for its owner and for each collaborator (unless filtered to one of them).
    const collabs = new Map<string, string[]>();
    for (const c of store.collaborators) collabs.set(c.task_id, [...(collabs.get(c.task_id) ?? []), c.user_id]);
    for (const t of openTasks) {
      const who = new Set([
        ...(f.countAs !== "collab" && t.owner_id ? [t.owner_id] : []),
        ...(f.countAs !== "owner" ? (collabs.get(t.id) ?? []).filter((id) => id !== t.owner_id) : []),
      ]);
      const item: Item = { kind: "task", task: t };
      for (const id of who) add(id, item, taskWindow(t), isOverdue(t));
    }
    // A trial counts for the person responsible for it, on its day.
    for (const t of openTrials) add(t.owner_id!, { kind: "trial", trial: t }, trialWindow(t), trialLate(t));
    function add(id: string, item: Item, w: { start: Date; end: Date } | null, late: boolean) {
      const row = rows.get(id);
      if (!row) return;
      row.total++;
      if (late) row.overdue++;
      if (!w) { row.none.push(item); return; }
      weeks.forEach((wk, i) => { if (overlaps(w, wk)) row.weeks[i].push(item); });
      days.forEach((d, i) => { if (overlaps(w, d)) row.days[i].push(item); });
    }
    return rows;
  }, [people, openTasks, openTrials, weeks, days, store.collaborators, f.countAs]);

  const sorted = useMemo(() => [...people]
    .filter((p) => !f.hideEmpty || (grid.get(p.id)?.total ?? 0) > 0)
    .sort((a, b) => (grid.get(b.id)?.weeks[0].length ?? 0) - (grid.get(a.id)?.weeks[0].length ?? 0) || a.full_name.localeCompare(b.full_name)), [people, grid, f.hideEmpty]);
  const active = (["category", "project", "role", "person", "status", "priority"] as const).filter((k) => f[k]).length
    + (f.countAs !== "both" ? 1 : 0) + (f.kinds !== "all" ? 1 : 0) + (f.hideEmpty ? 1 : 0);
  const clear = () => setF(() => { const n = { ...DEFAULTS, unit: f.unit, count: f.count, from: f.from }; try { localStorage.setItem(STORE_KEY, JSON.stringify(n)); } catch { /* ignore */ } return n; });
  const isCurrent = (d: Date) => f.unit === "week" ? isSameWeek(d, today(), { weekStartsOn: ws }) : isSameMonth(d, today());

  if (!store.ready) return <Spinner />;
  const overloaded = sorted.filter((p) => grid.get(p.id)!.weeks.some((w) => w.length > limit));
  const sw = selected?.week;
  const selTasks = selected ? (sw === "none" ? grid.get(selected.person)!.none
    : typeof sw === "object" ? grid.get(selected.person)!.days[sw.day] : grid.get(selected.person)!.weeks[sw as number]) : [];
  const isSel = (person: string, w: number | "none" | { day: number }) => selected?.person === person
    && (typeof w === "object" ? typeof selected.week === "object" && selected.week.day === w.day : selected.week === w);
  const toggleSel = (person: string, w: number | "none" | { day: number }) => setSelected(isSel(person, w) ? null : { person, week: w });
  const selPerson = selected ? store.profileById.get(selected.person) : undefined;

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader icon={<Users />} title="Workload" subtitle={<>Open tasks, subtasks and R&D trials per person per {f.unit}. More than <b className="font-medium text-ink">{threshold}</b> in a week counts as overloaded{me?.role === "admin" ? <> · <Link to="/admin?tab=settings" className="font-medium text-cta hover:underline">Change limit</Link></> : null}</>}
        actions={
          <div className="flex items-center gap-2">
          <button aria-pressed={f.days} onClick={() => set("days", !f.days)} title={f.days ? "Hide the days of this week" : "Show this week day by day"}
            className={cx("flex h-9 items-center gap-1.5 rounded-lg px-3 text-[13px] font-semibold shadow-card ring-1 transition-colors",
              f.days ? "bg-brand-50 text-cta ring-brand-200" : "bg-white text-slate-600 ring-line hover:text-ink")}>
            <CalendarDays className="size-4" /><span className="max-sm:sr-only">Days</span>
          </button>
          <div className="flex h-9 items-center rounded-lg bg-white shadow-card ring-1 ring-line">
            <button aria-label="Earlier" className="p-2 text-slate-500 hover:text-ink" onClick={() => shift(-1)}><ChevronLeft className="size-4" /></button>
            <button className="px-2 text-[13px] font-semibold" onClick={() => set("from", "")}>{f.unit === "week" ? "This week" : "This month"}</button>
            <button aria-label="Later" className="p-2 text-slate-500 hover:text-ink" onClick={() => shift(1)}><ChevronRight className="size-4" /></button>
          </div>
          </div>
        } />

      <Card className="mb-4 px-4 py-3">
        <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <Filter label="From">
            <Input type="date" aria-label="From" value={f.from || format(weeks[0].start, "yyyy-MM-dd")} onChange={(e) => set("from", e.target.value)} />
          </Filter>
          <Filter label="Show">
            <Select aria-label="Show" value={`${f.count}-${f.unit}`} onChange={(e) => { const [n, u] = e.target.value.split("-"); setF((o) => { const v = { ...o, count: Number(n), unit: u as Unit }; try { localStorage.setItem(STORE_KEY, JSON.stringify(v)); } catch { /* ignore */ } return v; }); }}>
              <option value="4-week">4 weeks</option>
              <option value="8-week">8 weeks</option>
              <option value="12-week">12 weeks</option>
              <option value="26-week">26 weeks</option>
              <option value="3-month">3 months</option>
              <option value="6-month">6 months</option>
              <option value="12-month">12 months</option>
            </Select>
          </Filter>
          <Filter label="Category">
            <Select aria-label="Category" value={f.category} onChange={(e) => set("category", e.target.value)}>
              <option value="">All categories</option>
              {store.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </Select>
          </Filter>
          <Filter label="Project">
            <Select aria-label="Project" value={f.project} onChange={(e) => set("project", e.target.value)}>
              <option value="">All projects</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
            </Select>
          </Filter>
          <Filter label="Role">
            <Select aria-label="Role" value={f.role} onChange={(e) => set("role", e.target.value as "" | Role)}>
              <option value="">All roles</option>
              {ROLES.filter((r) => r !== "viewer").map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </Select>
          </Filter>
          <Filter label="Person">
            <Select aria-label="Person" value={f.person} onChange={(e) => set("person", e.target.value)}>
              <option value="">Everyone</option>
              {store.profiles.filter((p) => p.is_active && p.role !== "viewer").map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}
            </Select>
          </Filter>
          <Filter label="Work">
            <Select aria-label="Work" value={f.kinds} onChange={(e) => set("kinds", e.target.value as Kinds)}>
              <option value="all">All work</option>
              <option value="tasks">Tasks &amp; subtasks</option>
              <option value="trials">Trials only</option>
            </Select>
          </Filter>
          <Filter label="Task status">
            <Select aria-label="Task status" value={f.status} onChange={(e) => set("status", e.target.value as "" | TaskStatus)}>
              <option value="">All open tasks</option>
              {OPEN_STATUSES.map((st) => <option key={st} value={st}>{TASK_STATUS_LABEL[st]}</option>)}
            </Select>
          </Filter>
          <Filter label="Priority">
            <Select aria-label="Priority" value={f.priority} onChange={(e) => set("priority", e.target.value as "" | Priority)}>
              <option value="">Any priority</option>
              {PRIORITIES.map((pr) => <option key={pr} value={pr}>{PRIORITY_LABEL[pr]}</option>)}
            </Select>
          </Filter>
          <Filter label="Count tasks where they are">
            <Select aria-label="Count tasks where they are" value={f.countAs} onChange={(e) => set("countAs", e.target.value as CountAs)}>
              <option value="both">Either</option>
              <option value="owner">Owner only</option>
              <option value="collab">Collaborator only</option>
            </Select>
          </Filter>
          <Filter label="People shown">
            <Select aria-label="People shown" value={f.hideEmpty ? "busy" : "all"} onChange={(e) => set("hideEmpty", e.target.value === "busy")}>
              <option value="all">Everyone</option>
              <option value="busy">With tasks only</option>
            </Select>
          </Filter>
          {active > 0 && (
            <div className="flex items-end">
              <Button variant="ghost" onClick={clear}><X className="size-4" /> Clear {active} filter{active === 1 ? "" : "s"}</Button>
            </div>
          )}
        </div>
      </Card>

      {overloaded.length > 0 && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl bg-red-50 px-4 py-3 text-[13px] text-red-900 ring-1 ring-red-200">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-red-600" />
          <span><b>{overloaded.map((p) => p.full_name).join(", ")}</b> {overloaded.length > 1 ? "have" : "has"} more than {limit} open items in at least one {f.unit} shown.</span>
        </div>
      )}

      <Card className="overflow-hidden">
        <div className="overflow-x-auto scroll-thin">
          <table className={cx("w-full border-collapse text-sm", days.length ? "min-w-[1300px]" : "min-w-[900px]")}>
            <thead>
              {days.length > 0 && (
                <tr className="bg-slate-50 text-[11px] text-slate-500">
                  <th className="sticky left-0 z-10 bg-slate-50" colSpan={1} />
                  <th />
                  <th colSpan={7} className="px-2 pt-2 text-left font-medium">
                    <span className="flex items-center gap-1.5 border-b border-line pb-1">
                      <CalendarDays className="size-3.5" />
                      {isSameWeek(days[0].start, today(), { weekStartsOn: ws }) ? "This week" : `Week of ${format(days[0].start, "d MMM")}`} by day
                    </span>
                  </th>
                  <th colSpan={weeks.length + 1} />
                </tr>
              )}
              <tr className="border-b border-line-soft bg-slate-50 text-xs text-slate-500">
                <th className="sticky left-0 z-10 bg-slate-50 px-4 py-2.5 text-left font-semibold">Person</th>
                <th className="px-2 py-2.5 font-semibold">Open</th>
                {days.map((d, i) => {
                  const now = isSameDay(d.start, today());
                  return (
                    <th key={`d${i}`} className={cx("whitespace-nowrap px-1 py-2 font-semibold leading-tight", now ? "text-cta" : isWeekend(d.start) && "text-slate-400", i === 6 && "border-r border-line")}>
                      <span className="block text-[11px] font-medium">{format(d.start, "EEE")}</span>
                      {format(d.start, "d")}
                    </th>
                  );
                })}
                {weeks.map((w, i) => (
                  <th key={i} className={cx("whitespace-nowrap px-2 py-2.5 font-semibold", isCurrent(w.start) && "text-cta")}>
                    {f.unit === "week" ? format(w.start, "d MMM") : format(w.start, "MMM yy")}
                  </th>
                ))}
                <th className="px-2 py-2.5 font-semibold">No date</th>
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 && (
                <tr><td colSpan={weeks.length + days.length + 3} className="px-4 py-6 text-center text-sm text-slate-500">No one matches these filters.</td></tr>
              )}
              {sorted.map((p) => {
                const row = grid.get(p.id)!;
                return (
                  <tr key={p.id} className="border-b border-line-soft">
                    <td className="sticky left-0 z-10 bg-white px-4 py-2">
                      <div className="flex items-center gap-2.5">
                        <Avatar person={p} size={28} />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold">{p.full_name}</p>
                          <p className="truncate text-xs text-slate-500">{p.job_title || ROLE_LABEL[p.role]}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-2 py-2 text-center">
                      <span className={cx("text-[15px] font-semibold tabular-nums", row.total === 0 && "text-slate-300")}>{row.total}</span>
                      {row.overdue > 0 && <span className="block text-[11px] font-semibold text-red-600">{row.overdue} late</span>}
                    </td>
                    {row.days.map((list, i) => (
                      <td key={`d${i}`} className={cx("px-0.5 py-1.5 text-center", i === 6 && "border-r border-line pr-1.5")}>
                        <Cell n={list.length} threshold={dayLimit} compact active={isSel(p.id, { day: i })} onClick={() => toggleSel(p.id, { day: i })} />
                      </td>
                    ))}
                    {row.weeks.map((list, i) => (
                      <td key={i} className="px-1 py-1.5 text-center">
                        <Cell n={list.length} threshold={limit} active={isSel(p.id, i)} onClick={() => toggleSel(p.id, i)} />
                      </td>
                    ))}
                    <td className="px-1 py-1.5 text-center">
                      <Cell n={row.none.length} threshold={Infinity} muted active={isSel(p.id, "none")} onClick={() => toggleSel(p.id, "none")} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-4 border-t border-line-soft px-4 py-3 text-xs text-slate-500">
          <Legend className="bg-emerald-50" label="Light" />
          <Legend className="bg-emerald-200/80" label="Steady" />
          <Legend className="bg-amber-200/80" label={`Busy (over ${Math.round(limit * 0.7)})`} />
          <Legend className="bg-red-600" label={`Overloaded (over ${limit}${f.unit === "month" ? " a month" : ""}${days.length ? `, over ${dayLimit} a day` : ""})`} />
          <span className="flex items-center gap-1 lg:ml-auto"><Info className="size-3.5 shrink-0" />A task or subtask counts in every {f.unit} between its start and due date, and a trial on its planned day. Late work counts up to today.</span>
        </div>
      </Card>

      {selected && selPerson && (
        <Card className="mt-4">
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h3 className="text-sm font-semibold">
              {selPerson.full_name} · {sw === "none" ? "tasks without dates" : typeof sw === "object" ? format(days[sw.day].start, "EEEE d MMM") : f.unit === "week" ? `week of ${format(weeks[sw as number].start, "d MMM")}` : format(weeks[sw as number].start, "MMMM yyyy")} ({selTasks.length})
            </h3>
            <Button size="sm" variant="ghost" onClick={() => setSelected(null)}>Close</Button>
          </div>
          <ul className="divide-y divide-line-soft">
            {selTasks.map((it) => it.kind === "task"
              ? <SelRow key={it.task.id} t={it.task} collab={it.task.owner_id !== selected.person} />
              : <TrialRow key={it.trial.id} t={it.trial} onOpen={() => setOpenTrial(it.trial)} />)}
            {selTasks.length === 0 && <li className="px-4 py-4 text-sm text-slate-500">No open work.</li>}
          </ul>
        </Card>
      )}
      {openTrial && (
        <TrialDetail trialId={openTrial.id} onClose={() => setOpenTrial(null)} onChanged={() => { loadTrials(); store.refresh(); }} />
      )}
    </div>
  );
}

function Filter({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-0"><span className="mb-1 block text-xs font-medium text-slate-500">{label}</span>{children}</label>;
}

function Cell({ n, threshold, onClick, active, muted, compact }: { n: number; threshold: number; onClick: () => void; active: boolean; muted?: boolean; compact?: boolean }) {
  const over = !muted && n > threshold;
  const tone = n === 0 ? "text-slate-300" : muted ? "bg-slate-100 text-slate-600"
    : over ? "bg-red-600 text-on-accent" : n > threshold * 0.7 ? "bg-amber-200/80 text-amber-900" : n > threshold * 0.3 ? "bg-emerald-200/80 text-emerald-900" : "bg-emerald-50 text-emerald-800";
  return (
    <button onClick={onClick} disabled={n === 0} aria-label={`${n} open item${n === 1 ? "" : "s"}${over ? ", overloaded" : ""}`}
      className={cx("inline-flex h-9 w-full items-center justify-center gap-1 rounded-lg font-medium tabular-nums transition-[filter]", compact ? "min-w-9" : "min-w-12", tone, active && "ring-2 ring-brand-500 ring-offset-1", n > 0 && "hover:brightness-95")}>
      {over && !compact && <AlertTriangle className="size-3.5" />}{n || "–"}
    </button>
  );
}

function Legend({ className, label }: { className: string; label: string }) {
  return <span className="flex items-center gap-1.5"><span className={cx("size-3 rounded-[4px]", className)} />{label}</span>;
}

function SelRow({ t, collab }: { t: Task; collab: boolean }) {
  const store = useStore();
  const p = store.projectById.get(t.project_id);
  const parent = t.parent_id ? store.taskById.get(t.parent_id) : undefined;
  return (
    <li>
      <Link to={`/projects/${t.project_id}?task=${t.id}`} className="flex items-center gap-3 px-4 py-2 hover:bg-slate-50">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{t.title}</span>
          <span className="block truncate text-xs text-slate-500">{parent ? `Subtask of ${parent.title} · ` : ""}{p?.code} · {p?.name}{collab ? " · collaborator" : ""}</span>
        </span>
        <DueBadge task={t} />
      </Link>
    </li>
  );
}

function TrialRow({ t, onOpen }: { t: Trial; onOpen: () => void }) {
  const store = useStore();
  const p = t.project_id ? store.projectById.get(t.project_id) : undefined;
  const day = t.planned_date ?? t.request_date;
  const late = trialLate(t);
  return (
    <li>
      <button onClick={onOpen} className="flex w-full items-center gap-3 px-4 py-2 text-left hover:bg-slate-50">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-brand-50 text-cta"><FlaskConical className="size-3.5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{trialName(t)}{t.purpose && t.mould ? <span className="font-normal text-slate-500"> · {t.purpose}</span> : null}</span>
          <span className="block truncate text-xs text-slate-500">
            R&D trial{t.status === "postponed" ? " · postponed" : ""}{p ? ` · ${p.code} · ${p.name}` : ""}{t.intern_name ? ` · ${t.intern_name}` : ""}
          </span>
        </span>
        <span className={cx("shrink-0 whitespace-nowrap text-xs font-semibold", late ? "inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-red-700 before:size-1.5 before:rounded-full before:bg-current" : "text-slate-500")}>
          {t.planned_date ? "" : "Requested "}{format(parseISO(day), "d MMM")}
        </span>
      </button>
    </li>
  );
}
