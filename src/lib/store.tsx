import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { numberTasks } from "./taskNumbers";
import { supabase, fetchAll, errorText } from "./supabase";
import { useAuth } from "./auth";
import { isoDay, setAvatarOrder } from "./format";
import { useToast } from "../components/Toast";
import type {
  Category, Collaborator, Plant, Dependency, Intern, Notification, Profile, Project, ProjectMember, Settings, Task, TaskTrial, Trial, TrialCollaborator,
} from "./types";

const DEFAULT_SETTINGS: Settings = { overload_threshold: 25, max_upload_mb: 10, company_name: "Idea2Launch", week_starts_on: 1, trial_form_headers: {} };

interface Data {
  ready: boolean;
  profiles: Profile[];
  categories: Category[];
  /** Plants trials are for, in their Admin order. */
  plants: Plant[];
  projects: Project[];
  /** Every project code in use, including pending and rejected projects this person can't see. */
  projectCodes: string[];
  members: ProjectMember[];
  tasks: Task[];
  collaborators: Collaborator[];
  dependencies: Dependency[];
  /** Trials linked to tasks (as predecessors or subtasks). */
  taskTrials: TaskTrial[];
  /** People on trials besides the person responsible. */
  trialCollaborators: TrialCollaborator[];
  notifications: Notification[];
  settings: Settings;
  /** Every intern, finished ones included (they share Intern logins). */
  interns: Intern[];
}

interface Store extends Data {
  /** Project templates (Project Templates page). On other pages, `projects` and `tasks` leave them out. */
  templates: Project[];
  /** Tasks and subtasks of the templates. */
  templateTasks: Task[];
  profileById: Map<string, Profile>;
  /** Looking up a null project (a task without one) gives undefined. */
  projectById: Map<string | null, Project>;
  categoryById: Map<string, Category>;
  plantById: Map<string, Plant>;
  taskById: Map<string, Task>;
  /** Outline number of each project task: main tasks 1, 2, 3 in list order, subtasks 1.1, 1.2, deeper 1.1.1. Tasks without a project have none. */
  taskNumber: Map<string, string>;
  internById: Map<string, Intern>;
  membersOf: (projectId: string | null) => Set<string>;
  /** Predecessors of a task that aren't Done yet: tasks and linked trials. */
  blockersOf: (taskId: string) => { tasks: Task[]; trials: Trial[] };
  refresh: () => Promise<void>;
  refreshNotifications: () => Promise<void>;
  /** Run a write; on error show a toast and return null. Refreshes data afterwards. */
  mutate: <T>(fn: () => PromiseLike<{ data: T | null; error: { message: string } | null }>, opts?: { success?: string; silent?: boolean }) => Promise<T | null>;
  patchTask: (id: string, patch: Partial<Task>) => Promise<boolean>;
  patchProject: (id: string, patch: Partial<Project>) => Promise<boolean>;
  /** Save a new order for some tasks (shown at once, then saved). */
  reorderTasks: (orders: { id: string; sort_order: number }[]) => Promise<boolean>;
}

const StoreContext = createContext<Store | null>(null);

const EMPTY: Data = {
  ready: false, profiles: [], categories: [], plants: [], projects: [], projectCodes: [], members: [], tasks: [], collaborators: [],
  dependencies: [], taskTrials: [], trialCollaborators: [], notifications: [], settings: DEFAULT_SETTINGS, interns: [],
};

export function StoreProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const toast = useToast();
  const [data, setData] = useState<Data>(EMPTY);
  const loading = useRef<Promise<void> | null>(null);
  const again = useRef<Promise<void> | null>(null);

  // trial reminders (day before and day of) are written once a day, when the app first loads that day
  const remindedOn = useRef("");
  const refreshNotifications = useCallback(async () => {
    if (!me) return;
    const today = isoDay(new Date());
    if (remindedOn.current !== `${me.id}:${today}`) {
      remindedOn.current = `${me.id}:${today}`;
      // older database without trial_reminders(): no reminders
      await supabase.rpc("trial_reminders", { p_today: today }).then(() => undefined, () => undefined);
    }
    const { data: rows } = await supabase.from("notifications").select("*").eq("user_id", me.id)
      .order("created_at", { ascending: false }).limit(60);
    setData((d) => ({ ...d, notifications: rows ?? [] }));
  }, [me]);

  const refresh = useCallback(async (): Promise<void> => {
    if (!me) return;
    // A reload is already running: it may have read the data before a save that just finished,
    // so run once more when it's done (callers wait for that second run).
    if (loading.current) { again.current ??= loading.current.then(() => { again.current = null; return refresh(); }); return again.current; }
    let finish!: () => void;
    loading.current = new Promise<void>((r) => { finish = r; });
    try {
      const [profiles, categories, projects, members, tasks, collaborators, dependencies, settingsRows, taskTrials, codes, internRows, internShares, plants, trialCollaborators] = await Promise.all([
        fetchAll<Profile>((a, b) => supabase.from("profiles").select("*").order("full_name").range(a, b)),
        fetchAll<Category>((a, b) => supabase.from("categories").select("*").order("sort_order").order("name").range(a, b)),
        fetchAll<Project>((a, b) => supabase.from("projects").select("*").order("start_date", { nullsFirst: false }).range(a, b)),
        fetchAll<ProjectMember>((a, b) => supabase.from("project_members").select("project_id,user_id").range(a, b)),
        fetchAll<Task>((a, b) => supabase.from("tasks").select("*").order("sort_order").order("created_at").order("id").range(a, b)),
        fetchAll<Collaborator>((a, b) => supabase.from("task_collaborators").select("*").range(a, b)),
        fetchAll<Dependency>((a, b) => supabase.from("task_dependencies").select("task_id,depends_on_id").range(a, b)),
        fetchAll<{ key: string; value: unknown }>((a, b) => supabase.from("app_settings").select("key,value").range(a, b)),
        // the trial links table may not exist yet on an older database: carry on without it
        fetchAll<TaskTrial>((a, b) => supabase.from("task_trials").select("task_id,trial_id,kind,trial:trials(*)").order("created_at").range(a, b) as unknown as PromiseLike<{ data: TaskTrial[] | null; error: { message: string } | null }>)
          .then((rows) => rows.filter((r) => r.trial), () => [] as TaskTrial[]),
        // older database without project_codes(): fall back to the projects this person can see
        supabase.rpc("project_codes").then(({ data: rows, error }) => (error ? null : (rows as string[]))),
        // older database without the interns table: no interns
        fetchAll<Intern>((a, b) => supabase.from("interns").select("*").order("name").range(a, b)).catch(() => [] as Intern[]),
        // older database without shared supervisors: none
        fetchAll<{ intern_id: string; user_id: string }>((a, b) => supabase.from("intern_supervisors").select("intern_id,user_id").range(a, b)).catch(() => []),
        // older database without plants: none
        fetchAll<Plant>((a, b) => supabase.from("plants").select("*").order("sort_order").order("name").range(a, b)).catch(() => [] as Plant[]),
        // older database without trial collaborators: none
        fetchAll<TrialCollaborator>((a, b) => supabase.from("trial_collaborators").select("trial_id,user_id,intern_name").range(a, b)).catch(() => [] as TrialCollaborator[]),
      ]);
      let interns = internRows;
      const shared = new Map<string, string[]>();
      for (const r of internShares) shared.set(r.intern_id, [...(shared.get(r.intern_id) ?? []), r.user_id]);
      interns = interns.map((i) => ({ ...i, shared_with: shared.get(i.id) ?? [] }));
      setAvatarOrder(profiles);
      const settings = { ...DEFAULT_SETTINGS } as Record<string, unknown>;
      for (const r of settingsRows) settings[r.key] = r.value;
      setData((d) => ({
        ...d, ready: true, profiles, categories, plants, projects, projectCodes: codes ?? projects.map((p) => p.code), members, tasks, collaborators, dependencies, taskTrials, trialCollaborators, interns,
        settings: settings as unknown as Settings,
      }));
    } catch (e) {
      toast.error(`Couldn't load data: ${errorText(e)}`);
      setData((d) => ({ ...d, ready: true }));
    } finally {
      loading.current = null;
      finish();
    }
  }, [me, toast]);

  useEffect(() => {
    if (!me) {
      setData(EMPTY);
      return;
    }
    refresh();
    refreshNotifications();
    const onFocus = () => { refresh(); refreshNotifications(); };
    window.addEventListener("focus", onFocus);
    const timer = window.setInterval(() => { refreshNotifications(); if (document.visibilityState === "visible") refresh(); }, 45_000);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.clearInterval(timer);
    };
  }, [me, refresh, refreshNotifications]);

  const mutate = useCallback(async <T,>(
    fn: () => PromiseLike<{ data: T | null; error: { message: string } | null }>,
    opts: { success?: string; silent?: boolean } = {},
  ) => {
    try {
      const { data: out, error } = await fn();
      if (error) throw error;
      if (opts.success) toast.success(opts.success);
      await refresh();
      return out ?? (true as unknown as T);
    } catch (e) {
      if (!opts.silent) toast.error(errorText(e));
      await refresh();
      return null;
    }
  }, [refresh, toast]);

  const patchTask = useCallback(async (id: string, patch: Partial<Task>) => {
    // optimistic
    setData((d) => ({ ...d, tasks: d.tasks.map((t) => (t.id === id ? { ...t, ...patch } : t)) }));
    const r = await mutate(() => supabase.from("tasks").update(patch).eq("id", id).select("id"));
    if (r && Array.isArray(r) && r.length === 0) {
      toast.error("You don't have permission to change this task.");
      return false;
    }
    return r !== null;
  }, [mutate, toast]);

  const reorderTasks = useCallback(async (orders: { id: string; sort_order: number }[]) => {
    if (!orders.length) return true;
    const m = new Map(orders.map((o) => [o.id, o.sort_order]));
    setData((d) => ({ ...d, tasks: d.tasks.map((t) => (m.has(t.id) ? { ...t, sort_order: m.get(t.id)! } : t)).sort((a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)) }));
    const results = await Promise.all(orders.map((o) => supabase.from("tasks").update({ sort_order: o.sort_order }).eq("id", o.id).select("id")));
    const failed = results.find((r) => r.error || !r.data?.length);
    if (failed) toast.error(failed.error ? errorText(failed.error) : "You don't have permission to change this task.");
    await refresh();
    return !failed;
  }, [refresh, toast]);

  const patchProject = useCallback(async (id: string, patch: Partial<Project>) => {
    setData((d) => ({ ...d, projects: d.projects.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
    const r = await mutate(() => supabase.from("projects").update(patch).eq("id", id).select("id"));
    if (r && Array.isArray(r) && r.length === 0) {
      toast.error("You don't have permission to change this project.");
      return false;
    }
    return r !== null;
  }, [mutate, toast]);

  // Templates are projects too. Everywhere but the Project Templates pages they are left out of
  // the project and task lists, so dashboards, workload, My tasks and search never count them.
  const inTemplates = useLocation().pathname.startsWith("/templates");

  const store = useMemo<Store>(() => {
    const templates = data.projects.filter((p) => p.is_template);
    const templateIds = new Set(templates.map((p) => p.id));
    const templateTasks = data.tasks.filter((t) => !!t.project_id && templateIds.has(t.project_id));
    const projects = inTemplates || !templates.length ? data.projects : data.projects.filter((p) => !p.is_template);
    const tasks = inTemplates || !templateTasks.length ? data.tasks : data.tasks.filter((t) => !t.project_id || !templateIds.has(t.project_id));
    const profileById = new Map(data.profiles.map((p) => [p.id, p]));
    const projectById = new Map<string | null, Project>(data.projects.map((p) => [p.id, p]));
    const categoryById = new Map(data.categories.map((c) => [c.id, c]));
    const plantById = new Map(data.plants.map((p) => [p.id, p]));
    const taskById = new Map(data.tasks.map((t) => [t.id, t]));
    const internById = new Map(data.interns.map((i) => [i.id, i]));
    const taskNumber = numberTasks(data.tasks);
    const memberMap = new Map<string, Set<string>>();
    for (const m of data.members) {
      if (!memberMap.has(m.project_id)) memberMap.set(m.project_id, new Set());
      memberMap.get(m.project_id)!.add(m.user_id);
    }
    const empty = new Set<string>();
    const blockersOf = (id: string) => ({
      tasks: data.dependencies.filter((d) => d.task_id === id).map((d) => taskById.get(d.depends_on_id))
        .filter((t): t is Task => !!t && t.status !== "done"),
      trials: data.taskTrials.filter((l) => l.task_id === id && l.kind === "predecessor" && l.trial.status !== "done").map((l) => l.trial),
    });
    return {
      ...data, projects, tasks, templates, templateTasks, profileById, projectById, categoryById, plantById, taskById, taskNumber, internById, blockersOf,
      membersOf: (id: string | null) => (id && memberMap.get(id)) || empty,
      refresh, refreshNotifications, mutate, patchTask, patchProject, reorderTasks,
    };
  }, [data, inTemplates, refresh, refreshNotifications, mutate, patchTask, patchProject, reorderTasks]);

  return <StoreContext.Provider value={store}>{children}</StoreContext.Provider>;
}

export function useStore() {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error("useStore outside StoreProvider");
  return ctx;
}

/** Where a task lives, for one-line labels: "RD-26-PN-01 · Pen refill", or "Pens · no project". */
export function taskPlace(store: Pick<Store, "projectById" | "categoryById">, t: Task): string {
  const p = store.projectById.get(t.project_id);
  if (p) return `${p.code} · ${p.name}`;
  const c = t.category_id ? store.categoryById.get(t.category_id) : undefined;
  return `${c?.name ?? "No category"} · no project`;
}

/** Link that opens a task: on its project page, or on My tasks when it has no project. */
export function taskHref(t: Pick<Task, "id" | "project_id">): string {
  return t.project_id ? `/projects/${t.project_id}?task=${t.id}` : `/my-tasks?task=${t.id}`;
}
