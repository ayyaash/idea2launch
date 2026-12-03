import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { differenceInCalendarDays, parseISO } from "date-fns";
import { FileStack, Plus, Search, Rocket, ListTree, CalendarRange } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { canCreateProject } from "../lib/perms";
import type { Project, Task } from "../lib/types";
import { Avatar, Button, Card, EmptyState, Input, PageHeader, Select, Spinner } from "../components/ui";
import { TemplateForm } from "../components/TemplateForm";
import { ProjectForm } from "../components/ProjectForm";

/** How long a template's plan runs, from its first task start to its last due date. */
export function planDays(tasks: Task[]) {
  const starts = tasks.map((t) => t.start_date ?? t.due_date).filter(Boolean) as string[];
  const ends = tasks.map((t) => t.due_date ?? t.start_date).filter(Boolean) as string[];
  if (!starts.length || !ends.length) return 0;
  return differenceInCalendarDays(parseISO(ends.sort().pop()!), parseISO(starts.sort()[0])) + 1;
}

export default function Templates() {
  const store = useStore();
  const { me } = useAuth();
  const [q, setQ] = useState("");
  const [category, setCategory] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [useId, setUseId] = useState<string | null>(null);

  const list = useMemo(() => store.templates.filter((p) => {
    const s = q.trim().toLowerCase();
    if (s && !(p.name.toLowerCase().includes(s) || p.description.toLowerCase().includes(s))) return false;
    if (category && p.category_id !== category) return false;
    return true;
  }), [store.templates, q, category]);

  // grouped by category, in the Admin order of categories
  const groups = useMemo(() => {
    const out: { id: string; name: string; color?: string; items: Project[] }[] = [];
    for (const c of store.categories) {
      const items = list.filter((p) => p.category_id === c.id).sort((a, b) => a.name.localeCompare(b.name));
      if (items.length) out.push({ id: c.id, name: c.name, color: c.color, items });
    }
    const rest = list.filter((p) => !p.category_id || !store.categoryById.has(p.category_id));
    if (rest.length) out.push({ id: "none", name: "No category", items: rest });
    return out;
  }, [list, store.categories, store.categoryById]);

  if (!store.ready) return <Spinner />;
  const canAdd = canCreateProject(me);

  return (
    <div className="mx-auto max-w-[1100px]">
      <PageHeader icon={<FileStack />} title="Project Templates"
        subtitle={`${store.templates.length} template${store.templates.length === 1 ? "" : "s"} to start new projects from`}
        actions={canAdd && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setNewOpen(true)}>New template</Button>} />

      {store.templates.length > 0 && (
        <Card className="mb-4 grid gap-2 p-3 sm:grid-cols-[1fr_220px]">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
            <Input className="pl-9" placeholder="Search templates" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search templates" />
          </div>
          <Select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {store.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Card>
      )}

      {store.templates.length === 0 ? (
        <EmptyState icon={<FileStack className="size-8" />} title="No templates yet"
          text="A template is a ready-made plan of tasks and subtasks for one category. New projects can start from it instead of copying an old project."
          action={canAdd && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setNewOpen(true)}>New template</Button>} />
      ) : list.length === 0 ? (
        <EmptyState icon={<FileStack className="size-8" />} title="No templates match" text="Try clearing the search or the category." />
      ) : (
        <div className="space-y-5">
          {groups.map((g) => (
            <section key={g.id}>
              <h2 className="mb-2 flex items-center gap-2 text-sm font-semibold text-slate-700">
                <span className="size-2.5 rounded-[3px] bg-slate-300" style={g.color ? { background: g.color } : undefined} />{g.name}
                <span className="font-normal text-slate-400">{g.items.length}</span>
              </h2>
              <Card className="overflow-hidden">
                <ul>
                  {g.items.map((p) => {
                    const tasks = store.templateTasks.filter((t) => t.project_id === p.id);
                    const main = tasks.filter((t) => !t.parent_id).length;
                    const days = planDays(tasks);
                    const author = p.created_by ? store.profileById.get(p.created_by) : undefined;
                    return (
                      <li key={p.id} className="flex items-center gap-3 border-b border-line-soft px-4 py-3 last:border-0 hover:bg-slate-50">
                        <Link to={`/templates/${p.id}`} className="min-w-0 flex-1">
                          <span className="block truncate font-medium text-ink">{p.name}</span>
                          {p.description && <span className="mt-0.5 block truncate text-sm text-slate-500">{p.description}</span>}
                          <span className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                            <span className="flex items-center gap-1"><ListTree className="size-3.5 text-slate-400" />{main} task{main === 1 ? "" : "s"}{tasks.length > main ? ` · ${tasks.length - main} subtask${tasks.length - main === 1 ? "" : "s"}` : ""}</span>
                            {days > 0 && <span className="flex items-center gap-1"><CalendarRange className="size-3.5 text-slate-400" />{days} day{days === 1 ? "" : "s"}</span>}
                            {author && <span className="flex items-center gap-1.5"><Avatar person={author} size={16} />{author.full_name}</span>}
                          </span>
                        </Link>
                        {canAdd && (
                          <Button icon={<Rocket className="size-4" />} onClick={() => setUseId(p.id)} title="Start a new project from this template">
                            <span className="max-sm:sr-only">Use template</span>
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            </section>
          ))}
        </div>
      )}

      <TemplateForm open={newOpen} onClose={() => setNewOpen(false)} />
      <ProjectForm open={!!useId} onClose={() => setUseId(null)} fromTemplate={useId ?? undefined} />
    </div>
  );
}
