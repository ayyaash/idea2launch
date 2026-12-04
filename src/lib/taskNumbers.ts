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

/** Tasks nest at most this many levels: a main task, its subtasks, theirs, and one more (1.1.1.1). The database enforces it too. */
export const MAX_TASK_LEVELS = 4;

/** Level of a task: 1 for a main task, 2 for a subtask, and so on. */
export function taskLevel(task: Task, byId: Map<string, Task>): number {
  let n = 1;
  for (let p = task.parent_id; p && n < 20; p = byId.get(p)?.parent_id ?? null) n++;
  return n;
}

/** Every task under this one, at any level, parents before their subtasks. */
export function descendantsOf(id: string, tasks: Task[]): Task[] {
  const out: Task[] = [];
  const walk = (pid: string) => { for (const t of tasks) if (t.parent_id === pid) { out.push(t); walk(t.id); } };
  walk(id);
  return out;
}

/** The task's main tasks from the top down (empty for a main task). */
export function ancestorsOf(task: Task, byId: Map<string, Task>): Task[] {
  const out: Task[] = [];
  for (let p = task.parent_id ? byId.get(task.parent_id) : undefined; p && out.length < 20; p = p.parent_id ? byId.get(p.parent_id) : undefined) out.unshift(p);
  return out;
}
