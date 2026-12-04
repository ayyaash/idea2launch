import type { Task } from "./types";

/**
 * Outline numbers worked out from the task order (the drag-to-reorder order), so they follow
 * the tasks when they move. Nothing is stored. Expects tasks sorted by sort_order.
 */
export function numberTasks(tasks: Task[]): Map<string, string> {
  const ids = new Set(tasks.map((t) => t.id));
  const kids = new Map<string, Task[]>();
  for (const t of tasks) {
    if (!t.project_id) continue;
    // a subtask whose main task is missing counts as a main task
    const key = t.parent_id && ids.has(t.parent_id) ? t.parent_id : `p:${t.project_id}`;
    if (!kids.has(key)) kids.set(key, []);
    kids.get(key)!.push(t);
  }
  const out = new Map<string, string>();
  const walk = (key: string, prefix: string) => (kids.get(key) ?? []).forEach((t, i) => {
    const n = prefix + (i + 1);
    out.set(t.id, n);
    walk(t.id, n + ".");
  });
  for (const key of kids.keys()) if (key.startsWith("p:")) walk(key, "");
  return out;
}
