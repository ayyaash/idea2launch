import type { Profile, Project, Task } from "./types";

// Mirrors the database rules (supabase/migrations). The database is the real gatekeeper;
// these only decide which buttons to show.
export function isAdmin(me: Profile | null) {
  return me?.role === "admin";
}
export function isManager(me: Profile | null) {
  return me?.role === "admin" || me?.role === "manager";
}
/** Everyone except Viewers and Interns adds and edits work. */
export function canContribute(me: Profile | null) {
  return !!me && me.role !== "viewer" && me.role !== "intern";
}
export const isIntern = (me: Profile | null) => me?.role === "intern";
/** Interns can change the status of (and comment on) tasks they own or help on, nothing else. */
export function internOnTask(me: Profile | null, task: Task, collaboratorIds: string[]) {
  return isIntern(me) && (task.owner_id === me!.id || collaboratorIds.includes(me!.id));
}
/** Everyone except Viewers can add projects; a Member's project waits for approval. */
export function canCreateProject(me: Profile | null) {
  return canContribute(me);
}
/** Admin, Manager or Network Planner: approves projects, deletes tasks and projects. */
export function canApprove(me: Profile | null) {
  return !!me && ["admin", "manager", "coordinator"].includes(me.role);
}
export function canManageProject(me: Profile | null, project: Project | undefined) {
  if (!me || !project) return false;
  return canApprove(me) || (canContribute(me) && project.lead_id === me.id);
}
export function canEditProject(me: Profile | null, project: Project | undefined, memberIds: Set<string>) {
  if (!me || !project) return false;
  return canManageProject(me, project) || (canContribute(me) && memberIds.has(me.id));
}
/** Anyone except Viewers can add tasks to an approved project, or to a project they work on. */
export function canAddTask(me: Profile | null, project: Project | undefined, memberIds: Set<string>) {
  if (!me || !project) return false;
  return canEditProject(me, project, memberIds) || (canContribute(me) && project.approval === "approved");
}
export function canDeleteTask(me: Profile | null) {
  return canApprove(me);
}
/** Admin, Manager or Network Planner deletes projects. */
export function canDeleteProject(me: Profile | null) {
  return canApprove(me);
}
/** A task without a project: anyone who adds work can change it. Otherwise the project's rule. */
export function canEditTask(me: Profile | null, task: Task | undefined, project: Project | undefined, memberIds: Set<string>) {
  if (task && !task.project_id) return canContribute(me);
  return canEditProject(me, project, memberIds);
}
