import { DateInput } from "./DatePicker";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { addDays, format, parseISO, subDays } from "date-fns";
import { CalendarDays, CheckCircle2, ChevronRight, Circle, CircleDot, ExternalLink, FolderKanban, ListTree, Lock, StickyNote, Trash2 } from "lucide-react";
import { useStore, taskPlace } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import { canAddTask } from "../lib/perms";
import { dueLabel, fmtDate, PRIORITIES, PRIORITY_LABEL, PRIORITY_MARK, PRIORITY_MARK_COLOR, PRIORITY_STYLE } from "../lib/format";
import {
  taskToTodoStatus, todoToTaskStatus, TODO_STATUSES, TODO_STATUS_DOT, TODO_STATUS_LABEL, useTodoRows,
  type Todo, type TodoItem, type TodoStatus,
} from "../lib/todos";
import type { Priority, Task } from "../lib/types";
import { Button, Field, Input, Modal, Pill, Select, Textarea, cx, useConfirm } from "./ui";
import { QuickAdd, useOpenTask, useStatusChange } from "./TaskPanel";
import { useToast } from "./Toast";

/* ------------------------------ data ------------------------------ */

export type LinkChoice = { kind: "private" } | { kind: "task"; projectId: string } | { kind: "subtask"; projectId: string; parentId: string };
export interface TodoFields { title: string; notes: string; status: TodoStatus; priority: Priority; due_date: string | null }

/** My to-dos (or one intern's), each private or backed by the real task / subtask it became. */
export function useTodos(internId: string | null = null) {
  const store = useStore();
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const changeStatus = useStatusChange();
  const rows = useTodoRows(internId);

  const items = useMemo<TodoItem[] | null>(() => rows.rows && rows.rows.map((todo) => {
    const task = todo.task_id ? store.taskById.get(todo.task_id) : undefined;
    if (!task) {
      // A private to-do is due on the day it was added unless you pick another date.
      const due = todo.due_date ?? format(new Date(todo.created_at), "yyyy-MM-dd");
      return { todo, kind: "private", title: todo.title, notes: todo.notes, status: todo.status, priority: todo.priority, due_date: due, review: false };
    }
    return {
      todo, task, kind: task.parent_id ? "subtask" : "task", title: task.title, notes: task.description, status: taskToTodoStatus(task.status),
      priority: task.priority, due_date: task.due_date, review: task.status === "review",
    };
  }), [rows.rows, store.taskById]);

  async function setStatus(item: TodoItem, status: TodoStatus) {
    if (item.status === status) return true;
    if (item.task) return changeStatus(item.task, todoToTaskStatus(status));
    return rows.update(item.todo.id, { status });
  }

  /** A subtask's due date must sit inside its main task's dates (the database refuses otherwise). */
  function subtaskDateOk(parent: Task | undefined, due: string | null) {
    if (!parent || !due) return true;
    if ((parent.start_date && due < parent.start_date) || (parent.due_date && due > parent.due_date)) {
      toast.error(`A subtask's due date must be within its main task's dates (${fmtDate(parent.start_date) || "any start"} – ${fmtDate(parent.due_date) || "no due date"}).`);
      return false;
    }
    return true;
  }

  async function createTask(f: TodoFields, link: Exclude<LinkChoice, { kind: "private" }>) {
    const parentId = link.kind === "subtask" ? link.parentId : null;
    if (!subtaskDateOk(parentId ? store.taskById.get(parentId) : undefined, f.due_date)) return null;
    const { data, error } = await supabase.from("tasks").insert({
      project_id: link.projectId, parent_id: parentId, title: f.title, description: f.notes, priority: f.priority,
      due_date: f.due_date, status: todoToTaskStatus(f.status), owner_id: me?.id ?? null,
    }).select("id").single();
    if (error) { toast.error(`Couldn't create the task: ${errorText(error)}`); return null; }
    return data.id as string;
  }

  /** Add a new to-do, or save one; linking turns it into a real task or subtask. */
  async function save(item: TodoItem | null, f: TodoFields, link: LinkChoice) {
    if (item?.task) {
      const t = item.task;
      if (t.parent_id && f.due_date !== t.due_date && !subtaskDateOk(store.taskById.get(t.parent_id), f.due_date)) return false;
      const patch: Partial<Task> = {};
      if (f.title !== t.title) patch.title = f.title;
      if (f.notes !== t.description) patch.description = f.notes;
      if (f.priority !== t.priority) patch.priority = f.priority;
      if (f.due_date !== t.due_date) patch.due_date = f.due_date;
      if (Object.keys(patch).length && !(await store.patchTask(t.id, patch))) return false;
      if (f.status !== item.status) await setStatus(item, f.status);
      return true;
    }
    if (link.kind !== "private") {
      const taskId = await createTask(f, link);
      if (!taskId) return false;
      const ok = item ? await rows.update(item.todo.id, { ...f, task_id: taskId }) : !!(await rows.insert({ ...f, task_id: taskId }));
      await store.refresh();
      if (ok) toast.success(link.kind === "task" ? "Added as a task in the project" : "Added as a subtask");
      return ok;
    }
    return item ? rows.update(item.todo.id, f) : !!(await rows.insert(f));
  }

  async function remove(item: TodoItem) {
    const ok = await confirm(item.task
      ? { title: "Take this off your to-do list?", text: `The ${item.kind} "${item.title}" stays in its project. Only your to-do list changes.`, confirm: "Take off my list" }
      : { title: "Delete this to-do?", confirm: "Delete", danger: true });
    return ok && rows.remove(item.todo.id);
  }

  const quickAdd = (title: string, status: TodoStatus = "todo", due_date: string = todayIso()) => rows.insert({ title, status, due_date });

  return { items, setStatus, save, remove, quickAdd, internId };
}
export type TodoApi = ReturnType<typeof useTodos>;

const todayIso = () => format(new Date(), "yyyy-MM-dd");

/** Open first (overdue, then by due date), done last (newest first). */
export function sortItems(list: TodoItem[]) {
  return [...list].sort((a, b) => {
    if ((a.status === "done") !== (b.status === "done")) return a.status === "done" ? 1 : -1;
    if (a.status === "done") return (b.todo.completed_at ?? b.task?.completed_at ?? "").localeCompare(a.todo.completed_at ?? a.task?.completed_at ?? "");
    if (a.due_date !== b.due_date) return !a.due_date ? 1 : !b.due_date ? -1 : a.due_date.localeCompare(b.due_date);
    return a.todo.sort_order - b.todo.sort_order || a.todo.created_at.localeCompare(b.todo.created_at);
  });
}

/* --------------------------- small pieces --------------------------- */

function DueText({ item }: { item: TodoItem }) {
  const d = dueLabel(item.due_date, item.status === "done");
  if (!d) return null;
  return (
    <span className={cx("text-xs font-semibold whitespace-nowrap",
      d.tone === "late" ? "inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-red-700 before:size-1.5 before:rounded-full before:bg-current"
        : d.tone === "soon" ? "text-cta" : "text-slate-500")}>{d.text}</span>
  );
}

/** Where a linked to-do lives: the project (task) or the main task (subtask). Opens the task. */
export function TodoLink({ item }: { item: TodoItem }) {
  const store = useStore();
  const openTask = useOpenTask();
  if (!item.task) return null;
  const project = store.projectById.get(item.task.project_id);
  const parent = item.task.parent_id ? store.taskById.get(item.task.parent_id) : undefined;
  return (
    <button type="button" title="Open the task"
      onClick={(e) => { e.stopPropagation(); openTask(item.task!.id); }}
      className="inline-flex max-w-full min-w-0 items-center gap-1 rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-brand-50 hover:text-brand-700">
      {parent ? <ListTree className="size-3 shrink-0" /> : <FolderKanban className="size-3 shrink-0" />}
      <span className="truncate">
        {parent ? <>Subtask of {parent.title}</> : <>Task in {project ? `${project.code} · ${project.name}` : taskPlace(store, item.task)}</>}
      </span>
    </button>
  );
}

function CheckButton({ item, api }: { item: TodoItem; api: TodoApi }) {
  const done = item.status === "done";
  return (
    <button type="button" aria-label={done ? "Mark not done" : "Mark done"} title={done ? "Mark not done" : "Mark done"}
      onClick={(e) => { e.stopPropagation(); api.setStatus(item, done ? "todo" : "done"); }}
      className="shrink-0 rounded-full">
      {done ? <CheckCircle2 className="size-[18px] text-emerald-600" />
        : item.status === "doing" ? <CircleDot className="size-[18px] text-blue-500 hover:text-emerald-600" />
          : <Circle className="size-[18px] text-slate-400 hover:text-emerald-600" />}
    </button>
  );
}

function TodoRow({ item, api, onOpen }: { item: TodoItem; api: TodoApi; onOpen: () => void }) {
  const done = item.status === "done";
  return (
    <div role="button" tabIndex={0} onClick={onOpen} onKeyDown={(e) => { if (e.key === "Enter") onOpen(); }}
      className="group flex cursor-pointer items-start gap-2.5 px-3 py-2.5 hover:bg-slate-50 focus-visible:bg-slate-50 sm:px-4">
      <span className="pt-0.5"><CheckButton item={item} api={api} /></span>
      <div className="min-w-0 flex-1">
        <p className={cx("text-sm leading-snug font-medium text-ink", done && "text-slate-400 line-through")}>{item.title}</p>
        {(item.task || item.notes.trim()) && (
          <div className="mt-1 flex min-w-0 flex-wrap items-center gap-1.5">
            <TodoLink item={item} />
            {item.notes.trim() && <span className="inline-flex items-center text-slate-400" title="Has notes"><StickyNote className="size-3.5" /></span>}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2 pt-0.5">
        {item.status === "doing" && <Pill className={cx("ring-transparent max-sm:hidden", item.review ? "bg-violet-100/70 text-violet-700" : "bg-blue-100/70 text-blue-700")}>{item.review ? "Review" : "In progress"}</Pill>}
        <DueText item={item} />
        {!done && <span className={cx("w-6 text-right text-xs font-semibold tracking-tight", PRIORITY_MARK_COLOR[item.priority])} title={`${PRIORITY_LABEL[item.priority]} priority`}>{PRIORITY_MARK[item.priority]}</span>}
      </div>
    </div>
  );
}

/* ------------------------------ editor ------------------------------ */

export function TodoEditor({ item, api, onClose, defaultProjectId }: {
  item: TodoItem | "new" | null; api: TodoApi; onClose: () => void; defaultProjectId?: string;
}) {
  const store = useStore();
  const { me } = useAuth();
  const openTask = useOpenTask();
  const isNew = item === "new";
  const internName = api.internId ? store.internById.get(api.internId)?.name : undefined;
  const existing = item && item !== "new" ? item : null;
  const [f, setF] = useState<TodoFields>({ title: "", notes: "", status: "todo", priority: "medium", due_date: null });
  const [kind, setKind] = useState<LinkChoice["kind"]>("private");
  const [projectId, setProjectId] = useState("");
  const [parentId, setParentId] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!item) return;
    if (item === "new") setF({ title: "", notes: "", status: "todo", priority: "medium", due_date: todayIso() });
    else setF({ title: item.title, notes: item.notes, status: item.status, priority: item.priority, due_date: item.due_date });
    setKind(defaultProjectId && item === "new" ? "task" : "private");
    setProjectId(defaultProjectId ?? "");
    setParentId("");
  }, [item]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (p: Partial<TodoFields>) => setF((x) => ({ ...x, ...p }));

  // projects you may add tasks to
  const projects = useMemo(() => store.projects
    .filter((p) => p.approval !== "rejected" && p.status !== "cancelled" && p.status !== "completed" && canAddTask(me, p, store.membersOf(p.id)))
    .sort((a, b) => a.code.localeCompare(b.code)), [store, me]);
  const mainTasks = useMemo(() => store.tasks.filter((t) => t.project_id === projectId && !t.parent_id), [store.tasks, projectId]);
  const parent = kind === "subtask" && parentId ? store.taskById.get(parentId) : undefined;

  const link: LinkChoice = kind === "task" ? { kind, projectId } : kind === "subtask" ? { kind, projectId, parentId } : { kind: "private" };
  const linkReady = kind === "private" || (kind === "task" ? !!projectId : !!projectId && !!parentId);
  const canSave = !!f.title.trim() && linkReady;

  async function save() {
    if (!canSave) return;
    setBusy(true);
    const ok = await api.save(existing, { ...f, title: f.title.trim() }, link);
    setBusy(false);
    if (ok) onClose();
  }
  async function del() {
    if (existing && (await api.remove(existing))) onClose();
  }

  const linkedProject = existing?.task ? store.projectById.get(existing.task.project_id) : undefined;
  const linkedParent = existing?.task?.parent_id ? store.taskById.get(existing.task.parent_id) : undefined;
  const saveLabel = kind === "task" && !existing?.task ? (isNew ? "Add as task" : "Save as task")
    : kind === "subtask" && !existing?.task ? (isNew ? "Add as subtask" : "Save as subtask") : isNew ? "Add to-do" : "Save";

  return (
    <Modal open={!!item} onClose={onClose} title={isNew ? "New to-do" : existing?.task ? `Edit ${existing.kind}` : "Edit to-do"}
      footer={<>
        {existing && <Button variant="ghost" className="mr-auto text-red-600 hover:bg-red-50" icon={<Trash2 className="size-4" />} onClick={del}>
          {existing.task ? <><span className="max-sm:hidden">Take off my list</span><span className="sm:hidden">Remove</span></> : "Delete"}
        </Button>}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={!canSave} onClick={save}>{saveLabel}</Button>
      </>}>
      <div className="space-y-4">
        <Field label="To-do">
          <Input autoFocus value={f.title} placeholder="What do you need to do?" onChange={(e) => set({ title: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
        </Field>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <Field label="Status">
            <Select value={f.status} onChange={(e) => set({ status: e.target.value as TodoStatus })}>
              {TODO_STATUSES.map((s) => <option key={s} value={s}>{s === "doing" && existing?.review ? "Review" : TODO_STATUS_LABEL[s]}</option>)}
            </Select>
          </Field>
          <Field label="Priority">
            <Select value={f.priority} onChange={(e) => set({ priority: e.target.value as Priority })}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_MARK[p]}  {PRIORITY_LABEL[p]}</option>)}
            </Select>
          </Field>
          <Field label="Due date" className="col-span-2 sm:col-span-1">
            <DateInput value={f.due_date ?? ""} min={(parent ?? linkedParent)?.start_date ?? undefined} max={(parent ?? linkedParent)?.due_date ?? undefined}
              onChange={(e) => set({ due_date: e.target.value || null })} />
          </Field>
        </div>

        {existing?.task ? (
          <div className="flex items-start gap-3 rounded-xl bg-slate-50 p-3 ring-1 ring-line-soft">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600 [&>svg]:size-4">{linkedParent ? <ListTree /> : <FolderKanban />}</span>
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-medium text-ink">{linkedParent ? `Subtask of "${linkedParent.title}"` : "Task in the project"}</p>
              <p className="truncate text-slate-500">{linkedProject ? `${linkedProject.code} · ${linkedProject.name}` : ""}</p>
              <p className="mt-1 text-xs text-slate-500">Changes here update the real {existing.kind}, which everyone on the project sees.</p>
            </div>
            <Button size="sm" icon={<ExternalLink className="size-3.5" />} onClick={() => { onClose(); openTask(existing.task!.id); }}>Open</Button>
          </div>
        ) : api.internId ? (
          <p className="flex items-start gap-1.5 rounded-xl bg-slate-50 p-3 text-xs text-slate-500 ring-1 ring-line-soft">
            <Lock className="mt-0.5 size-3 shrink-0" />
            {internName ? `${internName}, the person they report to, and Admins, Managers and Network Planners can see this to-do.` : "This intern's to-do list."}
            {" "}To give an intern project work, assign them a task in the project.
          </p>
        ) : (
          <div className="rounded-xl bg-slate-50 p-3 ring-1 ring-line-soft">
            <p className="mb-2 text-[13px] font-medium text-slate-600">Link to a project</p>
            <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-100 p-0.5" role="radiogroup" aria-label="Link">
              {([["private", "Keep private"], ["task", "As a task"], ["subtask", "As a subtask"]] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={kind === k} disabled={k !== "private" && !projects.length}
                  onClick={() => { setKind(k); if (k !== "subtask") setParentId(""); }}
                  className={cx("rounded-md px-2 py-1.5 text-[13px] font-medium disabled:opacity-40", kind === k ? "bg-white text-ink shadow-card ring-1 ring-line" : "text-slate-600 hover:text-ink")}>
                  {l}
                </button>
              ))}
            </div>
            {kind !== "private" && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Select aria-label="Project" value={projectId} onChange={(e) => { setProjectId(e.target.value); setParentId(""); }}
                  className={kind === "task" ? "sm:col-span-2" : undefined}>
                  <option value="">Pick a project</option>
                  {projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
                </Select>
                {kind === "subtask" && (
                  <Select aria-label="Main task" value={parentId} disabled={!projectId} onChange={(e) => setParentId(e.target.value)}>
                    <option value="">{!projectId ? "Pick a project first" : mainTasks.length ? "Pick the main task" : "This project has no tasks yet"}</option>
                    {mainTasks.map((t) => <option key={t.id} value={t.id}>{t.title}</option>)}
                  </Select>
                )}
              </div>
            )}
            <p className="mt-2 flex items-start gap-1.5 text-xs text-slate-500">
              {kind === "private"
                ? <><Lock className="mt-0.5 size-3 shrink-0" />Only you can see this to-do.</>
                : <>It becomes a real {kind} assigned to you, and everyone who can see the project sees it. It stays on your to-do list too.</>}
            </p>
            {parent && (parent.start_date || parent.due_date) && (
              <p className="mt-1 text-xs text-slate-500">The due date must be within the main task's dates: {fmtDate(parent.start_date) || "any start"} – {fmtDate(parent.due_date) || "no due date"}.</p>
            )}
            {!projects.length && <p className="mt-1 text-xs text-slate-500">You can't add tasks to any project, so to-dos stay private.</p>}
          </div>
        )}

        <Field label={existing?.task ? "Description" : "Notes"}>
          <Textarea value={f.notes} placeholder="Anything to remember" className="field-sizing-content min-h-20" onChange={(e) => set({ notes: e.target.value })} />
        </Field>
      </div>
    </Modal>
  );
}

/* ------------------------------- list ------------------------------- */

type Bucket = { key: string; title: string; tone?: string; items: TodoItem[] };

function buckets(list: TodoItem[]): Bucket[] {
  const t = todayIso();
  const open = sortItems(list.filter((x) => x.status !== "done"));
  return [
    { key: "late", title: "Overdue", tone: "text-red-600", items: open.filter((x) => x.due_date && x.due_date < t) },
    { key: "today", title: "Today", tone: "text-cta", items: open.filter((x) => x.due_date === t) },
    { key: "next", title: "Upcoming", items: open.filter((x) => x.due_date && x.due_date > t) },
    { key: "none", title: "No due date", items: open.filter((x) => !x.due_date) },
    { key: "done", title: "Done", items: sortItems(list.filter((x) => x.status === "done")) },
  ];
}

export function TodoListView({ list, api, onOpen, onQuickAdd, emptyText }: {
  list: TodoItem[]; api: TodoApi; onOpen: (t: TodoItem) => void; onQuickAdd: (title: string) => unknown; emptyText?: ReactNode;
}) {
  const [showDone, setShowDone] = useState(false);
  const groups = buckets(list);
  const open = list.filter((x) => x.status !== "done").length;
  return (
    <div className="overflow-hidden rounded-xl bg-white shadow-card ring-1 ring-line">
      <div className="border-b border-line-soft px-2 py-1.5 sm:px-3">
        <QuickAdd placeholder="Add a to-do: type it and press Enter" onAdd={onQuickAdd} />
      </div>
      {open === 0 && <p className="px-4 py-8 text-center text-sm text-slate-500">{emptyText ?? "Nothing to do. Nice."}</p>}
      {groups.map((g) => {
        if (!g.items.length) return null;
        const isDone = g.key === "done";
        return (
          <section key={g.key} className="border-t border-line-soft first-of-type:border-t-0">
            <button type="button" onClick={isDone ? () => setShowDone((s) => !s) : undefined} aria-expanded={isDone ? showDone : undefined}
              className={cx("flex w-full items-center gap-2 border-b border-line-soft bg-slate-50/70 px-3 py-1.5 text-left text-[13px] font-semibold text-slate-700 sm:px-4", !isDone && "cursor-default")}>
              {isDone && <ChevronRight className={cx("size-4 text-slate-400 transition-transform", showDone && "rotate-90")} />}
              <span className={g.tone}>{g.title}</span>
              <span className="font-normal text-slate-400">{g.items.length}</span>
            </button>
            {(!isDone || showDone) && (
              <div className="divide-y divide-line-soft">
                {g.items.map((t) => <TodoRow key={t.todo.id} item={t} api={api} onOpen={() => onOpen(t)} />)}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

/* ------------------------------- board ------------------------------ */

/** Board cards grouped by day: open cards by due date, done cards by the day they were finished. */
type DayGroup = { key: string; label: string; sub?: string; tone?: string; items: TodoItem[] };

function dayKey(t: TodoItem) {
  if (t.status === "done") {
    const c = t.task ? t.task.completed_at : t.todo.completed_at;
    return c ? format(new Date(c), "yyyy-MM-dd") : t.due_date ?? "";
  }
  return t.due_date ?? "";
}

function dayGroups(col: TodoItem[], done: boolean): DayGroup[] {
  const t0 = todayIso();
  const tomorrow = format(addDays(new Date(), 1), "yyyy-MM-dd");
  const yesterday = format(subDays(new Date(), 1), "yyyy-MM-dd");
  const map = new Map<string, TodoItem[]>();
  for (const t of col) { const k = dayKey(t); map.set(k, [...(map.get(k) ?? []), t]); }
  const keys = [...map.keys()].sort((a, b) => (!a ? 1 : !b ? -1 : done ? b.localeCompare(a) : a.localeCompare(b)));
  return keys.map((k) => {
    if (!k) return { key: "none", label: "No date", items: map.get(k)! };
    const d = parseISO(k);
    const name = k === t0 ? "Today" : k === tomorrow ? "Tomorrow" : k === yesterday ? "Yesterday" : format(d, "EEE d MMM");
    const sub = name === format(d, "EEE d MMM") ? (d.getFullYear() !== new Date().getFullYear() ? format(d, "yyyy") : undefined) : format(d, "EEE d MMM");
    const tone = done ? undefined : k < t0 ? "text-red-600" : k === t0 ? "text-cta" : undefined;
    return { key: k, label: name, sub, tone, items: map.get(k)! };
  });
}

export function TodoBoardView({ list, api, onOpen }: { list: TodoItem[]; api: TodoApi; onOpen: (t: TodoItem) => void }) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<TodoStatus | null>(null);
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-4 scroll-thin sm:mx-0 sm:px-0">
      <div className="grid min-w-[780px] grid-cols-3 gap-3">
        {TODO_STATUSES.map((status) => {
          const col = sortItems(list.filter((t) => t.status === status));
          const groups = dayGroups(col, status === "done");
          return (
            <div key={status}
              onDragOver={(e) => { if (dragId) { e.preventDefault(); setOver(status); } }}
              onDragLeave={() => setOver(null)}
              onDrop={(e) => {
                e.preventDefault(); setOver(null);
                const t = list.find((x) => x.todo.id === dragId);
                setDragId(null);
                if (t) api.setStatus(t, status);
              }}
              className={cx("flex min-h-[55vh] flex-col rounded-xl bg-slate-100/70 p-2 ring-1 ring-line-soft transition", over === status && "bg-brand-50 ring-2 ring-brand-200")}>
              <div className="flex items-center gap-2 px-1.5 pt-1 pb-2 text-sm font-semibold text-slate-700">
                <span className={cx("size-2.5 rounded-full", TODO_STATUS_DOT[status])} />{TODO_STATUS_LABEL[status]}
                <span className="font-normal text-slate-400">{col.length}</span>
              </div>
              <div className="flex flex-col gap-2">
                {groups.map((g) => (
                  <section key={g.key} aria-label={g.sub ? `${g.label}, ${g.sub}` : g.label} className="flex flex-col gap-2">
                    <h3 className="flex items-center gap-1.5 px-1.5 pt-1 text-xs font-semibold text-slate-600">
                      <CalendarDays className={cx("size-3.5 shrink-0 text-slate-400", g.tone)} />
                      <span className={g.tone}>{status === "done" && g.key !== "none" ? `Done ${g.label === "Today" || g.label === "Yesterday" ? g.label.toLowerCase() : g.label}` : g.label}</span>
                      {g.sub && <span className="font-normal text-slate-400">{g.sub}</span>}
                      <span className="ml-auto font-normal text-slate-400 tabular-nums">{g.items.length}</span>
                    </h3>
                    {g.items.map((t) => (
                      <article key={t.todo.id} draggable onDragStart={() => setDragId(t.todo.id)} onDragEnd={() => { setDragId(null); setOver(null); }}
                        onClick={() => onOpen(t)} aria-label={t.title}
                        className={cx("cursor-pointer rounded-xl bg-white p-3 shadow-card ring-1 ring-line hover:shadow-md hover:ring-slate-300", dragId === t.todo.id && "opacity-50")}>
                        <div className="flex items-start gap-2">
                          <span className="pt-px"><CheckButton item={t} api={api} /></span>
                          <p className={cx("min-w-0 flex-1 text-sm font-medium", t.status === "done" && "text-slate-400 line-through")}>{t.title}</p>
                        </div>
                        {t.task && <div className="mt-2 flex min-w-0"><TodoLink item={t} /></div>}
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                          <span className="flex items-center gap-1.5">
                            <Pill className={PRIORITY_STYLE[t.priority]}><span className="mr-1 font-semibold tracking-tight">{PRIORITY_MARK[t.priority]}</span>{PRIORITY_LABEL[t.priority]}</Pill>
                            {t.review && <Pill className="bg-violet-100/70 text-violet-700 ring-transparent">Review</Pill>}
                          </span>
                          <span className="flex items-center gap-1.5">
                            {t.notes.trim() && <StickyNote className="size-3.5 text-slate-400" aria-label="Has notes" />}
                            <DueText item={t} />
                          </span>
                        </div>
                      </article>
                    ))}
                  </section>
                ))}
                <div className="pt-1"><QuickAdd placeholder="Add to-do" onAdd={(title) => api.quickAdd(title, status)} /></div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export type { Todo };
