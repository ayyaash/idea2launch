import { useState, type ReactNode } from "react";
import { CheckCircle2, Circle, ChevronRight, FlaskConical, Lock, ListTree } from "lucide-react";
import { useStore, taskPlace } from "../lib/store";
import { PRIORITIES, PRIORITY_LABEL, PRIORITY_MARK, PRIORITY_STYLE, TASK_STATUSES, TASK_STATUS_LABEL, TASK_STATUS_STYLE, dueLabel, fmtDate, fmtRange, fmtShort } from "../lib/format";
import type { Task, Trial } from "../lib/types";
import { TRIAL_STATUS_LABEL, TRIAL_STATUS_STYLE, trialName, trialWhen } from "../lib/trials";
import { TrialDetail } from "./TrialDetail";
import { Input, Pill, cx, useWeekendCheck } from "./ui";
import { DueBadge, useOpenTask, useStatusChange } from "./TaskPanel";
import { OwnerQuickPick, QuickOption, QuickPopover } from "./pickers";
import { useToast } from "./Toast";
import { useAuth } from "../lib/auth";
import { internOnTask } from "../lib/perms";

/** One task line used in project lists and "My tasks". */
export function TaskRow({ task, canEdit, showProject, depth = 0, expanded, onToggleExpand, dragHandle }: {
  task: Task; canEdit: boolean; showProject?: boolean; depth?: number; expanded?: boolean; onToggleExpand?: () => void;
  /** Grip shown at the start of the row, for drag-to-reorder lists. */
  dragHandle?: ReactNode;
}) {
  const store = useStore();
  const openTask = useOpenTask();
  const changeStatus = useStatusChange();
  const subs = store.tasks.filter((t) => t.parent_id === task.id);
  const trialSubs = store.taskTrials.filter((l) => l.task_id === task.id && l.kind === "subtask");
  const blocked = task.status !== "done" && (() => { const b = store.blockersOf(task.id); return b.tasks.length + b.trials.length > 0; })();
  const done = task.status === "done";
  const setOwner = (owner_id: string | null, intern_name: string) => store.patchTask(task.id, { owner_id, intern_name });
  const toast = useToast();
  const { me } = useAuth();
  const canStatus = canEdit || internOnTask(me, task, store.collaborators.filter((c) => c.task_id === task.id).map((c) => c.user_id));
  const weekendOk = useWeekendCheck();
  const mainTask = task.parent_id ? store.taskById.get(task.parent_id) : undefined;
  async function setDate(key: "start_date" | "due_date", v: string | null) {
    if (v && mainTask) {
      if (mainTask.start_date && v < mainTask.start_date) { toast.error(`A subtask can't start before its main task (${fmtDate(mainTask.start_date, "d MMM yyyy")}).`); return; }
      if (mainTask.due_date && v > mainTask.due_date) { toast.error(`A subtask can't end after its main task (${fmtDate(mainTask.due_date, "d MMM yyyy")}).`); return; }
    }
    const start = key === "start_date" ? v : task.start_date;
    const due = key === "due_date" ? v : task.due_date;
    if (start && due && due < start) { toast.error("The due date can't be before the start date."); return; }
    if (!(await weekendOk(v, key === "start_date" ? "The start date" : "The due date"))) return;
    store.patchTask(task.id, { [key]: v });
  }
  const parent = task.parent_id && showProject ? store.taskById.get(task.parent_id) : undefined;

  return (
    <div role="row" className="group grid grid-cols-[1fr_auto] items-center gap-2 border-b border-line-soft px-3 py-2.5 hover:bg-slate-50/80 md:grid-cols-[minmax(0,1fr)_150px_110px_88px_110px]">
      <div className="flex min-w-0 items-center gap-2" style={{ paddingLeft: depth * 26 }}>
        {dragHandle}
        {onToggleExpand ? (
          <button aria-label={expanded ? "Hide subtasks" : "Show subtasks"} onClick={onToggleExpand} className="text-slate-400 hover:text-slate-700">
            <ChevronRight className={cx("size-4 transition-transform", expanded && "rotate-90")} />
          </button>
        ) : <span className="w-4" />}
        <button aria-label={done ? `Mark "${task.title}" not done` : `Mark "${task.title}" done`} disabled={!canStatus}
          onClick={() => changeStatus(task, done ? "todo" : "done")} className="shrink-0 disabled:cursor-default">
          {done ? <CheckCircle2 className="size-[18px] text-emerald-600" /> : <Circle className="size-[18px] text-slate-400 hover:text-emerald-600" />}
        </button>
        <button onClick={() => openTask(task.id)} className="min-w-0 flex-1 text-left">
          <span className={cx("block truncate text-sm", done ? "text-slate-400 line-through" : "font-medium text-ink")}>
            <TaskNumber id={task.id} />{task.title}
          </span>
          {(showProject || parent) && (
            <span className="block truncate text-xs text-slate-500">
              {taskPlace(store, task)}{parent ? ` › ${parent.title}` : ""}
            </span>
          )}
        </button>
        <CreatedBy task={task} className="hidden lg:inline-flex" />
        {blocked && <Lock className="size-3.5 shrink-0 text-amber-600" aria-label="Waiting on a predecessor" />}
        {subs.length + trialSubs.length > 0 && (
          <span className="flex shrink-0 items-center gap-0.5 text-xs text-slate-500" title={trialSubs.length ? `Subtasks, including ${trialSubs.length} trial${trialSubs.length > 1 ? "s" : ""}` : "Subtasks"}>
            <ListTree className="size-3.5" />{subs.filter((s) => s.status === "done").length + trialSubs.filter((l) => l.trial.status === "done").length}/{subs.length + trialSubs.length}
          </span>
        )}
      </div>
      {/* compact meta for phones */}
      <div className="flex items-center gap-2 md:hidden">
        <DueBadge task={task} />
        <OwnerQuickPick compact value={task.owner_id} internName={task.intern_name} projectId={task.project_id} disabled={!canEdit} onChange={setOwner} />
      </div>
      <div className="hidden min-w-0 md:block">
        <OwnerQuickPick value={task.owner_id} internName={task.intern_name} projectId={task.project_id} disabled={!canEdit} onChange={setOwner} />
      </div>
      <div className="hidden min-w-0 text-sm md:block">
        <QuickPopover label={`Dates for "${task.title}"`} disabled={!canEdit} width={240} trigger={
          task.due_date && task.start_date && (store.projectById.get(task.project_id)?.is_template || dueLabel(task.due_date, done)?.tone !== "late")
            ? <span className="text-xs whitespace-nowrap text-slate-600">{fmtRange(task.start_date, task.due_date)}</span>
            : task.due_date ? <DueBadge task={task} /> : task.start_date ? <span className="text-xs text-slate-400">from {fmtShort(task.start_date)}</span> : <span className="text-xs text-slate-400">{canEdit ? "Set dates" : "–"}</span>
        }>
          {() => (
            <div className="space-y-2 p-1.5">
              <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Start date</span>
                <Input type="date" value={task.start_date ?? ""} onChange={(e) => setDate("start_date", e.target.value || null)} /></label>
              <label className="block"><span className="mb-1 block text-xs font-semibold text-slate-600">Due date</span>
                <Input type="date" value={task.due_date ?? ""} onChange={(e) => setDate("due_date", e.target.value || null)} /></label>
              {mainTask && (mainTask.start_date || mainTask.due_date) && (
                <p className="text-[11px] text-slate-500">Must stay inside the main task: {fmtRange(mainTask.start_date, mainTask.due_date) || (mainTask.start_date ? `from ${fmtShort(mainTask.start_date)}` : `until ${fmtShort(mainTask.due_date!)}`)}</p>
              )}
            </div>
          )}
        </QuickPopover>
      </div>
      <div className="hidden md:block">
        <QuickPopover label={`Priority: ${PRIORITY_LABEL[task.priority]}. Change priority`} disabled={!canEdit} width={170} trigger={
          <Pill className={PRIORITY_STYLE[task.priority]}><span className="mr-1 font-semibold tracking-tight">{PRIORITY_MARK[task.priority]}</span>{PRIORITY_LABEL[task.priority]}</Pill>
        }>
          {(close) => PRIORITIES.map((p) => (
            <QuickOption key={p} selected={p === task.priority} onClick={() => { close(); if (p !== task.priority) store.patchTask(task.id, { priority: p }); }}>
              <Pill className={PRIORITY_STYLE[p]}><span className="mr-1 font-semibold tracking-tight">{PRIORITY_MARK[p]}</span>{PRIORITY_LABEL[p]}</Pill>
            </QuickOption>
          ))}
        </QuickPopover>
      </div>
      <div className="hidden md:block">
        <QuickPopover label={`Status: ${TASK_STATUS_LABEL[task.status]}. Change status`} disabled={!canStatus} width={170} trigger={
          <Pill className={TASK_STATUS_STYLE[task.status]}>{TASK_STATUS_LABEL[task.status]}</Pill>
        }>
          {(close) => TASK_STATUSES.map((st) => (
            <QuickOption key={st} selected={st === task.status} onClick={() => { close(); if (st !== task.status) changeStatus(task, st); }}>
              <Pill className={TASK_STATUS_STYLE[st]}>{TASK_STATUS_LABEL[st]}</Pill>
            </QuickOption>
          ))}
        </QuickPopover>
      </div>
    </div>
  );
}

/** The task's outline number (1, 1.2, 1.2.1) in front of its name. Tasks without a project have none. */
export function TaskNumber({ id, className }: { id: string; className?: string }) {
  const n = useStore().taskNumber.get(id);
  if (!n) return null;
  return <span className={cx("mr-1.5 font-normal text-slate-400 tabular-nums", className)}>{n}</span>;
}

/** Small "by Kasun" tag: who created the task. */
export function CreatedBy({ task, className }: { task: Task; className?: string }) {
  const store = useStore();
  const who = task.created_by ? store.profileById.get(task.created_by) : undefined;
  if (!who) return null;
  const name = who.full_name || who.username;
  return (
    <span title={`Created by ${name}`}
      className={cx("max-w-28 shrink-0 items-center rounded-full bg-slate-100 px-2 py-0.5 text-[11px] text-slate-500", className)}>
      <span className="truncate">by {name.split(" ")[0]}</span>
    </span>
  );
}

/** A task row with a chevron that shows its subtasks (and trials linked as subtasks) beneath it. */
export function TaskWithSubtasks({ task, canEdit, showProject }: { task: Task; canEdit: boolean; showProject?: boolean }) {
  const store = useStore();
  const [open, setOpen] = useState(false);
  const subs = store.tasks.filter((t) => t.parent_id === task.id);
  const trialSubs = store.taskTrials.filter((l) => l.task_id === task.id && l.kind === "subtask");
  const has = subs.length + trialSubs.length > 0;
  return (
    <>
      <TaskRow task={task} canEdit={canEdit} showProject={showProject} expanded={open && has}
        onToggleExpand={has ? () => setOpen((o) => !o) : undefined} />
      {open && subs.map((s) => <TaskRow key={s.id} task={s} canEdit={canEdit} depth={1} />)}
      {open && trialSubs.map((l) => <TrialSubtaskRow key={l.trial_id} trial={l.trial} projectId={task.project_id} />)}
    </>
  );
}

/** A trial linked to a task as a subtask, shown under the task when it is expanded. Click to open the trial. */
export function TrialSubtaskRow({ trial, projectId, depth = 1, gripSpace }: {
  trial: Trial; projectId: string | null; depth?: number;
  /** Leave room for a drag grip so the row lines up with draggable task rows. */
  gripSpace?: boolean;
}) {
  const store = useStore();
  const [editing, setEditing] = useState(false);
  const done = trial.status === "done";
  const when = trialWhen(trial);
  const openTrial = () => setEditing(true);
  return (
    <div role="row" className="group grid grid-cols-[1fr_auto] items-center gap-2 border-b border-line-soft px-3 py-2.5 hover:bg-slate-50/80 md:grid-cols-[minmax(0,1fr)_150px_110px_88px_110px]">
      <div className="flex min-w-0 items-center gap-2" style={{ paddingLeft: depth * 26 }}>
        {gripSpace && <span className="-ml-1 w-4 shrink-0" />}
        <span className="w-4 shrink-0" />
        <span className="grid size-[18px] shrink-0 place-items-center rounded-md bg-brand-50 text-brand-600" title="R&D trial"><FlaskConical className="size-3" /></span>
        <button onClick={openTrial} className="min-w-0 flex-1 text-left" title={trial.purpose}>
          <span className={cx("block truncate text-sm", done ? "text-slate-400 line-through" : "font-medium text-ink")}>
            <span className="font-normal text-slate-500">Trial · </span>{trialName(trial)}
          </span>
        </button>
      </div>
      {/* compact meta for phones */}
      <div className="flex items-center gap-2 md:hidden">
        <Pill className={TRIAL_STATUS_STYLE[trial.status]}>{TRIAL_STATUS_LABEL[trial.status]}</Pill>
      </div>
      <div className="hidden min-w-0 md:block">
        <OwnerQuickPick value={trial.owner_id} internName={trial.intern_name} projectId={projectId} disabled onChange={() => {}} />
      </div>
      <div className="hidden min-w-0 text-xs whitespace-nowrap text-slate-600 md:block">{when.label} {fmtShort(when.date)}</div>
      <div className="hidden md:block" />
      <div className="hidden md:block">
        <button onClick={openTrial} aria-label={`Trial status: ${TRIAL_STATUS_LABEL[trial.status]}. Open trial`}>
          <Pill className={TRIAL_STATUS_STYLE[trial.status]}>{TRIAL_STATUS_LABEL[trial.status]}</Pill>
        </button>
      </div>
      {editing && (
        <TrialDetail trialId={trial.id} onClose={() => setEditing(false)} onChanged={() => store.refresh()} />
      )}
    </div>
  );
}

export function TaskTableHeader() {
  return (
    <div className="hidden grid-cols-[minmax(0,1fr)_150px_110px_88px_110px] gap-2 border-b border-line-soft bg-slate-50/80 px-3 py-2 text-xs font-medium text-slate-500 md:grid">
      <span className="pl-12">Task</span><span>Owner</span><span>Dates</span><span>Priority</span><span>Status</span>
    </div>
  );
}
