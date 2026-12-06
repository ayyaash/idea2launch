import { differenceInCalendarDays, format, isValid, parseISO } from "date-fns";
import type { Priority, ProjectStatus, Role, TaskStatus } from "./types";

export const ROLE_LABEL: Record<Role, string> = {
  admin: "Admin",
  manager: "Manager",
  coordinator: "Network Planner",
  member: "Member",
  intern: "Intern",
  viewer: "Viewer",
};
export const ROLE_HELP: Record<Role, string> = {
  admin: "Everything, including people and settings",
  manager: "Full control over every project",
  coordinator: "Approves, edits and deletes any project",
  member: "Works on tasks in projects they're assigned to",
  intern: "Can't add tasks; moves tasks assigned to them through to Done",
  viewer: "Can see everything, can't change anything",
};
export const ROLES: Role[] = ["admin", "manager", "coordinator", "member", "intern", "viewer"];

export const PROJECT_STATUSES: ProjectStatus[] = ["planning", "active", "on_hold", "completed", "cancelled"];
export const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  planning: "Forecasted",
  active: "Active",
  on_hold: "On hold",
  completed: "Completed",
  cancelled: "Cancelled",
};
export const PROJECT_STATUS_STYLE: Record<ProjectStatus, string> = {
  planning: "bg-sky-100/70 text-sky-700 ring-transparent before:size-1.5 before:rounded-full before:bg-current",
  active: "bg-emerald-100/70 text-emerald-700 ring-transparent before:size-1.5 before:rounded-full before:bg-current",
  on_hold: "bg-amber-100/80 text-amber-800 ring-transparent before:size-1.5 before:rounded-full before:bg-current",
  completed: "bg-indigo-100/70 text-indigo-700 ring-transparent before:size-1.5 before:rounded-full before:bg-current",
  cancelled: "bg-slate-100 text-slate-500 ring-transparent before:size-1.5 before:rounded-full before:bg-current",
};
export const PROJECT_STATUS_BAR: Record<ProjectStatus, string> = {
  planning: "#0EA5E9",
  active: "#10B981",
  on_hold: "#F59E0B",
  completed: "#4F46E5",
  cancelled: "#94A3B8",
};

export const TASK_STATUSES: TaskStatus[] = ["todo", "in_progress", "review", "done"];
export const TASK_STATUS_LABEL: Record<TaskStatus, string> = {
  todo: "To do",
  in_progress: "In progress",
  review: "Review",
  done: "Done",
};
export const TASK_STATUS_STYLE: Record<TaskStatus, string> = {
  todo: "bg-slate-100 text-slate-600 ring-transparent before:size-1.5 before:rounded-full before:bg-current",
  in_progress: "bg-blue-100/70 text-blue-700 ring-transparent before:size-1.5 before:rounded-full before:bg-current",
  review: "bg-violet-100/70 text-violet-700 ring-transparent before:size-1.5 before:rounded-full before:bg-current",
  done: "bg-emerald-100/70 text-emerald-700 ring-transparent before:size-1.5 before:rounded-full before:bg-current",
};
export const TASK_STATUS_DOT: Record<TaskStatus, string> = {
  todo: "bg-slate-400",
  in_progress: "bg-blue-500",
  review: "bg-violet-500",
  done: "bg-emerald-500",
};

export const PRIORITIES: Priority[] = ["high", "medium", "low"];
export const PRIORITY_LABEL: Record<Priority, string> = { high: "High", medium: "Medium", low: "Low" };
/** Sorts High first, then Medium, then Low. */
export const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };
export const byPriority = (a: { priority?: Priority }, b: { priority?: Priority }) =>
  PRIORITY_RANK[a.priority ?? "medium"] - PRIORITY_RANK[b.priority ?? "medium"];
export const PRIORITY_MARK: Record<Priority, string> = { high: "!!!", medium: "!!", low: "!" };
export const PRIORITY_MARK_COLOR: Record<Priority, string> = { high: "text-red-600", medium: "text-amber-600", low: "text-slate-500" };
export const PRIORITY_STYLE: Record<Priority, string> = {
  high: "bg-red-50 text-red-700 ring-transparent",
  medium: "bg-amber-50 text-amber-800 ring-transparent",
  low: "bg-slate-100 text-slate-600 ring-transparent",
};

export const SWATCHES = [
  "#072A62", "#1D4ED8", "#0EA5E9", "#14B8A6", "#10B981", "#84CC16",
  "#FAAC04", "#F26A10", "#EF4444", "#EC4899", "#8B5CF6", "#64748B",
];

export function toDate(d: string | null | undefined): Date | null {
  if (!d) return null;
  const v = parseISO(d);
  return isValid(v) ? v : null;
}

export function fmtDate(d: string | null | undefined, pattern = "d MMM yyyy") {
  const v = toDate(d);
  return v ? format(v, pattern) : "";
}

export function fmtShort(d: string | null | undefined) {
  const v = toDate(d);
  if (!v) return "";
  return format(v, v.getFullYear() === new Date().getFullYear() ? "d MMM" : "d MMM yy");
}

/** A random secret for share links (36 hex characters). */
export const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");

export function isoDay(d: Date) {
  return format(d, "yyyy-MM-dd");
}

export function dueLabel(due: string | null, done: boolean): { text: string; tone: "late" | "soon" | "normal" } | null {
  const v = toDate(due);
  if (!v) return null;
  const days = differenceInCalendarDays(v, new Date());
  if (done) return { text: fmtShort(due), tone: "normal" };
  if (days < 0) return { text: days === -1 ? "Yesterday" : `${-days} days late`, tone: "late" };
  if (days === 0) return { text: "Today", tone: "soon" };
  if (days === 1) return { text: "Tomorrow", tone: "soon" };
  if (days < 7) return { text: format(v, "EEEE"), tone: "soon" };
  return { text: fmtShort(due), tone: "normal" };
}

export function fmtRange(start: string | null, end: string | null) {
  const s = toDate(start), e = toDate(end);
  if (!s || !e) return "";
  if (s.getTime() === e.getTime()) return fmtShort(end);
  if (s.getFullYear() === e.getFullYear() && s.getMonth() === e.getMonth()) return `${format(s, "d")} – ${format(e, "d MMM")}`;
  return `${fmtShort(start)} – ${fmtShort(end)}`;
}

export function fmtBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/* Avatar colours: picked automatically from a small Atlas palette. People take the colours in
   turn, in the order they joined, so the colours spread evenly and a new person never changes
   anyone else's. All shades keep white initials readable. */
export const AVATAR_PALETTE = [
  "#072A62", // Atlas navy
  "#C2410C", // deep orange
  "#0F766E", // teal
  "#475569", // slate
  "#9F1239", // burgundy
  "#15803D", // green
  "#92400E", // brown
  "#3730A3", // indigo
];
const avatarOrder = new Map<string, number>();
export function setAvatarOrder(people: { id: string; created_at: string }[]) {
  avatarOrder.clear();
  [...people].sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
    .forEach((p, i) => avatarOrder.set(p.id, i));
}
export function avatarColor(id: string) {
  let n = avatarOrder.get(id);
  if (n === undefined) { n = 0; for (const c of id) n = (n * 31 + c.charCodeAt(0)) >>> 0; }
  return AVATAR_PALETTE[n % AVATAR_PALETTE.length];
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function timeAgo(iso: string) {
  const secs = (Date.now() - new Date(iso).getTime()) / 1000;
  if (secs < 60) return "just now";
  if (secs < 3600) return `${Math.floor(secs / 60)}m ago`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h ago`;
  if (secs < 86400 * 7) return `${Math.floor(secs / 86400)}d ago`;
  return format(new Date(iso), "d MMM");
}
