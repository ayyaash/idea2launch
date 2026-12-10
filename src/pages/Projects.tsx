import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Search, FolderKanban, Download, FolderInput, Trash2, X } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { PRIORITY_LABEL, PRIORITY_MARK_COLOR, PROJECT_STATUSES, PROJECT_STATUS_LABEL, byPriority } from "../lib/format";
import { progressOf } from "../lib/metrics";
import { canApprove, canCreateProject, canDeleteProject } from "../lib/perms";
import { supabase } from "../lib/supabase";
import { MoveCategoryModal } from "../components/MoveCategoryModal";
import { ApprovalPill } from "../components/Approval";
import { exportToExcel } from "../lib/excel";
import type { ProjectStatus } from "../lib/types";
import { Button, Card, EmptyState, Input, PageHeader, Select, Spinner, PriorityBars, useConfirm, IconButton } from "../components/ui";
import { ProjectForm } from "../components/ProjectForm";
import { ProjectStatusPill } from "./Dashboard";
import { useToast } from "../components/Toast";

export default function Projects() {
  const store = useStore();
  const { me } = useAuth();
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState<"" | ProjectStatus | "open">("open");
  const [mine, setMine] = useState(false);
  const [newOpen, setNewOpen] = useState(false);
  const confirm = useConfirm();
  const toast = useToast();
  // Tick projects to download, move or delete them together. Moving and deleting are for
  // Admin, Manager and Network Planner, as on the project page.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [moveOpen, setMoveOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const canBulk = canApprove(me);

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

  // only projects still in the filtered list count as selected
  const chosen = list.filter((p) => picked.has(p.id));
  const allOn = list.length > 0 && chosen.length === list.length;
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const download = (ps: typeof list, name: string) => {
    const ids = new Set(ps.map((p) => p.id));
    exportToExcel(name, ps, store.tasks.filter((t) => ids.has(t.project_id ?? "")), store);
  };

  async function deleteChosen() {
    const ids = chosen.map((p) => p.id);
    const tasks = store.tasks.filter((t) => ids.includes(t.project_id ?? ""));
    const ok = await confirm({
      title: `Delete ${ids.length} project${ids.length === 1 ? "" : "s"}?`, danger: true, confirm: "Delete projects",
      text: `${chosen.map((p) => p.code).join(", ")} and all ${tasks.length} of their tasks, comments and files will be permanently deleted. To keep the history, set the status to Cancelled instead.`,
    });
    if (!ok) return;
    setBusy(true);
    const { data: files } = tasks.length ? await supabase.from("attachments").select("storage_path").in("task_id", tasks.map((t) => t.id)) : { data: [] };
    const r = await store.mutate(() => supabase.from("projects").delete().in("id", ids).select("id"));
    const n = Array.isArray(r) ? r.length : 0;
    if (n && files?.length) await supabase.storage.from("attachments").remove(files.map((f) => f.storage_path));
    setBusy(false);
    if (n) { toast.success(`${n} project${n === 1 ? "" : "s"} deleted`); setPicked(new Set()); }
    if (r && n < ids.length) toast.error(`${ids.length - n} project${ids.length - n === 1 ? "" : "s"} could not be deleted.`);
  }

  return (
    <div className={`mx-auto max-w-[1400px] ${chosen.length ? "max-sm:pb-20" : ""}`}>
      <PageHeader icon={<FolderKanban />} title="Projects" subtitle={`${list.length} of ${store.projects.length} projects`}
        actions={<>
          <Button icon={<Download className="size-4" />} onClick={() => download(list, "Idea2Launch-projects.xlsx")}>Excel</Button>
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

      {chosen.length > 0 && (
        <div className="anim-pop sticky top-2 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-xl bg-white px-3 py-2 shadow-pop ring-1 ring-line max-sm:fixed max-sm:inset-x-3 max-sm:top-auto max-sm:bottom-[calc(4.75rem+env(safe-area-inset-bottom))]">
          <span className="mr-auto text-sm font-medium text-ink">{chosen.length} selected</span>
          <Button icon={<Download className="size-4" />} aria-label="Download Excel" onClick={() => download(chosen, `Idea2Launch-${chosen.length}-projects.xlsx`)}><span className="max-sm:hidden">Excel</span></Button>
          {canBulk && <Button icon={<FolderInput className="size-4" />} aria-label="Move to category" onClick={() => setMoveOpen(true)}><span className="max-sm:hidden">Move</span></Button>}
          {canDeleteProject(me) && <Button variant="danger" icon={<Trash2 className="size-4" />} loading={busy} aria-label="Delete" onClick={deleteChosen}><span className="max-sm:hidden">Delete</span></Button>}
          <IconButton label="Clear selection" onClick={() => setPicked(new Set())}><X className="size-4" /></IconButton>
        </div>
      )}

      {list.length === 0 ? (
        <EmptyState icon={<FolderKanban className="size-8" />} title="No projects match" text="Try clearing the filters." />
      ) : (
        <Card className="overflow-hidden">
          <div className="flex items-center border-b border-line bg-slate-50 py-2 pl-3 text-xs font-medium text-slate-500">
            <input type="checkbox" aria-label="Select all projects shown" checked={allOn} ref={(el) => { if (el) el.indeterminate = chosen.length > 0 && !allOn; }}
              onChange={() => setPicked(allOn ? new Set() : new Set(list.map((p) => p.id)))} className="size-4 shrink-0 accent-brand-500" />
            <span className="pl-3 md:hidden">Select all</span>
            <div className="hidden flex-1 grid-cols-[84px_minmax(0,1fr)_120px_130px] gap-4 px-4 md:grid">
            <span>Priority</span><span>Project</span><span>Status</span><span>Progress</span>
            </div>
          </div>
          <ul>
            {list.map((p) => {
              const cat = p.category_id ? store.categoryById.get(p.category_id) : undefined;
              const prog = progressOf(p.id, store.tasks);
              const pr = p.priority ?? "medium";
              return (
                <li key={p.id} className={`flex items-center border-b border-line-soft pl-3 last:border-0 ${picked.has(p.id) ? "bg-brand-50/60" : ""}`}>
                  <input type="checkbox" aria-label={`Select ${p.code}`} checked={picked.has(p.id)} onChange={() => toggle(p.id)} className="size-4 shrink-0 accent-brand-500" />
                  <Link to={`/projects/${p.id}`} className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 px-4 py-3 hover:bg-slate-50 md:grid-cols-[84px_minmax(0,1fr)_120px_130px]">
                    <span className={`hidden text-sm font-medium md:block ${PRIORITY_MARK_COLOR[pr]}`} title={`${PRIORITY_LABEL[pr]} priority`}>
                      <PriorityBars p={pr} className="mr-1.5 align-[-1px]" />{PRIORITY_LABEL[pr]}
                    </span>
                    <span className="min-w-0">
                      <span className="flex min-w-0 items-center gap-2">
                        <span className={`inline-flex shrink-0 text-xs font-semibold md:hidden ${PRIORITY_MARK_COLOR[pr]}`} title={`${PRIORITY_LABEL[pr]} priority`}><PriorityBars p={pr} /></span>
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
      <MoveCategoryModal open={moveOpen} projects={chosen} onClose={() => setMoveOpen(false)} onDone={() => setPicked(new Set())} />
    </div>
  );
}
