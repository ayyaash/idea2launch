import { useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, FileSpreadsheet, Link2, Upload } from "lucide-react";
import { useStore } from "../lib/store";
import { errorText } from "../lib/supabase";
import { buildPlan, childrenOf, choosePlan, depthsOf, readTaskFile, type FileProjectInfo, type Plan, type SourceRow } from "../lib/importTasks";
import { importedText, insertPlan } from "../lib/importInsert";
import { PRIORITY_LABEL, TASK_STATUS_LABEL, fmtDate } from "../lib/format";
import type { Project } from "../lib/types";
import { Button, Modal, cx } from "./ui";
import { useToast } from "./Toast";

export type ReadFile = { name: string; rows: SourceRow[]; source: string; info: FileProjectInfo };

/** Read a chosen task file, keeping the reading state and any error. */
export function useTaskFile() {
  const [file, setFile] = useState<ReadFile | null>(null);
  const [err, setErr] = useState("");
  const [reading, setReading] = useState(false);
  async function pick(f: File | undefined) {
    if (!f) return null;
    setErr(""); setFile(null); setReading(true);
    try {
      const r = await readTaskFile(f);
      if (!r.rows.length) throw new Error("No tasks were found in this file.");
      const read = { name: f.name, ...r };
      setFile(read);
      return read;
    } catch (e) {
      setErr(errorText(e));
      return null;
    } finally {
      setReading(false);
    }
  }
  function reset() { setFile(null); setErr(""); }
  return { file, err, reading, pick, reset };
}

/** The drop area for a task file, with what each format needs. */
export function TaskFileDrop({ reading, err, onPick, compact }: { reading: boolean; err: string; onPick: (f: File | undefined) => void; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" onClick={() => input.current?.click()} disabled={reading}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); onPick(e.dataTransfer.files[0]); }}
        className={cx("flex w-full flex-col items-center gap-2 rounded-xl border-2 border-dashed border-slate-300 px-4 text-center hover:border-brand-400 hover:bg-brand-50/40", compact ? "py-5" : "py-8")}>
        <Upload className="size-7 text-slate-400" />
        <span className="text-sm font-medium text-slate-800">{reading ? "Reading the file…" : "Choose a file or drop it here"}</span>
        <span className="text-xs text-slate-500">Microsoft Project saved as XML (.xml), Excel (.xlsx) or CSV</span>
      </button>
      <input ref={input} type="file" hidden accept=".xlsx,.xlsm,.csv,.xml,.mpp,.xls"
        onChange={(e) => { onPick(e.target.files?.[0]); e.target.value = ""; }} />
      {err && <p className="mt-3 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{err}</p>}
      <div className="mt-3 space-y-2 text-sm text-slate-600">
        <p><b>Microsoft Project:</b> choose File › Save As › "XML Format (*.xml)", then upload it. The outline is kept up to 4 levels (1.1.1.1; deeper tasks go in at level 4), and links become predecessors. A Project export to Excel also works.</p>
        {!compact && <p><b>Excel or CSV:</b> one row per task. Columns are found by their headings: Task, Main task (for subtasks), Owner, Collaborators, Start date, Due date, Priority, Status, Predecessors, Description. Only Task is required.</p>}
        {!compact && <p>Owners are matched by username or full name. Predecessors can be the ID numbers from the file (like "2, 4" or "3FS+2d") or task names.</p>}
        <button type="button" onClick={downloadSample} className="inline-flex items-center gap-1.5 font-medium text-brand-600 hover:text-brand-700"><FileSpreadsheet className="size-4" /> Download a sample Excel file</button>
      </div>
    </>
  );
}

async function downloadSample() {
  const { default: writeExcelFile } = await import("write-excel-file/browser");
  const h = (v: string) => ({ value: v, fontWeight: "bold" as const });
  const t = (v: string) => (v ? { value: v, type: String } : null);
  const rows = [
    ["ID", "Task", "Main task", "Owner", "Collaborators", "Start date", "Due date", "Priority", "Status", "Predecessors", "Description"].map(h),
    ["1", "Market study", "", "mia", "", "2026-12-01", "2026-12-12", "Medium", "To do", "", "Compare 3 competitors"].map(t),
    ["2", "Schematic", "", "nimal", "dilan", "2026-12-15", "2027-01-15", "High", "To do", "1", ""].map(t),
    ["3", "Power stage", "Schematic", "nimal", "", "2026-12-15", "2026-12-31", "High", "To do", "", ""].map(t),
    ["4", "MCU and sensing", "Schematic", "dilan", "", "2027-01-02", "2027-01-15", "Medium", "To do", "3", ""].map(t),
    ["5", "Prototype build", "", "ravi", "", "2027-01-18", "2027-02-05", "High", "To do", "2, 4", ""].map(t),
  ];
  await writeExcelFile([
    { data: rows, sheet: "Tasks", columns: [6, 28, 20, 14, 18, 12, 12, 10, 12, 14, 30].map((width) => ({ width })) },
  ] as never).toFile("Idea2Launch-task-import.xlsx");
}

/** A tick box that can also show "some ticked". */
function TickBox({ checked, mixed, onChange, label, disabled }: { checked: boolean; mixed?: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { if (ref.current) ref.current.indeterminate = !!mixed; }, [mixed]);
  return <input ref={ref} type="checkbox" aria-label={label} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)}
    className="size-4 shrink-0 cursor-pointer accent-brand-500 disabled:cursor-default" />;
}

/**
 * The tasks found in the file, each with a tick box. Unticking a main task unticks its subtasks;
 * ticking a subtask ticks its main task again.
 */
export function ImportPreview({ plan, excluded, onExcluded, maxHeight = "46vh" }: {
  plan: Plan; excluded: ReadonlySet<string>; onExcluded: (next: Set<string>) => void; maxHeight?: string;
}) {
  const store = useStore();
  const kids = useMemo(() => childrenOf(plan), [plan]);
  const depth = useMemo(() => depthsOf(plan), [plan]);
  const byRef = useMemo(() => new Map(plan.tasks.map((t) => [t.ref, t])), [plan]);
  const ancestors = (ref: string) => {
    const out: string[] = [];
    for (let p = byRef.get(ref)?.parentRef; p && byRef.has(p); p = byRef.get(p)?.parentRef) out.push(p);
    return out;
  };
  const descendants = (ref: string): string[] => (kids.get(ref) ?? []).flatMap((k) => [k, ...descendants(k)]);
  const isOn = (ref: string) => !excluded.has(ref) && !ancestors(ref).some((a) => excluded.has(a));
  const onCount = plan.tasks.filter((t) => isOn(t.ref)).length;
  const all = onCount === plan.tasks.length;

  function toggle(ref: string, on: boolean) {
    const next = new Set(excluded);
    const subs = descendants(ref);
    if (on) {
      next.delete(ref);
      subs.forEach((s) => next.delete(s));
      ancestors(ref).forEach((a) => next.delete(a)); // a subtask needs the tasks above it
    } else {
      next.add(ref);
      subs.forEach((s) => next.add(s));
    }
    onExcluded(next);
  }
  const setAll = (on: boolean) => onExcluded(on ? new Set() : new Set(plan.tasks.map((t) => t.ref)));

  const nameOf = (ref: string) => byRef.get(ref)?.title ?? "";
  const waits = (t: Plan["tasks"][number]) => [
    ...t.predecessorRefs.map((r) => (isOn(r) ? nameOf(r) : "")),
    ...t.existingPredecessorIds.map((id) => store.taskById.get(id)?.title ?? ""),
  ].filter(Boolean);
  const shown = plan.tasks.slice(0, 400);

  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        <span className="text-slate-700"><b className="text-ink">{onCount}</b> of {plan.tasks.length} task{plan.tasks.length === 1 ? "" : "s"} selected</span>
        <span className="text-slate-300">·</span>
        <button type="button" className="font-medium text-brand-600 hover:text-brand-700 disabled:text-slate-400" disabled={all} onClick={() => setAll(true)}>Select all</button>
        <button type="button" className="font-medium text-brand-600 hover:text-brand-700 disabled:text-slate-400" disabled={onCount === 0} onClick={() => setAll(false)}>Select none</button>
      </div>
      <div className="mt-2 overflow-auto rounded-lg ring-1 ring-line scroll-thin" style={{ maxHeight }}>
        <table className="w-full min-w-[760px] text-sm">
          <thead className="sticky top-0 z-[1] bg-slate-50 text-left text-xs text-slate-500">
            <tr>
              <th className="w-9 py-2 pl-3"><TickBox label="Select all tasks" checked={all} mixed={!all && onCount > 0} onChange={setAll} /></th>
              <th className="px-2 py-2 font-medium">Task</th><th className="px-2 py-2 font-medium">Owner</th><th className="px-2 py-2 font-medium">Collaborators</th><th className="px-2 py-2 font-medium">Dates</th><th className="px-2 py-2 font-medium">Priority</th><th className="px-2 py-2 font-medium">Status</th><th className="px-2 py-2 font-medium">Waits on</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line-soft">
            {shown.map((t) => {
              const on = isOn(t.ref);
              const subs = descendants(t.ref);
              const subsOn = subs.filter((s) => !excluded.has(s)).length;
              const lvl = depth.get(t.ref) ?? 1;
              const w = on ? waits(t) : [];
              return (
                <tr key={t.ref} className={cx("cursor-pointer hover:bg-slate-50", !on && "opacity-50")} onClick={() => toggle(t.ref, !on)}>
                  <td className="w-9 py-1.5 pl-3" onClick={(e) => e.stopPropagation()}>
                    <TickBox label={`Import ${t.title}`} checked={on} mixed={on && subs.length > 0 && subsOn < subs.length} onChange={(v) => toggle(t.ref, v)} />
                  </td>
                  <td className={cx("max-w-64 truncate px-2 py-1.5", lvl > 1 ? "text-slate-600" : "font-medium text-ink")} style={lvl > 1 ? { paddingLeft: 8 + (lvl - 1) * 18 } : undefined} title={t.title}>{t.title}</td>
                  <td className="truncate px-2 py-1.5 text-slate-600">{t.ownerId ? store.profileById.get(t.ownerId)?.full_name : <span className="text-slate-300">–</span>}</td>
                  <td className="max-w-44 truncate px-2 py-1.5 text-slate-600" title={t.collaboratorIds.map((id) => store.profileById.get(id)?.full_name).join(", ")}>
                    {t.collaboratorIds.length ? t.collaboratorIds.map((id) => store.profileById.get(id)?.full_name.split(" ")[0]).join(", ") : <span className="text-slate-300">–</span>}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-slate-600">{t.start || t.due ? `${fmtDate(t.start) || "?"} – ${fmtDate(t.due) || "?"}` : <span className="text-slate-300">–</span>}</td>
                  <td className="px-2 py-1.5 text-slate-600">{PRIORITY_LABEL[t.priority]}</td>
                  <td className="whitespace-nowrap px-2 py-1.5 text-slate-600">{TASK_STATUS_LABEL[t.status]}</td>
                  <td className="max-w-48 truncate px-2 py-1.5 text-slate-600">
                    {w.length > 0 && <span className="inline-flex items-center gap-1"><Link2 className="size-3.5 text-slate-400" />{w.join(", ")}</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {plan.tasks.length > 400 && <p className="px-3 py-2 text-xs text-slate-500">Showing the first 400 of {plan.tasks.length}. The rest are imported unless you choose Select none.</p>}
      </div>
    </>
  );
}

/** "3 main tasks, 4 subtasks and 2 predecessor links will be added." */
export function planSummary(p: Plan & { droppedLinks: number }) {
  const subs = p.tasks.filter((t) => t.parentRef).length;
  const links = p.tasks.reduce((n, t) => n + t.predecessorRefs.length + t.existingPredecessorIds.length, 0);
  const s = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  return `${s(p.tasks.length - subs, "main task")}, ${s(subs, "subtask")} and ${s(links, "predecessor link")} will be added.`
    + (p.droppedLinks ? ` ${s(p.droppedLinks, "link")} to tasks you left out ${p.droppedLinks === 1 ? "is" : "are"} dropped.` : "");
}

export function PlanWarnings({ warnings }: { warnings: string[] }) {
  if (!warnings.length) return null;
  return (
    <ul className="mt-3 space-y-1 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
      {warnings.map((w) => <li key={w} className="flex items-start gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0" />{w}</li>)}
    </ul>
  );
}

/** Upload an Excel/CSV sheet or a Microsoft Project XML file and add its tasks to this project. */
export function ImportTasksModal({ open, onClose, project }: { open: boolean; onClose: () => void; project: Project }) {
  const store = useStore();
  const toast = useToast();
  const { file, err, reading, pick, reset: resetFile } = useTaskFile();
  const [busy, setBusy] = useState(false);
  const [skipExisting, setSkipExisting] = useState(true);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());

  const existing = useMemo(() => store.tasks.filter((t) => t.project_id === project.id), [store.tasks, project.id]);
  const plan: Plan | null = useMemo(() => (file ? buildPlan(file.rows, file.source, {
    projectCode: project.code, profiles: store.profiles, existing, skipExisting,
  }) : null), [file, project.code, store.profiles, existing, skipExisting]);
  const chosen = useMemo(() => (plan ? choosePlan(plan, excluded) : null), [plan, excluded]);

  function reset() { resetFile(); setExcluded(new Set()); }
  function close() { reset(); onClose(); }

  async function run() {
    if (!chosen?.tasks.length) return;
    setBusy(true);
    try {
      const r = await insertPlan(project.id, chosen, Math.max(0, ...existing.map((t) => t.sort_order)));
      await store.refresh();
      toast.success(`Imported ${importedText(r)}.`);
      if (r.failedLinks) toast.error(`${r.failedLinks} predecessor link(s) were left out because they would make a loop.`);
      close();
    } catch (e) {
      toast.error(`Import stopped: ${errorText(e)}`);
      await store.refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={close} title={`Import tasks into ${project.code}`} wide="xl"
      footer={<>
        <Button onClick={close}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={!chosen?.tasks.length} onClick={run}>
          {chosen ? `Import ${chosen.tasks.length} task${chosen.tasks.length === 1 ? "" : "s"}` : "Import"}
        </Button>
      </>}>
      {!file && <TaskFileDrop reading={reading} err={err} onPick={(f) => { setExcluded(new Set()); pick(f); }} />}

      {file && plan && chosen && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="min-w-0 truncate text-slate-600"><b className="text-ink">{file.name}</b> · {plan.source}</span>
            <button className="text-brand-600 hover:text-brand-700" onClick={reset}>Choose another file</button>
          </div>
          <p className="mt-2 text-sm text-slate-700">
            {planSummary(chosen)}
            {plan.skipped > 0 && ` ${plan.skipped} task${plan.skipped === 1 ? " is" : "s are"} already in this project and will be skipped.`}
          </p>
          {existing.length > 0 && (
            <label className="mt-2 flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" className="size-4 accent-brand-500" checked={skipExisting} onChange={(e) => setSkipExisting(e.target.checked)} />
              Skip tasks whose name is already in this project
            </label>
          )}
          <PlanWarnings warnings={plan.warnings} />
          <ImportPreview plan={plan} excluded={excluded} onExcluded={setExcluded} />
        </>
      )}
    </Modal>
  );
}
