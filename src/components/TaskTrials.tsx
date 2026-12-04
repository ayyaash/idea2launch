import { useEffect, useMemo, useRef, useState } from "react";
import { FlaskConical, Plus, Search, X } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { canApprove } from "../lib/perms";
import { supabase } from "../lib/supabase";
import { fmtDate } from "../lib/format";
import { TRIAL_STATUS_LABEL, TRIAL_STATUS_STYLE, trialName, trialWhen } from "../lib/trials";
import type { Task, TaskTrial, Trial } from "../lib/types";
import { cx } from "./ui";
import { TrialForm } from "./TrialForm";
import { TrialDetail } from "./TrialDetail";

type Kind = TaskTrial["kind"];

/**
 * Trials linked to a task, as list rows (<li>), for the Subtasks or Predecessors list in the
 * task panel. While `adding` is on, a search box to pick a trial (or start a new one) shows too.
 */
export function TaskTrialRows({ task, kind, canEdit, adding, onAddingChange }: {
  task: Task; kind: Kind; canEdit: boolean; adding: boolean; onAddingChange: (on: boolean) => void;
}) {
  const store = useStore();
  const links = store.taskTrials.filter((l) => l.task_id === task.id && l.kind === kind);
  const { me } = useAuth();
  // unlinking an unfinished predecessor trial unlocks the task: Network Planners and up only
  const canUnlink = (t: Trial) => canEdit && (kind === "subtask" || t.status === "done" || canApprove(me));
  const [open, setOpen] = useState<Trial | "new" | null>(null);

  async function link(trialId: string) {
    onAddingChange(false);
    await store.mutate(() => supabase.from("task_trials").insert({ task_id: task.id, trial_id: trialId, kind }),
      { success: kind === "predecessor" ? "Trial added as a predecessor" : "Trial added as a subtask" });
  }

  return (
    <>
      {links.map((l) => (
        <TrialLine key={l.trial_id} trial={l.trial} onOpen={() => setOpen(l.trial)}
          onRemove={canUnlink(l.trial) ? () => store.mutate(() => supabase.from("task_trials").delete().match({ task_id: task.id, trial_id: l.trial_id }), { success: "Trial unlinked" }) : undefined} />
      ))}
      {canEdit && adding && (
        <li className="px-2.5 py-1.5">
          <TrialPicker task={task} kind={kind} onClose={() => onAddingChange(false)} onPick={link} onNew={() => { onAddingChange(false); setOpen("new"); }} />
        </li>
      )}
      {open && open !== "new" && (
        <TrialDetail trialId={open.id} onClose={() => setOpen(null)} onChanged={() => store.refresh()} />
      )}
      {open === "new" && (
        <TrialForm trial={null} projectId={task.project_id ?? undefined}
          onClose={() => setOpen(null)}
          onSaved={async (id) => { setOpen(null); await link(id); }} />
      )}
    </>
  );
}

function TrialLine({ trial, onOpen, onRemove }: { trial: Trial; onOpen: () => void; onRemove?: () => void }) {
  const when = trialWhen(trial);
  const done = trial.status === "done";
  return (
    <li className="flex items-center gap-2 px-3 py-2 text-sm">
      <span className="grid size-[18px] shrink-0 place-items-center rounded-md bg-brand-50 text-brand-600" title="R&D trial"><FlaskConical className="size-3" /></span>
      <button className={cx("min-w-0 flex-1 truncate text-left hover:text-brand-600", done && "text-slate-400 line-through")} onClick={onOpen}
        title={trial.purpose}>
        <span className="text-slate-500">Trial · </span>{trialName(trial)}
      </button>
      <span className="hidden shrink-0 text-xs text-slate-500 sm:inline">{when.label} {fmtDate(when.date)}</span>
      <span className={cx("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1", TRIAL_STATUS_STYLE[trial.status])}>{TRIAL_STATUS_LABEL[trial.status]}</span>
      {onRemove && <button aria-label="Unlink trial" title="Unlink (the trial stays in R&D Trials)" className="shrink-0 text-slate-400 hover:text-red-600" onClick={onRemove}><X className="size-3.5" /></button>}
    </li>
  );
}

/** Search box with this project's trials, and trials that have no project yet. */
function TrialPicker({ task, kind, onPick, onNew, onClose }: {
  task: Task; kind: Kind; onPick: (id: string) => void; onNew: () => void; onClose: () => void;
}) {
  const store = useStore();
  const [rows, setRows] = useState<Trial[] | null>(null);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, []);
  useEffect(() => {
    const out = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", out);
    return () => document.removeEventListener("mousedown", out);
  }, [onClose]);
  useEffect(() => {
    const q0 = supabase.from("trials").select("*");
    (task.project_id ? q0.or(`project_id.eq.${task.project_id},project_id.is.null`) : q0.is("project_id", null))
      .order("list_date", { ascending: false }).limit(500)
      .then(({ data }) => setRows((data ?? []) as Trial[]));
  }, [task.project_id]);

  const groups = useMemo(() => {
    const linkedHere = new Set(store.taskTrials.filter((l) => l.task_id === task.id).map((l) => l.trial_id));
    const subtaskElsewhere = new Set(store.taskTrials.filter((l) => l.kind === "subtask").map((l) => l.trial_id));
    const needle = q.trim().toLowerCase();
    const list = (rows ?? []).filter((t) => !linkedHere.has(t.id) && !(kind === "subtask" && subtaskElsewhere.has(t.id))
      && (!needle || [t.mould, t.purpose, t.intern_name].some((x) => x.toLowerCase().includes(needle))));
    return [
      ...(task.project_id ? [{ label: "This project's trials", rows: list.filter((t) => t.project_id === task.project_id) }] : []),
      { label: task.project_id ? "Trials with no project yet (picking one adds it to this project)" : "Trials with no project", rows: list.filter((t) => !t.project_id) },
    ].filter((g) => g.rows.length);
  }, [rows, q, store.taskTrials, task.id, task.project_id, kind]);
  const flat = groups.flatMap((g) => g.rows);

  const mark = (text: string) => {
    const n = q.trim();
    const i = n ? text.toLowerCase().indexOf(n.toLowerCase()) : -1;
    return i < 0 ? text : <>{text.slice(0, i)}<b className="text-ink">{text.slice(i, i + n.length)}</b>{text.slice(i + n.length)}</>;
  };
  let idx = -1;
  return (
    <div ref={box} className="rounded-xl bg-white shadow-pop ring-1 ring-line">
      <div className="flex items-center gap-2 border-b border-line px-2.5">
        <Search className="size-4 text-slate-400" />
        <input autoFocus aria-label="Search trials" value={q} placeholder="Search trials by product or purpose…"
          className="h-9 flex-1 bg-transparent text-sm outline-none"
          onChange={(e) => { setQ(e.target.value); setHi(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, flat.length - 1)); }
            else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
            else if (e.key === "Enter" && flat[hi]) { e.preventDefault(); onPick(flat[hi].id); }
            else if (e.key === "Escape") onClose();
          }} />
        <button aria-label="Close" className="text-slate-400 hover:text-slate-700" onClick={onClose}><X className="size-4" /></button>
      </div>
      <div className="max-h-72 overflow-y-auto py-1 scroll-thin" role="listbox">
        {rows === null && <p className="px-3 py-3 text-sm text-slate-500">Loading trials…</p>}
        {groups.map((g) => (
          <div key={g.label}>
            <p className="truncate px-2.5 pt-2 pb-0.5 text-xs font-medium text-slate-400">{g.label}</p>
            {g.rows.map((t) => {
              idx++;
              const i = idx;
              const when = trialWhen(t);
              return (
                <button key={t.id} role="option" aria-selected={i === hi} onMouseEnter={() => setHi(i)} onClick={() => onPick(t.id)}
                  className={cx("flex w-full items-center gap-2 px-2.5 py-1.5 text-left text-sm", i === hi && "bg-navy-50")}>
                  <FlaskConical className="size-3.5 shrink-0 text-brand-600" />
                  <span className="min-w-0 flex-1 truncate text-slate-700">
                    <span className="font-medium text-ink">{mark(trialName(t))}</span>
                    {t.mould && t.purpose && <span className="text-slate-500"> · {mark(t.purpose)}</span>}
                  </span>
                  <span className="shrink-0 text-xs text-slate-400">{TRIAL_STATUS_LABEL[t.status]} · {fmtDate(when.date)}</span>
                </button>
              );
            })}
          </div>
        ))}
        {rows !== null && flat.length === 0 && (
          <p className="px-3 py-3 text-sm text-slate-500">{q ? `No trials match "${q}".` : "No trials to link in this project yet."}</p>
        )}
      </div>
      <button onClick={onNew} className="flex w-full items-center gap-1.5 border-t border-line px-3 py-2 text-left text-sm font-semibold text-cta hover:bg-slate-50 hover:text-cta-hover sm:rounded-b-xl">
        <Plus className="size-4" /> New trial for this task
      </button>
    </div>
  );
}
