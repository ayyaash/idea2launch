import { supabase } from "./supabase";
import { depthsOf, type Plan } from "./importTasks";

/**
 * Add a plan's tasks to a project: main tasks first, then subtasks, then collaborators and predecessor links.
 * `afterOrder` is the highest sort order already in the project (0 for a new project).
 */
export async function insertPlan(projectId: string, plan: Plan, afterOrder = 0) {
  const base = Math.max(0, afterOrder) + 1024;
  const idOf = new Map<string, string>();
  const row = (t: Plan["tasks"][number], i: number, parentId: string | null) => ({
    project_id: projectId, parent_id: parentId, title: t.title, description: t.description,
    status: t.status, priority: t.priority, owner_id: t.ownerId, start_date: t.start, due_date: t.due,
    sort_order: base + i * 1024,
  });
  const parentIdOf = (ref: string | null) => (!ref ? null : ref.startsWith("existing:") ? ref.slice(9) : idOf.get(ref) ?? null);
  // level by level (main tasks, then their subtasks, then theirs), so each parent exists first;
  // in batches, keeping the file's order
  const depth = depthsOf(plan);
  const order = new Map(plan.tasks.map((t, i) => [t.ref, i]));
  const levels = [...new Set(depth.values())].sort((x, y) => x - y);
  for (const lvl of levels) {
    const list = plan.tasks.filter((t) => depth.get(t.ref) === lvl);
    for (let i = 0; i < list.length; i += 200) {
      const chunk = list.slice(i, i + 200);
      const { data, error } = await supabase.from("tasks")
        .insert(chunk.map((t) => row(t, order.get(t.ref)!, parentIdOf(t.parentRef))))
        .select("id,title,sort_order");
      if (error) throw error;
      // match the new rows back by their (unique) sort order
      const bySort = new Map((data ?? []).map((d) => [d.sort_order, d.id]));
      for (const t of chunk) { const id = bySort.get(base + order.get(t.ref)! * 1024); if (id) idOf.set(t.ref, id); }
    }
  }
  const collabs = plan.tasks.flatMap((t) => t.collaboratorIds.map((u) => ({ task_id: idOf.get(t.ref)!, user_id: u }))).filter((c) => c.task_id);
  if (collabs.length) {
    const { error } = await supabase.from("task_collaborators").insert(collabs);
    if (error) for (const c of collabs) await supabase.from("task_collaborators").insert(c); // add the ones that can be added
  }
  const deps = plan.tasks.flatMap((t) => [
    ...t.predecessorRefs.map((p) => ({ task_id: idOf.get(t.ref)!, depends_on_id: idOf.get(p)! })),
    ...t.existingPredecessorIds.map((p) => ({ task_id: idOf.get(t.ref)!, depends_on_id: p })),
  ]).filter((d) => d.task_id && d.depends_on_id);
  let failedLinks = 0;
  if (deps.length) {
    const { error } = await supabase.from("task_dependencies").insert(deps);
    if (error) { // e.g. a loop in the file: add them one by one and count the ones refused
      for (const d of deps) { const r = await supabase.from("task_dependencies").insert(d); if (r.error) failedLinks++; }
    }
  }
  return { tasks: idOf.size, links: deps.length - failedLinks, failedLinks };
}

export function importedText(r: { tasks: number; links: number }) {
  return `${r.tasks} task${r.tasks === 1 ? "" : "s"}${r.links ? ` and ${r.links} predecessor link${r.links === 1 ? "" : "s"}` : ""}`;
}
