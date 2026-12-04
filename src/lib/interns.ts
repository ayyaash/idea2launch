import { useSyncExternalStore } from "react";
import { useAuth } from "./auth";
import { useStore } from "./store";
import type { Intern, Profile } from "./types";

/*
 * Interns share Intern logins. After an Intern login signs in, the app asks "Which intern are you?"
 * and remembers the answer on this device until the next sign-in, sign-out or "Switch intern".
 */

const PREFIX = "i2l.currentIntern.";
const EVENT = "i2l:intern-changed";
const memory = new Map<string, string>(); // when the browser blocks storage

function read(userId: string): string | null {
  try { return localStorage.getItem(PREFIX + userId); } catch { return memory.get(userId) ?? null; }
}

export function setCurrentInternId(userId: string, internId: string | null) {
  try {
    if (internId) localStorage.setItem(PREFIX + userId, internId); else localStorage.removeItem(PREFIX + userId);
  } catch { /* storage blocked */ }
  if (internId) memory.set(userId, internId); else memory.delete(userId);
  window.dispatchEvent(new Event(EVENT));
}

/** Forget the chosen intern (on sign-in and sign-out), so the next person is asked again. */
export function forgetCurrentIntern() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k?.startsWith(PREFIX)) localStorage.removeItem(k);
    }
  } catch { /* storage blocked */ }
  memory.clear();
  window.dispatchEvent(new Event(EVENT));
}

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => { window.removeEventListener(EVENT, cb); window.removeEventListener("storage", cb); };
}

/** On an Intern login: the intern using the app right now (null until they pick, or for everyone else). */
export function useCurrentIntern(): Intern | null {
  const { me } = useAuth();
  const { internById } = useStore();
  const id = useSyncExternalStore(subscribe, () => (me ? read(me.id) : null));
  if (me?.role !== "intern" || !id) return null;
  const intern = internById.get(id);
  return intern?.active ? intern : null;
}

/** Admins, Managers and Network Planners see every intern's to-dos. */
export const seesAllInterns = (me: Profile | null) => !!me && ["admin", "manager", "coordinator"].includes(me.role);

/** Interns whose to-dos this person can open: their own interns, or all for Admin / Manager / Network Planner. */
export function useVisibleInterns(): Intern[] {
  const { me } = useAuth();
  const { interns } = useStore();
  if (!me || me.role === "intern" || me.role === "viewer") return [];
  return interns.filter((i) => i.active && (seesAllInterns(me) || supervises(me, i)));
}

/** Is this person one of the intern's supervisors (the one who added them, or shared with)? */
export const supervises = (me: Profile | null, i: Intern) => !!me && (i.supervisor_id === me.id || i.shared_with.includes(me.id));

/** Everyone the intern reports to: main supervisor first, then the people they're shared with. */
export const supervisorIds = (i: Intern) => [...(i.supervisor_id ? [i.supervisor_id] : []), ...i.shared_with];

/** Lets an intern use <Avatar>, which expects a person. */
export const internPerson = (i: Intern) => ({ id: i.id, full_name: i.name, username: i.name }) as Profile;

/** Interns who sign in with this Intern login (and any not bound to a login yet). */
export const internsOnLogin = (interns: Intern[], loginId: string) => interns.filter((i) => i.active && (i.login_id === loginId || !i.login_id));

/** Tidy a typed name: trim and single spaces. */
export const cleanName = (s: string) => s.trim().replace(/\s+/g, " ");

/** "Ruwan", "Ruwan and Dilani", "Ruwan, Dilani and Sam" (you = "you"). */
export function namesList(ids: string[], nameOf: (id: string) => string | undefined, meId?: string) {
  const names = ids.map((id) => (id === meId ? "you" : nameOf(id))).filter(Boolean) as string[];
  return names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
