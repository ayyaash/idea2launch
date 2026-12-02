import { useCallback, useEffect, useState } from "react";
import { supabase, errorText } from "./supabase";
import { useAuth } from "./auth";
import { useToast } from "../components/Toast";
import type { Priority, Task, TaskStatus } from "./types";

export type TodoStatus = "todo" | "doing" | "done";
/** A row of the private to-do list. When task_id is set, the to-do has become that real task or subtask. */
export interface Todo {
  id: string;
  owner_id: string;
  title: string;
  notes: string;
  status: TodoStatus;
  priority: Priority;
  due_date: string | null;
  task_id: string | null;
  /** Set when this is an intern's to-do (interns share Intern logins). */
  intern_id: string | null;
  sort_order: number;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export const TODO_STATUSES: TodoStatus[] = ["todo", "doing", "done"];
export const TODO_STATUS_LABEL: Record<TodoStatus, string> = { todo: "To do", doing: "In progress", done: "Done" };
export const TODO_STATUS_DOT: Record<TodoStatus, string> = { todo: "bg-slate-400", doing: "bg-blue-500", done: "bg-emerald-500" };

export const taskToTodoStatus = (s: TaskStatus): TodoStatus => (s === "done" ? "done" : s === "todo" ? "todo" : "doing");
export const todoToTaskStatus = (s: TodoStatus): TaskStatus => (s === "doing" ? "in_progress" : s);

/** Fired after any to-do change so every view on screen reloads. */
const EVENT = "i2l:todos-changed";
const announce = () => window.dispatchEvent(new Event(EVENT));

/**
 * The signed-in person's own to-do rows, or one intern's (internId). The database (RLS) keeps
 * private to-dos private, and shows an intern's to-dos only to Intern logins, the intern's
 * supervisor, and Admins / Managers / Project Coordinators.
 */
export function useTodoRows(internId: string | null = null) {
  const { me } = useAuth();
  const toast = useToast();
  const [rows, setRows] = useState<Todo[] | null>(null);

  const load = useCallback(async () => {
    if (!me) return;
    const base = supabase.from("todos").select("*");
    const scoped = internId ? base.eq("intern_id", internId) : base.eq("owner_id", me.id).is("intern_id", null);
    const { data, error } = await scoped.order("sort_order").order("created_at").limit(2000);
    if (error) { toast.error(`Couldn't load your to-dos: ${errorText(error)}`); setRows([]); return; }
    setRows((data ?? []) as Todo[]);
  }, [me, toast, internId]);

  useEffect(() => {
    setRows(null);
    load();
    window.addEventListener(EVENT, load);
    window.addEventListener("focus", load);
    return () => { window.removeEventListener(EVENT, load); window.removeEventListener("focus", load); };
  }, [load]);

  const insert = useCallback(async (t: Partial<Todo> & { title: string }) => {
    if (!me) return null;
    const top = Math.min(0, ...(rows ?? []).map((r) => r.sort_order)) - 1;
    const { data, error } = await supabase.from("todos").insert({ sort_order: top, ...t, owner_id: me.id, intern_id: internId }).select().single();
    if (error) { toast.error(errorText(error)); return null; }
    setRows((r) => (r ? [...r, data as Todo] : r));
    announce();
    return data as Todo;
  }, [me, rows, toast, internId]);

  const update = useCallback(async (id: string, patch: Partial<Todo>) => {
    setRows((r) => r && r.map((x) => (x.id === id ? { ...x, ...patch } : x)));
    const { error } = await supabase.from("todos").update(patch).eq("id", id);
    if (error) toast.error(errorText(error));
    announce();
    return !error;
  }, [toast]);

  const remove = useCallback(async (id: string) => {
    setRows((r) => r && r.filter((x) => x.id !== id));
    const { error } = await supabase.from("todos").delete().eq("id", id);
    if (error) toast.error(errorText(error));
    announce();
    return !error;
  }, [toast]);

  return { rows, load, insert, update, remove };
}

/** A to-do as shown: private, or backed by a real task / subtask. */
export interface TodoItem {
  todo: Todo;
  task?: Task;
  kind: "private" | "task" | "subtask";
  title: string;
  notes: string;
  status: TodoStatus;
  priority: Priority;
  due_date: string | null;
  /** The linked task is in Review (shown in In progress). */
  review: boolean;
}
