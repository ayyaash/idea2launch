import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Search, FolderKanban, Download } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { PRIORITY_LABEL, PRIORITY_MARK, PRIORITY_MARK_COLOR, PROJECT_STATUSES, PROJECT_STATUS_LABEL, byPriority } from "../lib/format";
import { progressOf } from "../lib/metrics";
import { canCreateProject } from "../lib/perms";
import { ApprovalPill } from "../components/Approval";
import { exportToExcel } from "../lib/excel";
import type { ProjectStatus } from "../lib/types";
import { Button, Card, EmptyState, Input, PageHeader, Select, Spinner } from "../components/ui";
import { ProjectForm } from "../components/ProjectForm";
import { ProjectStatusPill } from "./Dashboard";

export default function Projects() {
  const store = useStore();
  const { me } = useAuth();
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState<"" | ProjectStatus | "open">("open");
  const [mine, setMine] = useState(false);
  const [newOpen, setNewOpen] = useState(false);

  const list = useMemo(() => store.projects.filter((p) => {
    const s = q.trim().toLowerCase();
    if (s && !(p.name.toLowerCase().includes(s) || p.code.toLowerCase().includes(s) || p.description.toLowerCase().includes(s))) return false;
    if (category && (category === "none" ? p.category_id : p.category_id !== category)) return false;
    if (status === "open" && (p.status === "completed" || p.status === "cancelled")) return false;
    if (status && status !== "open" && p.status !== status) return false;
    if (mine && me && !store.membersOf(p.id).has(me.id)) return false;
    return true;
  }).sort((a, b) => byPriority(a, b) || a.code.localeCompare(b.code)), [store, q, category, status, mine, me]);

  if (!store.ready) return <Spinner />;

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader icon={<FolderKanban />} title="Projects" subtitle={`${list.length} of ${store.projects.length} projects`}
        actions={<>
          <Button icon={<Download className="size-4" />} onClick={() => {
            const ids = new Set(list.map((p) => p.id));
            exportToExcel("Idea2Launch-projects.xlsx", list, store.tasks.filter((t) => ids.has(t.project_id ?? "")), store);
          }}>Excel</Button>
          {canCreateProject(me) && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setNewOpen(true)}>New project</Button>}
        </>} />

      <Card className="mb-4 grid gap-2 p-3 sm:grid-cols-2 lg:grid-cols-[1fr_200px_170px_auto]">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <Input className="pl-9" placeholder="Search by name or code" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search projects" />
        </div>
        <Select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
          <option value="">All categories</option>
          {store.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          <option value="none">No category</option>
        </Select>
        <Select aria-label="Status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
          <option value="open">Open projects</option>
          <option value="">All statuses</option>
          {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABEL[s]}</option>)}
        </Select>
        <label className="flex items-center gap-2 px-1 text-sm whitespace-nowrap text-slate-700">
          <input type="checkbox" checked={mine} onChange={(e) => setMine(e.target.checked)} className="size-4 accent-brand-500" /> Only mine
        </label>
      </Card>

      {list.length === 0 ? (
        <EmptyState icon={<FolderKanban className="size-8" />} title="No projects match" text="Try clearing the filters." />
      ) : (
        <Card className="overflow-hidden">
          <div className="hidden grid-cols-[84px_minmax(0,1fr)_120px_130px] gap-4 border-b border-line bg-slate-50 px-4 py-2 text-xs font-medium text-slate-500 md:grid">
            <span>Priority</span><span>Project</span><span>Status</span><span>Progress</span>
          </div>
          <ul>
            {list.map((p) => {
              const cat = p.category_id ? store.categoryById.get(p.category_id) : undefined;
              const prog = progressOf(p.id, store.tasks);
              const pr = p.priority ?? "medium";
              return (
                <li key={p.id} className="border-b border-line-soft last:border-0">
                  <Link to={`/projects/${p.id}`} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 hover:bg-slate-50 md:grid-cols-[84px_minmax(0,1fr)_120px_130px]">
                    <span className={`hidden text-sm font-medium md:block ${PRIORITY_MARK_COLOR[pr]}`} title={`${PRIORITY_LABEL[pr]} priority`}>
                      <span className="inline-block w-6 font-semibold">{PRIORITY_MARK[pr]}</span>{PRIORITY_LABEL[pr]}
                    </span>
                    <span className="min-w-0">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className={`shrink-0 text-xs font-semibold md:hidden ${PRIORITY_MARK_COLOR[pr]}`} title={`${PRIORITY_LABEL[pr]} priority`}>{PRIORITY_MARK[pr]}</span>
                        <span className="truncate font-medium text-ink" title={p.name}>{p.name}</span><ApprovalPill project={p} />
                      </span>
                      <span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-slate-500">
                        <span className="shrink-0 font-mono text-[11px] whitespace-nowrap">{p.code}</span>
                        {cat && <><span aria-hidden>·</span><span className="size-2 shrink-0 rounded-full" style={{ background: cat.color }} /><span className="truncate">{cat.name}</span></>}
                      </span>
                    </span>
                    <span className="justify-self-end md:justify-self-start"><ProjectStatusPill status={p.status} /></span>
                    <span className="col-span-2 flex items-center gap-2 md:col-span-1">
                      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-100"><span className="block h-full bg-emerald-500" style={{ width: `${prog.pct}%` }} /></span>
                      <span className="text-xs text-slate-500 tabular-nums">{prog.pct}%</span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
      <ProjectForm open={newOpen} onClose={() => setNewOpen(false)} />
    </div>
  );
}
