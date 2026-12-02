import { useMemo, useState } from "react";
import { format, subDays } from "date-fns";
import { AlertTriangle, CheckCircle2, CircleDot, GraduationCap, KanbanSquare, List, ListTodo, Lock, Plus, Search } from "lucide-react";
import { Link } from "react-router-dom";
import { useAuth } from "../lib/auth";
import { internPerson, namesList, supervisorIds, useCurrentIntern, useVisibleInterns } from "../lib/interns";
import type { Intern } from "../lib/types";
import { useStore } from "../lib/store";
import type { TodoItem } from "../lib/todos";
import { Avatar, Button, Input, PageHeader, Select, Spinner, cx } from "../components/ui";
import { TodoBoardView, TodoEditor, TodoListView, useTodos } from "../components/Todos";

type View = "list" | "board";
const VIEW_KEY = "i2l.todosView";
const WHOSE_KEY = "i2l.todosWhose";

export default function Todos() {
  const store = useStore();
  const { me } = useAuth();
  // On an Intern login the list is the signed-in intern's. Supervisors (and Admin / Manager /
  // Project Coordinator) can switch to one of their interns' lists.
  const current = useCurrentIntern();
  const myInterns = useVisibleInterns();
  const [whoseState, setWhoseState] = useState<string>(() => { try { return localStorage.getItem(WHOSE_KEY) ?? ""; } catch { return ""; } });
  const setWhose = (id: string) => { setWhoseState(id); try { localStorage.setItem(WHOSE_KEY, id); } catch { /* ignore */ } };
  const whose = myInterns.some((i) => i.id === whoseState) ? whoseState : "";
  const internId = current?.id ?? (whose || null);
  const viewing = internId ? store.internById.get(internId) : undefined;
  const api = useTodos(internId);
  const [view, setViewState] = useState<View>(() => { try { return localStorage.getItem(VIEW_KEY) === "board" ? "board" : "list"; } catch { return "list"; } });
  const setView = (v: View) => { setViewState(v); try { localStorage.setItem(VIEW_KEY, v); } catch { /* ignore */ } };
  const [editing, setEditing] = useState<TodoItem | "new" | null>(null);
  const [q, setQ] = useState("");
  const [link, setLink] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);

  const all = api.items ?? [];
  const t0 = format(new Date(), "yyyy-MM-dd");
  const weekAgo = subDays(new Date(), 7).toISOString();
  const isLate = (t: TodoItem) => t.status !== "done" && !!t.due_date && t.due_date < t0;

  const linkedProjects = useMemo(() => {
    const ids = [...new Set(all.map((t) => t.task?.project_id).filter(Boolean) as string[])];
    return ids.map((id) => store.projectById.get(id)).filter(Boolean).sort((a, b) => a!.code.localeCompare(b!.code));
  }, [all, store.projectById]);

  const shown = useMemo(() => all.filter((t) => {
    if (link === "none" && t.task) return false;
    if (link === "linked" && !t.task) return false;
    if (link && link !== "none" && link !== "linked" && t.task?.project_id !== link) return false;
    if (overdueOnly && !isLate(t)) return false;
    if (q) {
      const s = q.toLowerCase();
      const p = t.task ? store.projectById.get(t.task.project_id) : undefined;
      if (![t.title, t.notes, p?.code ?? "", p?.name ?? ""].some((x) => x.toLowerCase().includes(s))) return false;
    }
    return true;
  }), [all, link, overdueOnly, q, store.projectById, store.taskById]); // eslint-disable-line react-hooks/exhaustive-deps

  const nameOf = (id: string) => store.profileById.get(id)?.full_name;
  const reportsTo = (i: Intern, meId?: string) => namesList(supervisorIds(i), nameOf, meId);
  const whoseBar = !current && myInterns.length > 0 && (
    <div className="mb-4 flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Whose to-dos">
      <WhoseChip active={!internId} onClick={() => setWhose("")}><Avatar person={me} size={20} />Mine</WhoseChip>
      <span className="mx-1 inline-flex items-center gap-1 text-xs font-medium text-slate-500"><GraduationCap className="size-3.5" />Interns</span>
      {myInterns.map((i) => (
        <WhoseChip key={i.id} active={internId === i.id} onClick={() => setWhose(i.id)} title={reportsTo(i, me?.id) ? `Reports to ${reportsTo(i, me?.id)}` : undefined}>
          <Avatar person={internPerson(i)} size={20} />{i.name}
        </WhoseChip>
      ))}
      <Link to="/account" className="ml-1 text-xs font-medium text-slate-500 hover:text-ink">Manage interns</Link>
    </div>
  );

  if (!store.ready || !api.items) return <div className="mx-auto max-w-[1400px]">{whoseBar}<Spinner /></div>;

  const counts = {
    todo: all.filter((t) => t.status === "todo").length,
    doing: all.filter((t) => t.status === "doing").length,
    late: all.filter(isLate).length,
    doneWeek: all.filter((t) => t.status === "done" && (t.task ? t.task.completed_at ?? "" : t.todo.completed_at ?? "") >= weekAgo).length,
  };
  // "New to-do" while filtered to one project offers to add it there
  const projectFilter = link && link !== "none" && link !== "linked" ? link : undefined;

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader icon={<ListTodo />} title={current ? `${current.name}'s to-dos` : viewing ? `${viewing.name}'s to-dos` : "My to-dos"}
        subtitle={<span className="inline-flex items-center gap-1.5"><Lock className="size-3.5 shrink-0" />{current
          ? `Your own list. ${reportsTo(current) ? `${reportsTo(current)}, who you report to,` : "The people you report to"} can see it and add to it.`
          : viewing ? `Intern's list. ${viewing.name} sees it when they sign in, and anything you add here shows up for them.`
          : "Only you can see this list. Link a to-do to a project and it becomes a real task or subtask there."}</span>}
        actions={<>
          <div className="inline-flex rounded-lg bg-slate-100 p-0.5" role="radiogroup" aria-label="View">
            {([["list", "List", List], ["board", "Board", KanbanSquare]] as const).map(([v, l, Icon]) => (
              <button key={v} role="radio" aria-checked={view === v} onClick={() => setView(v)}
                className={cx("flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium", view === v ? "bg-white text-ink shadow-card ring-1 ring-line" : "text-slate-600 hover:text-ink")}>
                <Icon className="size-4" />{l}
              </button>
            ))}
          </div>
          <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>New to-do</Button>
        </>} />

      {whoseBar}
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat icon={<ListTodo />} tint="bg-brand-50 text-brand-600" label="To do" value={counts.todo} />
        <Stat icon={<CircleDot />} tint="bg-blue-50 text-blue-600" label="In progress" value={counts.doing} />
        <Stat icon={<AlertTriangle />} tint="bg-red-50 text-red-600" label="Overdue" value={counts.late} danger={counts.late > 0}
          onClick={() => setOverdueOnly((o) => !o)} active={overdueOnly} />
        <Stat icon={<CheckCircle2 />} tint="bg-emerald-50 text-emerald-600" label="Done this week" value={counts.doneWeek} />
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative w-full min-w-0 sm:w-auto sm:max-w-xs sm:flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-slate-400" />
          <Input aria-label="Search to-dos" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search to-dos" className="h-8 py-1 pl-8 text-[13px]" />
        </div>
        {!internId && <Select aria-label="Filter by link" value={link} onChange={(e) => setLink(e.target.value)} className="h-8 py-1 text-[13px] max-sm:flex-1 sm:w-auto sm:max-w-full">
          <option value="">All to-dos</option>
          <option value="none">Private only</option>
          <option value="linked">Tasks and subtasks</option>
          {linkedProjects.map((p) => <option key={p!.id} value={p!.id}>{p!.code} · {p!.name}</option>)}
        </Select>}
        {overdueOnly && <Button size="sm" variant="ghost" onClick={() => setOverdueOnly(false)}>Show all, not just overdue</Button>}
      </div>

      {view === "list"
        ? <TodoListView list={shown} api={api} onOpen={setEditing} onQuickAdd={(title) => api.quickAdd(title)}
            emptyText={all.length ? "Nothing matches these filters." : "No to-dos yet. Type one above and press Enter."} />
        : <TodoBoardView list={shown} api={api} onOpen={setEditing} />}
      {view === "board" && <p className="mt-1 text-xs text-slate-500">Drag a card to another column to move it.</p>}

      <TodoEditor item={editing} api={api} onClose={() => setEditing(null)} defaultProjectId={projectFilter} />
    </div>
  );
}

function WhoseChip({ active, onClick, title, children }: { active: boolean; onClick: () => void; title?: string; children: React.ReactNode }) {
  return (
    <button role="radio" aria-checked={active} onClick={onClick} title={title}
      className={cx("inline-flex h-8 items-center gap-1.5 rounded-full py-1 pr-3 pl-1 text-[13px] font-medium ring-1",
        active ? "bg-brand-50 text-ink ring-brand-500" : "bg-white text-slate-600 ring-line hover:text-ink hover:ring-slate-300")}>
      {children}
    </button>
  );
}

function Stat({ icon, tint, label, value, danger, onClick, active }: { icon: React.ReactNode; tint: string; label: string; value: number; danger?: boolean; onClick?: () => void; active?: boolean }) {
  const C = onClick ? "button" : "div";
  return (
    <C onClick={onClick} aria-pressed={onClick ? !!active : undefined}
      className={cx("flex flex-col rounded-xl bg-white p-4 text-left shadow-card ring-1 ring-line", onClick && "hover:ring-slate-300", active && "ring-2 ring-brand-500")}>
      <span className="flex items-center gap-2.5 text-[13px] font-medium text-slate-600 max-sm:flex-col max-sm:items-start max-sm:gap-2">
        <span className={cx("grid size-8 shrink-0 place-items-center rounded-lg [&>svg]:size-4", tint)} aria-hidden>{icon}</span>{label}
      </span>
      <span className={cx("mt-3 text-2xl leading-none font-semibold tabular-nums text-ink", danger && "text-red-600")}>{value}</span>
    </C>
  );
}
