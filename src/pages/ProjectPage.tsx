import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { addDays, differenceInCalendarDays, eachMonthOfInterval, eachWeekOfInterval, format, max as maxDate, min as minDate, startOfDay } from "date-fns";
import { List, KanbanSquare, GanttChart, Users, Pencil, Trash2, Download, ArrowLeft, CalendarRange, X, Lock, ChevronLeft, ChevronRight, Copy as CopyIcon, GripVertical, Upload, Plus, ChevronDown, FileStack, Rocket, ListTree } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
import {
  PRIORITIES, PRIORITY_LABEL, PRIORITY_MARK, PRIORITY_STYLE, PROJECT_STATUSES, PROJECT_STATUS_LABEL, PROJECT_STATUS_STYLE, ROLE_LABEL, TASK_STATUSES, TASK_STATUS_DOT,
  TASK_STATUS_LABEL, fmtDate, toDate,
} from "../lib/format";
import { progressOf, today } from "../lib/metrics";
import { canAddTask, canApprove, canContribute, canDeleteProject, canEditProject, canManageProject, isManager } from "../lib/perms";
import { ApprovalBanner, ApprovalPill } from "../components/Approval";
import { exportToExcel } from "../lib/excel";
import type { Priority, ProjectStatus, Task, TaskStatus } from "../lib/types";
import { Avatar, Button, Card, EmptyState, IconButton, Pill, Select, Spinner, Tabs, cx, useConfirm } from "../components/ui";
import { ProjectForm } from "../components/ProjectForm";
import { TemplateForm } from "../components/TemplateForm";
import { useToast } from "../components/Toast";
import { planDays } from "./Templates";
import { CopyProjectModal } from "../components/CopyProjectModal";
import { ImportTasksModal } from "../components/ImportTasksModal";
import { TaskNumber, TaskRow, TaskTableHeader, TrialSubtaskRow } from "../components/TaskRow";
import { DueBadge, QuickAdd, useOpenTask, useStatusChange } from "../components/TaskPanel";
import { PeoplePicker } from "../components/pickers";
import type { ReactNode } from "react";

type View = "list" | "board" | "timeline" | "people";

/** The quick-add box the "Add task" button jumps to (list: first group, board: To do column). */
const ADD_TASK_INPUT = "add-task-input";

export default function ProjectPage() {
  const { id = "" } = useParams();
  const store = useStore();
  const { me } = useAuth();
  const nav = useNavigate();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const view = (params.get("view") as View) || "list";
  const setView = (v: View) => { const p = new URLSearchParams(params); p.set("view", v); p.delete("task"); setParams(p, { replace: true }); };
  const [editOpen, setEditOpen] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const onTemplatesPage = useLocation().pathname.startsWith("/templates");
  const [ownerFilter, setOwnerFilter] = useState("");
  const [prioFilter, setPrioFilter] = useState<"" | Priority>("");
  const [hideDone, setHideDone] = useState(false);

  const project = store.projectById.get(id);
  const members = store.membersOf(id);
  const allTasks = useMemo(() => store.tasks.filter((t) => t.project_id === id), [store.tasks, id]);
  const filtered = useMemo(() => allTasks.filter((t) =>
    (!ownerFilter || (ownerFilter === "none" ? !t.owner_id : t.owner_id === ownerFilter))
    && (!prioFilter || t.priority === prioFilter)
    && (!hideDone || t.status !== "done")), [allTasks, ownerFilter, prioFilter, hideDone]);

  if (!store.ready) return <Spinner />;
  if (!project) {
    return onTemplatesPage
      ? <EmptyState title="Template not found" text="It may have been deleted." action={<Link to="/templates" className="font-semibold text-cta">Back to templates</Link>} />
      : <EmptyState title="Project not found" text="It may have been deleted." action={<Link to="/projects" className="font-semibold text-cta">Back to projects</Link>} />;
  }
  // a template opened from a project link (or the other way round) goes to its own page
  if (!!project.is_template !== onTemplatesPage) {
    return <Navigate to={`/${project.is_template ? "templates" : "projects"}/${project.id}${window.location.search}`} replace />;
  }
  if (project.is_template) return <TemplatePage key={project.id} />;

  const canEdit = canEditProject(me, project, members);
  const canAdd = canAddTask(me, project, members);
  const canManage = canManageProject(me, project);
  const cat = project.category_id ? store.categoryById.get(project.category_id) : undefined;
  const lead = project.lead_id ? store.profileById.get(project.lead_id) : undefined;
  const prog = progressOf(project.id, store.tasks);
  const owners = [...new Set(allTasks.map((t) => t.owner_id).filter(Boolean) as string[])].map((o) => store.profileById.get(o)).filter(Boolean);

  async function del() {
    const ok = await confirm({
      title: `Delete ${project!.code}?`, danger: true, confirm: "Delete project",
      text: `"${project!.name}" and all ${allTasks.length} of its tasks, comments and files will be permanently deleted. To keep the history, set the status to Cancelled instead.`,
    });
    if (!ok) return;
    const { data: files } = await supabase.from("attachments").select("storage_path, task_id").in("task_id", allTasks.map((t) => t.id));
    const r = await store.mutate(() => supabase.from("projects").delete().eq("id", project!.id).select("id"), { success: "Project deleted" });
    if (r && files?.length) await supabase.storage.from("attachments").remove(files.map((f) => f.storage_path));
    if (r) nav("/projects");
  }

  return (
    <div className="mx-auto max-w-[1400px]">
      <Link to="/projects" className="mb-2 inline-flex items-center gap-1 text-[13px] font-medium text-slate-500 hover:text-ink"><ArrowLeft className="size-4" />Projects</Link>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
            <span className="font-mono text-xs">{project.code}</span>
            {cat && <span className="flex items-center gap-1.5 font-medium text-slate-600"><span className="size-2.5 rounded-[3px]" style={{ background: cat.color }} />{cat.name}</span>}
            <ApprovalPill project={project} />
          </div>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-ink sm:text-2xl">{project.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-600">
            {canManage ? (
              <label className={cx("relative inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full pr-2 pl-2.5 text-[13px] font-semibold focus-within:ring-2 focus-within:ring-navy-400", PROJECT_STATUS_STYLE[project.status])}>
                {PROJECT_STATUS_LABEL[project.status]}
                <ChevronDown className="size-3.5 opacity-70" />
                <select aria-label="Project status" value={project.status} className="absolute inset-0 cursor-pointer appearance-none opacity-0"
                  onChange={(e) => store.patchProject(project.id, { status: e.target.value as ProjectStatus })}>
                  {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABEL[s]}</option>)}
                </select>
              </label>
            ) : <StatusText s={project.status} />}
            <span className="flex items-center gap-1.5"><Avatar person={lead} size={22} />{lead ? `Lead: ${lead.full_name}` : "No lead"}</span>
            <span className="flex items-center gap-1.5"><CalendarRange className="size-4 text-slate-400" />{fmtDate(project.start_date) || "?"} – {fmtDate(project.end_date) || "open"}</span>
            <span className="flex items-center gap-2">
              <span className="h-1.5 w-28 overflow-hidden rounded-full bg-slate-200/70"><span className="block h-full rounded-full bg-emerald-500" style={{ width: `${prog.pct}%` }} /></span>
              {prog.done}/{prog.total} done
            </span>
          </div>
          {project.description && <p className="mt-3 max-w-3xl text-sm whitespace-pre-wrap text-slate-600">{project.description}</p>}
        </div>
        <div className="flex gap-2">
          {canAdd && <Button title="Import tasks" icon={<Upload className="size-4" />} onClick={() => setImportOpen(true)}><span className="max-sm:sr-only">Import</span></Button>}
          <Button title="Download as Excel" icon={<Download className="size-4" />} onClick={() => exportToExcel(`${project.code}.xlsx`, [project], allTasks, store)}><span className="max-sm:sr-only">Excel</span></Button>
          {canContribute(me) && <Button title="Copy project" icon={<CopyIcon className="size-4" />} onClick={() => setCopyOpen(true)}><span className="max-sm:sr-only">Copy</span></Button>}
          {canManage && <Button title="Edit project" icon={<Pencil className="size-4" />} onClick={() => setEditOpen(true)}><span className="max-sm:sr-only">Edit</span></Button>}
          {canDeleteProject(me) && <IconButton label="Delete project" onClick={del} className="size-9 bg-white shadow-card ring-1 ring-line hover:text-red-600"><Trash2 className="size-4" /></IconButton>}
        </div>
      </div>

      <ApprovalBanner project={project} />

      <Tabs value={view} onChange={setView} tabs={[
        { id: "list", label: "List", icon: <List className="size-4" /> },
        { id: "board", label: "Board", icon: <KanbanSquare className="size-4" /> },
        { id: "timeline", label: "Timeline", icon: <GanttChart className="size-4" /> },
        { id: "people", label: `People (${members.size})`, icon: <Users className="size-4" /> },
      ]} />

      {view !== "people" && (
        <div className="my-3 flex flex-wrap items-center gap-2">
          <Select aria-label="Filter by owner" value={ownerFilter} onChange={(e) => setOwnerFilter(e.target.value)} className="h-8 w-auto py-1 text-[13px]">
            <option value="">Everyone</option>
            {owners.map((p) => <option key={p!.id} value={p!.id}>{p!.full_name}</option>)}
            <option value="none">Unassigned</option>
          </Select>
          <Select aria-label="Filter by priority" value={prioFilter} onChange={(e) => setPrioFilter(e.target.value as Priority | "")} className="h-8 w-auto py-1 text-[13px]">
            <option value="">Any priority</option>
            {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
          </Select>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input type="checkbox" checked={hideDone} onChange={(e) => setHideDone(e.target.checked)} className="size-4 accent-brand-500" /> Hide done
          </label>
          {!canEdit && <span className="text-xs text-slate-500">{canAdd ? "You can add tasks here. Adding one makes you part of this project." : "View only."}</span>}
          {canAdd && (
            <Button variant="primary" icon={<Plus className="size-4" />} className="ml-auto"
              onClick={() => {
                if (view === "timeline") setView("list");
                setTimeout(() => { const el = document.getElementById(ADD_TASK_INPUT); el?.scrollIntoView({ block: "center", behavior: "smooth" }); el?.focus({ preventScroll: true }); }, 50);
              }}>Add task</Button>
          )}
        </div>
      )}

      {view === "list" && <ListView projectId={project.id} tasks={filtered} canEdit={canEdit} canAdd={canAdd} />}
      {view === "board" && <BoardView projectId={project.id} tasks={filtered} canEdit={canEdit} canAdd={canAdd} />}
      {view === "timeline" && <TimelineView tasks={filtered} range={{ start: project.start_date, end: project.end_date }} />}
      {view === "people" && <PeopleView projectId={project.id} canManage={canManage} />}

      <ProjectForm open={editOpen} onClose={() => setEditOpen(false)} project={project} />
      <CopyProjectModal open={copyOpen} onClose={() => setCopyOpen(false)} project={project} />
      <ImportTasksModal open={importOpen} onClose={() => setImportOpen(false)} project={project} />
    </div>
  );
}

/* ---------------------------- Template ---------------------------- */
/** A project template's page: its tasks and subtasks (List and Timeline), no status, approval or progress. */
function TemplatePage() {
  const { id = "" } = useParams();
  const store = useStore();
  const { me } = useAuth();
  const nav = useNavigate();
  const confirm = useConfirm();
  const [params, setParams] = useSearchParams();
  const view = params.get("view") === "timeline" ? "timeline" : "list";
  const setView = (v: "list" | "timeline") => { const p = new URLSearchParams(params); p.set("view", v); p.delete("task"); setParams(p, { replace: true }); };
  const [editOpen, setEditOpen] = useState(false);
  const [useOpen, setUseOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const toast = useToast();
  const tpl = store.projectById.get(id)!;
  const members = store.membersOf(id);
  const tasks = useMemo(() => store.tasks.filter((t) => t.project_id === id), [store.tasks, id]);
  const canEdit = canEditProject(me, tpl, members);
  const canAdd = canAddTask(me, tpl, members);
  const canChange = canManageProject(me, tpl);
  const canDelete = isManager(me) || canApprove(me) || (canContribute(me) && tpl.created_by === me?.id);
  const cat = tpl.category_id ? store.categoryById.get(tpl.category_id) : undefined;
  const author = tpl.created_by ? store.profileById.get(tpl.created_by) : undefined;
  const main = tasks.filter((t) => !t.parent_id).length;
  const days = planDays(tasks);

  async function del() {
    const ok = await confirm({
      title: `Delete the template "${tpl.name}"?`, danger: true, confirm: "Delete template",
      text: "The template and its tasks are deleted. Projects already started from it are not changed.",
    });
    if (!ok) return;
    const r = await store.mutate(() => supabase.from("projects").delete().eq("id", tpl.id).select("id"), { success: "Template deleted" });
    if (r && Array.isArray(r) && r.length === 0) { toast.error("You don't have permission to delete this template."); return; }
    if (r) nav("/templates");
  }

  return (
    <div className="mx-auto max-w-[1400px]">
      <Link to="/templates" className="mb-2 inline-flex items-center gap-1 text-[13px] font-medium text-slate-500 hover:text-ink"><ArrowLeft className="size-4" />Project Templates</Link>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500">
            <span className="inline-flex items-center gap-1 rounded-full bg-brand-50 px-2 py-0.5 text-xs font-semibold text-brand-700 ring-1 ring-brand-100"><FileStack className="size-3.5" />Template</span>
            {cat && <span className="flex items-center gap-1.5 font-medium text-slate-600"><span className="size-2.5 rounded-[3px]" style={{ background: cat.color }} />{cat.name}</span>}
          </div>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-ink sm:text-2xl">{tpl.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-slate-600">
            <span className="flex items-center gap-1.5"><ListTree className="size-4 text-slate-400" />{main} task{main === 1 ? "" : "s"}{tasks.length > main ? ` · ${tasks.length - main} subtask${tasks.length - main === 1 ? "" : "s"}` : ""}</span>
            {days > 0 && <span className="flex items-center gap-1.5"><CalendarRange className="size-4 text-slate-400" />{days} day{days === 1 ? "" : "s"} plan{tpl.start_date ? `, day 1 is ${fmtDate(tpl.start_date)}` : ""}</span>}
            {author && <span className="flex items-center gap-1.5"><Avatar person={author} size={22} />Made by {author.full_name}</span>}
          </div>
          {tpl.description && <p className="mt-3 max-w-3xl text-sm whitespace-pre-wrap text-slate-600">{tpl.description}</p>}
        </div>
        <div className="flex gap-2">
          {canAdd && <Button title="Import tasks" icon={<Upload className="size-4" />} onClick={() => setImportOpen(true)}><span className="max-sm:sr-only">Import</span></Button>}
          {canChange && <Button title="Edit template" icon={<Pencil className="size-4" />} onClick={() => setEditOpen(true)}><span className="max-sm:sr-only">Edit</span></Button>}
          {canDelete && <IconButton label="Delete template" onClick={del} className="size-9 bg-white shadow-card ring-1 ring-line hover:text-red-600"><Trash2 className="size-4" /></IconButton>}
          {canContribute(me) && <Button variant="primary" title="Start a new project from this template" icon={<Rocket className="size-4" />} onClick={() => setUseOpen(true)}>Use template</Button>}
        </div>
      </div>

      <Tabs value={view} onChange={setView} tabs={[
        { id: "list", label: "List", icon: <List className="size-4" /> },
        { id: "timeline", label: "Timeline", icon: <GanttChart className="size-4" /> },
      ]} />

      <div className="my-3 flex flex-wrap items-center gap-2">
        <span className="text-sm text-slate-500">Set each task's dates, owner and predecessors here. A new project copies them, with dates moved to its start date.</span>
        {canAdd && (
          <Button variant="primary" icon={<Plus className="size-4" />} className="ml-auto"
            onClick={() => {
              if (view === "timeline") setView("list");
              setTimeout(() => { const el = document.getElementById(ADD_TASK_INPUT); el?.scrollIntoView({ block: "center", behavior: "smooth" }); el?.focus({ preventScroll: true }); }, 50);
            }}>Add task</Button>
        )}
      </div>

      {view === "list" && <ListView projectId={tpl.id} tasks={tasks} canEdit={canEdit} canAdd={canAdd} template />}
      {view === "timeline" && <TimelineView tasks={tasks} />}

      <TemplateForm open={editOpen} onClose={() => setEditOpen(false)} template={tpl} />
      <ProjectForm open={useOpen} onClose={() => setUseOpen(false)} fromTemplate={tpl.id} />
      <ImportTasksModal open={importOpen} onClose={() => setImportOpen(false)} project={tpl} />
    </div>
  );
}

function StatusText({ s }: { s: ProjectStatus }) {
  return <span className="font-medium text-slate-800">{PROJECT_STATUS_LABEL[s]}</span>;
}

/* ------------------------------ List ------------------------------ */
type Group = { key: string; title: string; dot?: string; status?: TaskStatus; tasks: Task[] };

function ListView({ projectId, tasks, canEdit, canAdd, template }: { projectId: string; tasks: Task[]; canEdit: boolean; canAdd: boolean; template?: boolean }) {
  const { me } = useAuth();
  const store = useStore();
  const [groupBy, setGroupBy] = useState<"none" | "status">(() => (localStorage.getItem("i2l-group") === "status" ? "status" : "none"));
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const ids = new Set(tasks.map((t) => t.id));
  // subtasks sit under their parent; orphans (parent filtered out) show at top level
  const topLevel = tasks.filter((t) => !t.parent_id || !ids.has(t.parent_id));
  const toggle = (set: Set<string>, id: string, fn: (s: Set<string>) => void) => { const n = new Set(set); if (n.has(id)) n.delete(id); else n.add(id); fn(n); };
  const drag = useTaskReorder(projectId);
  const setMode = (m: "none" | "status") => { setGroupBy(m); try { localStorage.setItem("i2l-group", m); } catch { /* ignore */ } };

  // a task row, then (when opened) its subtasks and trials linked as subtasks, at every level
  const renderTree = (t: Task, depth: number): ReactNode => {
    const subs = tasks.filter((s) => s.parent_id === t.id);
    const trialSubs = store.taskTrials.filter((l) => l.task_id === t.id && l.kind === "subtask");
    const hasSubs = subs.length + trialSubs.length > 0;
    const open = hasSubs && expanded.has(t.id);
    return (
      <div key={t.id}>
        <div {...drag.rowProps(t)}>
          <TaskRow task={t} canEdit={canEdit} depth={depth} expanded={open} dragHandle={canEdit && drag.handle(t)}
            onToggleExpand={hasSubs ? () => toggle(expanded, t.id, setExpanded) : undefined} />
        </div>
        {open && subs.map((s) => renderTree(s, depth + 1))}
        {open && trialSubs.map((l) => (
          <TrialSubtaskRow key={l.trial_id} trial={l.trial} projectId={projectId} depth={depth + 1} gripSpace={canEdit} />
        ))}
      </div>
    );
  };

  const groups: Group[] = groupBy === "status"
    ? TASK_STATUSES.map((st) => ({ key: st, title: TASK_STATUS_LABEL[st], dot: TASK_STATUS_DOT[st], status: st, tasks: topLevel.filter((t) => t.status === st) }))
    : [{ key: "all", title: "Tasks", tasks: topLevel }];

  return (
    <div>
      <div className="mb-2 flex items-center gap-2 text-sm">
        <span className="text-slate-500">Show</span>
        <span className="inline-flex rounded-lg bg-slate-100 p-0.5">
        {(["none", "status"] as const).map((m) => (
          <button key={m} onClick={() => setMode(m)} aria-pressed={groupBy === m}
            className={cx("rounded-md px-2.5 py-1 font-medium", groupBy === m ? "bg-white text-ink shadow-card ring-1 ring-line" : "text-slate-600 hover:text-ink")}>
            {m === "none" ? "All tasks" : "By status"}
          </button>
        ))}
        </span>
      </div>
      <Card className="overflow-hidden">
        <TaskTableHeader />
        {groups.map((g, gi) => {
          const isCollapsed = collapsed.has(g.key);
          return (
            <div key={g.key}>
              {groupBy === "status" && (
                <div className="flex items-center gap-2 border-b border-line-soft bg-slate-50/70 px-3 py-1.5">
                  <button onClick={() => toggle(collapsed, g.key, setCollapsed)} aria-expanded={!isCollapsed}
                    className="flex min-w-0 flex-1 items-center gap-2 py-0.5 text-left text-sm font-semibold text-slate-800">
                    <ChevronRight className={cx("size-4 shrink-0 text-slate-400 transition-transform", !isCollapsed && "rotate-90")} />
                    {g.dot && <span className={cx("size-2.5 rounded-full", g.dot)} />}
                    <span className="truncate">{g.title}</span>
                    <span className="font-normal text-slate-400">{g.tasks.length}</span>
                  </button>
                </div>
              )}
              {!isCollapsed && (
                <>
                  {g.tasks.map((t) => renderTree(t, 0))}
                  {groupBy === "none" && g.tasks.length === 0 && (
                    <p className="px-4 pt-6 pb-3 text-center text-sm text-slate-500">No tasks yet.{canAdd ? " Type the first task's name below and press Enter." : ""}</p>
                  )}
                  {canAdd && (
                    <div className="border-b border-line-soft py-1.5 pr-3 pl-7">
                      <QuickAdd inputId={gi === 0 ? ADD_TASK_INPUT : undefined} placeholder={groupBy === "status" ? `Add a task to ${g.title}…` : "Add a task: type a name and press Enter"}
                        onAdd={(title) => store.mutate(() => supabase.from("tasks").insert({
                          project_id: projectId, title, owner_id: template ? null : me?.id ?? null, ...(g.status ? { status: g.status } : {}),
                        }))} />
                    </div>
                  )}
                </>
              )}
            </div>
          );
        })}
      </Card>
      {canAdd && <p className="mt-2 text-xs text-slate-500">Open a task to add subtasks under it. Tasks with subtasks have an arrow to show them.{canEdit ? " Drag the dots on the left to change the order." : ""}</p>}
    </div>
  );
}

/**
 * Drag to reorder: press the grip and move up or down (mouse, pen or touch).
 * A task moves among its siblings: main tasks among main tasks, subtasks inside their main task.
 */
function useTaskReorder(projectId: string) {
  const store = useStore();
  const [drag, setDrag] = useState<{ id: string; parent: string | null; overId: string | null; before: boolean } | null>(null);
  const live = useRef(drag);
  live.current = drag;

  function finish() {
    const d = live.current;
    setDrag(null);
    if (!d || !d.overId || d.overId === d.id) return;
    const siblings = store.tasks.filter((t) => t.project_id === projectId && (t.parent_id ?? null) === d.parent && t.id !== d.id);
    const moved = store.taskById.get(d.id);
    let i = siblings.findIndex((t) => t.id === d.overId);
    if (!moved || i < 0) return;
    if (!d.before) i += 1;
    const list = [...siblings.slice(0, i), moved, ...siblings.slice(i)];
    const prev = list[i - 1]?.sort_order, next = list[i + 1]?.sort_order;
    let orders: { id: string; sort_order: number }[];
    if (prev === undefined && next !== undefined) orders = [{ id: moved.id, sort_order: next - 1024 }];
    else if (next === undefined && prev !== undefined) orders = [{ id: moved.id, sort_order: prev + 1024 }];
    else if (prev !== undefined && next !== undefined && next - prev > 1e-6) orders = [{ id: moved.id, sort_order: (prev + next) / 2 }];
    else {
      // equal neighbours: number the whole list again
      const base = list[0]?.sort_order ?? 0;
      orders = list.map((t, k) => ({ id: t.id, sort_order: base + k * 1024 })).filter((o) => o.sort_order !== store.taskById.get(o.id)?.sort_order);
    }
    store.reorderTasks(orders);
  }

  function start(e: React.PointerEvent, t: Task) {
    e.preventDefault();
    const parent = t.parent_id ?? null;
    setDrag({ id: t.id, parent, overId: null, before: true });
    const move = (ev: PointerEvent) => {
      const row = (document.elementFromPoint(ev.clientX, ev.clientY) as HTMLElement | null)?.closest<HTMLElement>("[data-drag-id]");
      if (!row || (row.dataset.dragParent || null) !== parent) return;
      const r = row.getBoundingClientRect();
      const next = { id: t.id, parent, overId: row.dataset.dragId!, before: ev.clientY < r.top + r.height / 2 };
      const cur = live.current;
      if (!cur || cur.overId !== next.overId || cur.before !== next.before) setDrag(next);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      finish();
    };
    const cancel = () => { live.current = null; up(); };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
  }

  return {
    rowProps: (t: Task) => ({
      "data-drag-id": t.id,
      "data-drag-parent": t.parent_id ?? "",
      className: cx("relative", drag?.id === t.id && "opacity-50",
        drag && drag.overId === t.id && drag.id !== t.id && (drag.before
          ? "before:absolute before:inset-x-0 before:-top-px before:z-10 before:h-0.5 before:bg-brand-500"
          : "after:absolute after:inset-x-0 after:-bottom-px after:z-10 after:h-0.5 after:bg-brand-500")),
    }),
    handle: (t: Task) => (
      <span role="button" tabIndex={-1} aria-label={`Drag to move "${t.title}"`} title="Drag to change the order"
        onPointerDown={(e) => start(e, t)}
        className="-ml-1 flex shrink-0 cursor-grab touch-none items-center text-slate-300 opacity-60 group-hover:opacity-100 hover:text-slate-500 active:cursor-grabbing">
        <GripVertical className="size-4" />
      </span>
    ),
  };
}

/* ------------------------------ Board ------------------------------ */
function BoardView({ projectId, tasks, canEdit, canAdd }: { projectId: string; tasks: Task[]; canEdit: boolean; canAdd: boolean }) {
  const { me } = useAuth();
  const store = useStore();
  const openTask = useOpenTask();
  const changeStatus = useStatusChange();
  const [dragId, setDragId] = useState<string | null>(null);
  const [over, setOver] = useState<TaskStatus | null>(null);
  const cards = tasks.filter((t) => !t.parent_id);

  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-4 scroll-thin sm:mx-0 sm:px-0">
      <div className="grid min-w-[1000px] grid-cols-4 gap-3">
        {TASK_STATUSES.map((status) => {
          const col = cards.filter((t) => t.status === status);
          return (
            <div key={status}
              onDragOver={(e) => { if (canEdit && dragId) { e.preventDefault(); setOver(status); } }}
              onDragLeave={() => setOver(null)}
              onDrop={async (e) => {
                e.preventDefault(); setOver(null);
                const t = dragId ? store.taskById.get(dragId) : undefined;
                setDragId(null);
                if (t && t.status !== status) await changeStatus(t, status);
              }}
              className={cx("flex min-h-[60vh] flex-col rounded-xl bg-slate-100/70 p-2 ring-1 ring-line-soft transition", over === status && "bg-navy-50 ring-2 ring-navy-200")}>
              <div className="flex items-center gap-2 px-1.5 pt-1 pb-2 text-sm font-semibold text-slate-700">
                <span className={cx("size-2.5 rounded-full", TASK_STATUS_DOT[status])} />{TASK_STATUS_LABEL[status]}
                <span className="font-normal text-slate-400">{col.length}</span>
              </div>
              <div className="flex flex-col gap-2">
                {col.map((t) => {
                  const owner = t.owner_id ? store.profileById.get(t.owner_id) : undefined;
                  const subs = store.tasks.filter((s) => s.parent_id === t.id);
                  const blocked = t.status !== "done" && (() => { const b = store.blockersOf(t.id); return b.tasks.length + b.trials.length > 0; })();
                  return (
                    <article key={t.id} draggable={canEdit} onDragStart={() => setDragId(t.id)} onDragEnd={() => { setDragId(null); setOver(null); }}
                      onClick={() => openTask(t.id)} aria-label={t.title}
                      className={cx("cursor-pointer rounded-xl bg-white p-3 shadow-card ring-1 ring-line hover:shadow-md hover:ring-slate-300", dragId === t.id && "opacity-50")}>
                      <p className={cx("text-sm font-medium", t.status === "done" && "text-slate-400 line-through")}><TaskNumber id={t.id} />{t.title}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        <Pill className={PRIORITY_STYLE[t.priority]}><span className="mr-1 font-semibold tracking-tight">{PRIORITY_MARK[t.priority]}</span>{PRIORITY_LABEL[t.priority]}</Pill>
                        {blocked && <Pill className="bg-amber-50 text-amber-800 ring-amber-200"><Lock className="size-3" />Waiting</Pill>}
                        {subs.length > 0 && <span className="text-xs text-slate-500">{subs.filter((s) => s.status === "done").length}/{subs.length} subtasks</span>}
                      </div>
                      <div className="mt-2 flex items-center justify-between">
                        <DueBadge task={t} />
                        <span className="flex min-w-0 items-center gap-1.5">
                          {t.intern_name && owner?.role === "intern" && <span className="truncate text-xs text-sky-600">{t.intern_name}</span>}
                          <Avatar person={owner} size={24} />
                        </span>
                      </div>
                    </article>
                  );
                })}
                {canAdd && (
                  <div className="pt-1">
                    <QuickAdd inputId={status === "todo" ? ADD_TASK_INPUT : undefined} placeholder="Add task" onAdd={(title) => store.mutate(() => supabase.from("tasks").insert({ project_id: projectId, title, status, owner_id: me?.id ?? null }))} />
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ------------------------------ Timeline ------------------------------ */
const ROW_H = 34;
/** Narrowest timeline bar that still fits the 14px owner avatar plus its padding. */
const BAR_AVATAR_MIN = 24;
/** Time frames for the project timeline: how many months fit on screen (the rest scrolls). */
type Frame = 1 | 3 | 6 | 12;
const FRAMES: Frame[] = [1, 3, 6, 12];
/** Scrolls through time like the dashboard timeline: it covers the whole project and keeps going to the right. */
function TimelineView({ tasks, range }: { tasks: Task[]; range?: { start: string | null; end: string | null } }) {
  const store = useStore();
  const openTask = useOpenTask();
  // a narrower task column on phones leaves room for the dates
  const NAME_COL = typeof window !== "undefined" && window.innerWidth < 640 ? 150 : 260;
  const [showLinks, setShowLinks] = useState(() => { try { return localStorage.getItem("i2l.timelineLinks") !== "off"; } catch { return true; } });
  const [hover, setHover] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLDivElement>(null);
  const placed = useRef(false);
  // weeks added on the right as the person scrolls, so the timeline keeps going
  const [more, setMore] = useState(0);
  // which part of the track (in px) is on screen, so bars scrolled out of view can leave a hint
  const [view, setView] = useState({ l: 0, r: 0 });
  // time frame: how many months fit on screen (remembered on this device)
  const [frame, setFrame] = useState<Frame>(() => { try { const v = Number(localStorage.getItem("i2l.projectTimelineFrame")); return (FRAMES.includes(v as Frame) ? v : 3) as Frame; } catch { return 3; } });
  // main tasks (and subtasks with their own subtasks) folded away, remembered on this device
  const [folded, setFolded] = useState<Set<string>>(() => { try { return new Set(JSON.parse(localStorage.getItem("i2l.timelineFolded") || "[]") as string[]); } catch { return new Set(); } });
  const saveFolded = (next: Set<string>) => { setFolded(next); try { localStorage.setItem("i2l.timelineFolded", JSON.stringify([...next])); } catch { /* ignore */ } };
  const toggleFold = (id: string) => { const next = new Set(folded); if (next.has(id)) next.delete(id); else next.add(id); saveFolded(next); };
  const viewW = view.r - view.l;
  const DAY_W = viewW > 0 ? Math.max(1.5, viewW / (frame * 30.44)) : 18;
  // Keep the same date at the left edge when the time frame (or the screen width) changes.
  // (Remembered in days, because the browser clamps the scroll position as soon as the track shrinks.)
  const leftDays = useRef<number | null>(null);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && leftDays.current !== null) el.scrollLeft = leftDays.current * DAY_W;
  }, [DAY_W]);
  const measure = () => {
    const el = scroller.current; if (!el) return;
    const l = el.scrollLeft, r = el.scrollLeft + el.clientWidth - NAME_COL;
    setView((o) => (Math.abs(o.l - l) < 2 && Math.abs(o.r - r) < 2 ? o : { l, r }));
  };
  const onScroll = () => {
    const el = scroller.current; if (!el) return;
    leftDays.current = el.scrollLeft / DAY_W;
    measure();
    if (el.scrollLeft + el.clientWidth > el.scrollWidth - Math.max(8 * 7 * DAY_W, el.clientWidth) && more < 520) setMore((m) => m + 26);
  };
  useEffect(() => {
    const el = scroller.current; if (!el) return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  });
  // A mouse wheel over the date header scrolls through time.
  useEffect(() => {
    const h = header.current, el = scroller.current;
    if (!h || !el) return;
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    h.addEventListener("wheel", onWheel, { passive: false });
    return () => h.removeEventListener("wheel", onWheel);
  });

  const dated = tasks.filter((t) => t.start_date || t.due_date)
    .sort((a, b) => ((a.start_date ?? a.due_date)!).localeCompare((b.start_date ?? b.due_date)!));
  const undated = tasks.filter((t) => !t.start_date && !t.due_date);
  const starts = dated.map((t) => toDate(t.start_date ?? t.due_date)!);
  const ends = dated.map((t) => toDate(t.due_date ?? t.start_date)!);
  const ws = store.settings.week_starts_on;
  const projStart = toDate(range?.start ?? null), projEnd = toDate(range?.end ?? null);
  const from = startOfDay(addDays(minDate([...starts, today(), ...(projStart ? [projStart] : [])]), -28));
  const to = startOfDay(addDays(maxDate([...ends, today(), ...(projEnd ? [projEnd] : [])]), 7 * (12 + more) + 31 * frame));
  const weeks = eachWeekOfInterval({ start: from, end: to }, { weekStartsOn: ws });
  const first = weeks[0];
  const totalDays = differenceInCalendarDays(addDays(weeks[weeks.length - 1], 7), first);
  const trackW = totalDays * DAY_W;
  const px = (d: Date) => differenceInCalendarDays(d, first) * DAY_W;
  const scrollToDate = (d: Date, smooth = true) => scroller.current?.scrollTo({ left: Math.max(0, px(addDays(d, -7))), behavior: smooth ? "smooth" : "auto" });
  const scrollWeeks = (n: number) => scroller.current?.scrollBy({ left: n * 7 * DAY_W, behavior: "smooth" });
  const stepWeeks = frame === 1 ? 1 : frame * 2;
  // at wide time frames the week labels would crowd, so only months are named
  const weekLabels = 7 * DAY_W >= 40;
  const weekLines = 7 * DAY_W >= 20;
  // open the timeline at this week, not at the earliest task
  const firstKey = first.getTime();
  useEffect(() => {
    if (placed.current || !dated.length) return;
    placed.current = true;
    scrollToDate(today(), false);
    leftDays.current = Math.max(0, differenceInCalendarDays(addDays(today(), -7), first));
    requestAnimationFrame(measure);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- place once, when the track first exists
  }, [firstKey, dated.length > 0]);

  if (!dated.length) {
    return <EmptyState icon={<GanttChart className="size-8" />} title="No dated tasks yet" text="Give tasks a start or due date to see them on the timeline." />;
  }
  const months = eachMonthOfInterval({ start: first, end: addDays(first, totalDays - 1) });

  // Rows follow the task tree: each main task, then its subtasks (sorted by date), which fold away under a chevron.
  const ids = new Set(tasks.map((t) => t.id));
  const kidsOf = new Map<string | null, Task[]>();
  for (const t of tasks) {
    const k = t.parent_id && ids.has(t.parent_id) ? t.parent_id : null;
    if (!kidsOf.has(k)) kidsOf.set(k, []);
    kidsOf.get(k)!.push(t);
  }
  const sortKey = (t: Task) => t.start_date ?? t.due_date ?? "9999";
  for (const list of kidsOf.values()) list.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
  // the dated span of a task and everything under it (null when nothing under it has dates)
  const treeSpan = new Map<string, { s: Date; e: Date } | null>();
  const spanOfTree = (t: Task): { s: Date; e: Date } | null => {
    if (treeSpan.has(t.id)) return treeSpan.get(t.id)!;
    let r: { s: Date; e: Date } | null = t.start_date || t.due_date ? { s: toDate(t.start_date ?? t.due_date)!, e: toDate(t.due_date ?? t.start_date)! } : null;
    for (const k of kidsOf.get(t.id) ?? []) {
      const c = spanOfTree(k);
      if (c) r = r ? { s: minDate([r.s, c.s]), e: maxDate([r.e, c.e]) } : c;
    }
    treeSpan.set(t.id, r);
    return r;
  };
  const rows: { t: Task; depth: number; kids: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const t of kidsOf.get(parent) ?? []) {
      if (!spanOfTree(t)) continue;
      const kids = (kidsOf.get(t.id) ?? []).filter((k) => spanOfTree(k)).length;
      rows.push({ t, depth, kids });
      if (kids && !folded.has(t.id)) walk(t.id, depth + 1);
    }
  };
  walk(null, 0);
  const hiddenUndated = undated.filter((t) => !spanOfTree(t)).length;
  const parents = tasks.filter((t) => (kidsOf.get(t.id) ?? []).some((k) => spanOfTree(k)));
  const allFolded = parents.length > 0 && parents.every((t) => folded.has(t.id));
  const isDated = (t: Task) => !!(t.start_date || t.due_date);
  const rowOf = new Map(rows.map((r, i) => [r.t.id, i] as const).filter(([, i]) => isDated(rows[i].t)));
  const span = (t: Task) => ({ s: toDate(t.start_date ?? t.due_date)!, e: toDate(t.due_date ?? t.start_date)! });
  const preds = (id: string) => store.dependencies.filter((d) => d.task_id === id).map((d) => store.taskById.get(d.depends_on_id)).filter(Boolean) as Task[];
  const isLocked = (t: Task) => t.status !== "done" && (preds(t.id).some((p) => p.status !== "done") || store.blockersOf(t.id).trials.length > 0);
  // arrows between tasks shown on this timeline
  const links = store.dependencies.filter((d) => rowOf.has(d.task_id) && rowOf.has(d.depends_on_id)).map((d) => {
    const from = store.taskById.get(d.depends_on_id)!;
    const to = store.taskById.get(d.task_id)!;
    const late = from.status !== "done" && to.status !== "done" && span(to).s <= span(from).e;
    return { key: `${d.depends_on_id}-${d.task_id}`, from, to, late };
  });
  const hoverSet = hover ? new Set([hover, ...links.filter((l) => l.from.id === hover || l.to.id === hover).flatMap((l) => [l.from.id, l.to.id])]) : null;
  const todayX = px(today());

  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line px-4 py-2 text-xs text-slate-500">
        <label className="flex items-center gap-1.5 text-sm text-slate-700">
          <input type="checkbox" className="size-4 accent-brand-500" checked={showLinks}
            onChange={(e) => { setShowLinks(e.target.checked); try { localStorage.setItem("i2l.timelineLinks", e.target.checked ? "on" : "off"); } catch { /* ignore */ } }} />
          Show predecessor links
        </label>
        {showLinks && links.length > 0 && <>
          <span className="flex items-center gap-1"><svg width="22" height="8"><path d="M0 4h16" stroke="var(--color-slate-600)" strokeWidth="1.6" /><path d="M15 0l6 4-6 4z" fill="var(--color-slate-600)" /></svg>predecessor → task that waits</span>
          <span className="flex items-center gap-1 text-red-600"><svg width="22" height="8"><path d="M0 4h16" stroke="#ef4444" strokeWidth="1.8" strokeDasharray="4 3" /><path d="M15 0l6 4-6 4z" fill="#ef4444" /></svg>starts before its predecessor ends</span>
        </>}
        <span className="flex items-center gap-1"><span className="inline-block h-3 w-5 rounded-sm bg-stripes" /><Lock className="size-3" /> locked until predecessors are Done</span>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {parents.length > 0 && (
            <button className="flex h-8 items-center gap-1 rounded-lg bg-white px-2 text-[13px] font-medium whitespace-nowrap text-slate-700 ring-1 ring-slate-300 hover:text-ink"
              onClick={() => saveFolded(allFolded ? new Set() : new Set(parents.map((t) => t.id)))}>
              <ChevronDown className={cx("size-4 transition-transform", allFolded && "-rotate-90")} />{allFolded ? "Expand all" : "Collapse all"}
            </button>
          )}
          <Select aria-label="Time frame" value={frame} className="h-8 w-auto py-1 text-[13px]"
            onChange={(e) => { const v = Number(e.target.value) as Frame; setFrame(v); try { localStorage.setItem("i2l.projectTimelineFrame", String(v)); } catch { /* ignore */ } }}>
            {FRAMES.map((f) => <option key={f} value={f}>{f} month{f === 1 ? "" : "s"}</option>)}
          </Select>
          <div className="flex h-8 items-center rounded-lg bg-white ring-1 ring-slate-300">
            <button aria-label="Earlier" className="p-1.5 text-slate-500 hover:text-ink" onClick={() => scrollWeeks(-stepWeeks)}><ChevronLeft className="size-4" /></button>
            <button className="px-1.5 text-[13px] font-medium text-slate-700 hover:text-ink" onClick={() => scrollToDate(today())}>Today</button>
            <button aria-label="Later" className="p-1.5 text-slate-500 hover:text-ink" onClick={() => scrollWeeks(stepWeeks)}><ChevronRight className="size-4" /></button>
          </div>
        </div>
      </div>
      <div ref={scroller} onScroll={onScroll} className="overflow-x-auto scroll-thin">
        <div style={{ width: NAME_COL + trackW }}>
          <div ref={header} className="grid border-b border-line-soft bg-slate-50 text-xs font-semibold text-slate-500" style={{ gridTemplateColumns: `${NAME_COL}px ${trackW}px` }}>
            <div className="sticky left-0 z-[4] flex items-end border-r border-line bg-slate-50 px-3 py-2.5 sm:px-4">Task</div>
            <div>
              <div className="relative h-7 border-b border-line-soft">
                {months.map((m, i) => (
                  // the month's name sticks to the left edge while any of its weeks are on screen
                  <div key={m.toISOString()} className={cx("absolute inset-y-0 border-l border-line leading-7", today().getFullYear() === m.getFullYear() && today().getMonth() === m.getMonth() ? "text-cta" : "text-slate-600")}
                    style={{ left: Math.max(0, px(m)), width: (i + 1 < months.length ? px(months[i + 1]) : trackW) - Math.max(0, px(m)) }}>
                    <span className="sticky inline-block px-1.5 whitespace-nowrap" style={{ left: NAME_COL }}>{format(m, (i + 1 < months.length ? px(months[i + 1]) : trackW) - px(m) < 110 ? (m.getMonth() === 0 || i === 0 ? "MMM yy" : "MMM") : "MMMM yyyy")}</span>
                  </div>
                ))}
              </div>
              {weekLabels && <div className="relative h-7 font-medium">
                {weeks.map((w) => (
                  <div key={w.toISOString()} className="absolute inset-y-0 border-l border-line pl-1.5 leading-7 whitespace-nowrap" style={{ left: px(w) }}>{format(w, "d MMM")}</div>
                ))}
              </div>}
            </div>
          </div>
          <div className="relative">
            {rows.map(({ t, depth, kids }) => {
              const own = isDated(t);
              const tree = spanOfTree(t)!;
              const { s, e } = own ? span(t) : tree;
              const isFolded = kids > 0 && folded.has(t.id);
              const owner = t.owner_id ? store.profileById.get(t.owner_id) : undefined;
              const late = t.status !== "done" && e < today() && !store.projectById.get(t.project_id)?.is_template;
              const locked = isLocked(t);
              const waits = preds(t.id);
              const dim = hoverSet && !hoverSet.has(t.id);
              const x1 = px(s), x2 = px(addDays(e, 1));
              // a folded task (or a main task without its own dates) shows the span of everything under it
              const showTree = kids > 0 && (!own || (isFolded && (tree.s < s || tree.e > e)));
              const tx1 = px(tree.s), tx2 = px(addDays(tree.e, 1));
              // the bar is off screen: leave a small hint at that edge that jumps to it
              const hint = view.r > view.l ? (x2 < view.l ? "left" : x1 > view.r ? "right" : null) : null;
              return (
                <div key={t.id} className="grid border-b border-line-soft hover:bg-slate-50" style={{ height: ROW_H, gridTemplateColumns: `${NAME_COL}px ${trackW}px` }}
                  onMouseEnter={() => setHover(t.id)} onMouseLeave={() => setHover(null)}>
                  <div className="sticky left-0 z-[4] flex min-w-0 items-center gap-1 border-r border-line bg-white pr-3 sm:pr-4" style={{ paddingLeft: (NAME_COL < 200 ? 6 : 10) + depth * 14 }}>
                    {kids > 0
                      ? <button aria-label={isFolded ? `Show ${kids} subtask${kids === 1 ? "" : "s"}` : "Hide subtasks"} title={isFolded ? `Show ${kids} subtask${kids === 1 ? "" : "s"}` : "Hide subtasks"}
                          onClick={() => toggleFold(t.id)} className="shrink-0 rounded text-slate-400 hover:text-slate-700">
                          <ChevronRight className={cx("size-4 transition-transform", !isFolded && "rotate-90")} />
                        </button>
                      : <span className="w-4 shrink-0" />}
                    <button onClick={() => openTask(t.id)} className="flex min-w-0 flex-1 items-center gap-2 text-left">
                      {locked ? <Lock className="size-3 shrink-0 text-red-500" /> : <span className={cx("size-2 shrink-0 rounded-full", TASK_STATUS_DOT[t.status])} />}
                      <span className={cx("truncate text-sm", depth > 0 && "text-slate-600", kids > 0 && "font-medium", dim && "opacity-50")}><TaskNumber id={t.id} />{t.title}</span>
                      {isFolded && <span className="shrink-0 rounded-full bg-slate-100 px-1.5 text-[11px] text-slate-500">{kids}</span>}
                    </button>
                  </div>
                  <div className="relative">
                    {weekLines
                      ? weeks.map((w) => <div key={w.toISOString()} className={cx("absolute inset-y-0 border-l", w.getDate() <= 7 ? "border-line" : "border-line-soft")} style={{ left: px(w) }} />)
                      : months.map((m) => <div key={m.toISOString()} className="absolute inset-y-0 border-l border-line-soft" style={{ left: px(m) }} />)}
                    <div className="absolute inset-y-0 w-0.5 bg-brand-500" style={{ left: todayX }} />
                    {showTree && (
                      <div title={`${kids} subtask${kids === 1 ? "" : "s"}: ${format(tree.s, "d MMM")} → ${format(tree.e, "d MMM")}`}
                        className={cx("absolute rounded-full bg-slate-400", own ? "bottom-1 h-1" : "top-1/2 h-2 -translate-y-1/2", dim && "opacity-40")}
                        style={{ left: tx1, width: Math.max(tx2 - tx1, 6) }} />
                    )}
                    {own && <button onClick={() => openTask(t.id)}
                      title={`${t.title}: ${fmtDate(t.start_date) || "?"} → ${fmtDate(t.due_date) || "?"}${waits.length ? `\nWaits on: ${waits.map((p) => `${p.title}${p.status === "done" ? " (done)" : p.due_date ? ` (due ${fmtDate(p.due_date)})` : ""}`).join(", ")}` : ""}`}
                      className={cx("absolute top-1/2 z-[1] flex h-5 -translate-y-1/2 items-center gap-1 overflow-hidden rounded-md px-1 text-[11px] font-medium text-on-accent transition-opacity",
                        locked ? "bg-stripes text-slate-700" : t.status === "done" ? "bg-emerald-500" : late ? "bg-red-500" : t.status === "in_progress" ? "bg-blue-500" : t.status === "review" ? "bg-violet-500" : "bg-navy-400",
                        showLinks && links.some((l) => l.late && l.to.id === t.id) && "ring-2 ring-red-500",
                        dim && "opacity-40")}
                      style={{ left: x1, width: Math.max(x2 - x1, 8) }}>
                      {owner && x2 - x1 >= BAR_AVATAR_MIN && <Avatar person={owner} size={14} />}
                    </button>}
                    {/* a bar too short to hold the owner's face shows it just after the bar instead of cutting it off */}
                    {own && owner && x2 - x1 < BAR_AVATAR_MIN && (
                      <span className={cx("pointer-events-none absolute top-1/2 z-[1] -translate-y-1/2", dim && "opacity-40")} style={{ left: x1 + Math.max(x2 - x1, 8) + 3 }}>
                        <Avatar person={owner} size={14} />
                      </span>
                    )}
                    {hint && (
                      <button onClick={() => scrollToDate(s)} title={`Go to ${fmtDate(t.start_date ?? t.due_date)}`}
                        className="absolute top-1/2 z-[3] flex -translate-y-1/2 items-center gap-0.5 rounded-md bg-white px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap text-slate-600 shadow-card ring-1 ring-slate-300 hover:text-ink"
                        style={hint === "left" ? { left: view.l + 6 } : { left: view.r - 6, transform: "translate(-100%, -50%)" }}>
                        {hint === "left" && <ChevronLeft className="size-3" />}{format(hint === "left" ? e : s, "d MMM")}{hint === "right" && <ChevronRight className="size-3" />}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
            {showLinks && links.length > 0 && (
              <svg className="pointer-events-none absolute top-0 z-[2] overflow-visible" style={{ left: NAME_COL, width: trackW, height: rows.length * ROW_H }}>
                <defs>
                  <marker id="arr" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--color-slate-600)" /></marker>
                  <marker id="arr-red" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L10,5L0,10z" fill="#ef4444" /></marker>
                  <marker id="arr-hi" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0L10,5L0,10z" fill="#ea580c" /></marker>
                </defs>
                {links.map((l) => {
                  const r1 = rowOf.get(l.from.id)!, r2 = rowOf.get(l.to.id)!;
                  const x1 = px(addDays(span(l.from).e, 1)), y1 = r1 * ROW_H + ROW_H / 2;
                  const x2 = px(span(l.to).s), y2 = r2 * ROW_H + ROW_H / 2;
                  const down = y2 > y1 ? 1 : -1;
                  const d = x2 - 8 >= x1 + 6
                    ? `M${x1},${y1} H${x1 + 6} V${y2} H${x2}`
                    : `M${x1},${y1} H${x1 + 6} V${y2 - down * (ROW_H / 2)} H${x2 - 10} V${y2} H${x2}`;
                  const hi = hover && (l.from.id === hover || l.to.id === hover);
                  const faded = hover && !hi;
                  return <path key={l.key} d={d} fill="none" strokeLinejoin="round"
                    stroke={hi ? "#ea580c" : l.late ? "#ef4444" : "var(--color-slate-500)"} strokeWidth={hi ? 2.2 : l.late ? 1.8 : 1.5}
                    strokeDasharray={l.late && !hi ? "4 3" : undefined} opacity={faded ? 0.25 : 1}
                    markerEnd={`url(#${hi ? "arr-hi" : l.late ? "arr-red" : "arr"})`} />;
                })}
              </svg>
            )}
          </div>
        </div>
      </div>
      {hiddenUndated > 0 && <p className="border-t border-line px-4 py-2 text-xs text-slate-500">{hiddenUndated} task(s) without dates are not shown.</p>}
    </Card>
  );
}

/* ------------------------------ People ------------------------------ */
function PeopleView({ projectId, canManage }: { projectId: string; canManage: boolean }) {
  const store = useStore();
  const confirm = useConfirm();
  const project = store.projectById.get(projectId)!;
  const ids = [...store.membersOf(projectId)];
  const people = ids.map((id) => store.profileById.get(id)).filter(Boolean).sort((a, b) => a!.full_name.localeCompare(b!.full_name));
  const tasks = store.tasks.filter((t) => t.project_id === projectId);

  return (
    <div className="mt-3">
      <p className="mb-3 text-sm text-slate-600">
        People on this project can add and edit its tasks. Assigning a task to someone adds them automatically.
        {canManage ? "" : " Only the project lead, Network Planners, Managers and Admins can change this list."}
      </p>
      <Card className="divide-y divide-line-soft">
        {people.map((p) => {
          const open = tasks.filter((t) => t.owner_id === p!.id && t.status !== "done").length;
          const isLead = project.lead_id === p!.id;
          return (
            <div key={p!.id} className="flex items-center gap-3 px-4 py-2.5">
              <Avatar person={p} size={32} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{p!.full_name} {isLead && <Pill className="ml-1 bg-brand-50 text-brand-700 ring-transparent">Lead</Pill>}</p>
                <p className="truncate text-xs text-slate-500">{p!.job_title || ROLE_LABEL[p!.role]}</p>
              </div>
              <span className="text-sm text-slate-500">{open} open task{open === 1 ? "" : "s"}</span>
              {canManage && !isLead && (
                <IconButton label={`Remove ${p!.full_name}`} onClick={async () => {
                  if (!(await confirm({ title: `Remove ${p!.full_name} from this project?`, text: "Their tasks stay assigned to them.", confirm: "Remove" }))) return;
                  store.mutate(() => supabase.from("project_members").delete().match({ project_id: projectId, user_id: p!.id }));
                }}><X className="size-4" /></IconButton>
              )}
            </div>
          );
        })}
        {people.length === 0 && <p className="px-4 py-6 text-center text-sm text-slate-500">Nobody is assigned yet.</p>}
      </Card>
      {canManage && (
        <div className="mt-3">
          <PeoplePicker label="Add people" selected={ids} onToggle={(uid, on) => store.mutate(() => on
            ? supabase.from("project_members").insert({ project_id: projectId, user_id: uid })
            : supabase.from("project_members").delete().match({ project_id: projectId, user_id: uid }))} />
        </div>
      )}
    </div>
  );
}
