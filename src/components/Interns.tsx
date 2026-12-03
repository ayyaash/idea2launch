import { useMemo, useState, type ReactNode } from "react";
import { ArrowRightLeft, Check, GraduationCap, Users, LogOut, Pencil, Plus, Trash2 } from "lucide-react";
import { useAuth } from "../lib/auth";
import { useStore } from "../lib/store";
import { errorText, supabase } from "../lib/supabase";
import { canContribute } from "../lib/perms";
import { cleanName, internPerson, internsOnLogin, namesList, supervises, supervisorIds, seesAllInterns, setCurrentInternId, useCurrentIntern } from "../lib/interns";
import type { Intern } from "../lib/types";
import { Avatar, Button, Card, Field, Input, Modal, Select, Spinner, cx } from "./ui";
import { useToast } from "./Toast";

/** On an Intern login, nothing opens until the intern says who they are. */
export function InternGate({ children }: { children: ReactNode }) {
  const { me } = useAuth();
  const store = useStore();
  const current = useCurrentIntern();
  if (me?.role !== "intern" || current) return <>{children}</>;
  if (!store.ready) return <Spinner label="Starting" />;
  return <WhichIntern />;
}

function WhichIntern() {
  const { me, signOut } = useAuth();
  const { interns, profileById } = useStore();
  // only the interns bound to this login (plus any not bound to a login yet)
  const active = me ? internsOnLogin(interns, me.id).sort((x, y) => x.name.localeCompare(y.name)) : [];
  const [pick, setPick] = useState("");
  const chosen = active.find((i) => i.id === pick);
  const sup = chosen ? namesList(supervisorIds(chosen), (id) => profileById.get(id)?.full_name) : "";

  return (
    <div className="grid min-h-full place-items-center bg-canvas px-4 py-10">
      <Card className="w-full max-w-md p-6">
        <div className="mb-5 flex items-center gap-3">
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-sky-500/10 text-sky-600"><GraduationCap className="size-5" /></span>
          <div className="min-w-0">
            <h1 className="text-lg font-semibold text-ink">Which intern are you?</h1>
            <p className="text-sm text-slate-500">This login is shared. Pick your name to see your own to-dos and tasks.</p>
          </div>
        </div>
        {active.length === 0 ? (
          <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600 ring-1 ring-line-soft">
            No interns have been added to this login yet. Ask the person you report to to add you under <b>My account → My interns</b>, then sign in again.
          </p>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); if (me && chosen) setCurrentInternId(me.id, chosen.id); }} className="space-y-3">
            <Select autoFocus aria-label="Your name" value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">Select your name</option>
              {active.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
            </Select>
            {chosen && (
              <p className="flex items-center gap-2 text-sm text-slate-600">
                <Avatar person={internPerson(chosen)} size={24} />{sup ? `Reports to ${sup}` : chosen.name}
              </p>
            )}
            <Button type="submit" variant="primary" className="w-full justify-center" disabled={!chosen}>Continue</Button>
          </form>
        )}
        <div className="mt-5 flex justify-end">
          <Button variant="ghost" icon={<LogOut className="size-4" />} onClick={signOut}>Sign out</Button>
        </div>
      </Card>
    </div>
  );
}

/** Account page: the interns you supervise (all interns for Admin / Manager / Project Coordinator). */
export function MyInterns() {
  const { me } = useAuth();
  const store = useStore();
  const toast = useToast();
  const [name, setName] = useState("");
  const [login, setLogin] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  // Transfer (move their unfinished work) or Remove (optionally moving it first)
  const [action, setAction] = useState<{ kind: "transfer" | "remove" | "share"; intern: Intern } | null>(null);
  const [target, setTarget] = useState("");
  const [busy, setBusy] = useState(false);
  const all = seesAllInterns(me);

  const list = useMemo(() => store.interns
    .filter((i) => all || supervises(me, i))
    .sort((a, b) => a.name.localeCompare(b.name)), [store.interns, all, me?.id]);
  // the shared Intern logins an intern can be bound to
  const logins = store.profiles.filter((p) => p.role === "intern" && p.is_active).sort((a, b) => a.full_name.localeCompare(b.full_name));
  const loginPick = login || (logins.length === 1 ? logins[0].id : "");
  if (!me || !canContribute(me)) return null;
  const taken = (n: string, except?: string) => store.interns.find((i) => i.id !== except && i.name.toLowerCase() === n.toLowerCase());
  const openTasks = (i: Intern) => {
    const collab = new Set(store.collaborators.filter((c) => c.intern_name === i.name).map((c) => c.task_id));
    return store.tasks.filter((t) => (t.intern_name === i.name || collab.has(t.id)) && t.status !== "done").length;
  };

  async function add() {
    const n = cleanName(name);
    if (!n) return;
    if (!loginPick) return toast.error("Pick which Intern login this intern signs in with.");
    const dup = taken(n);
    if (dup) {
      const sup = namesList(supervisorIds(dup), (id) => store.profileById.get(id)?.full_name);
      return toast.error(`There is already an intern called ${dup.name}${sup ? ` (reports to ${sup})` : ""}. Add a surname to tell them apart.`);
    }
    const ok = await store.mutate(() => supabase.from("interns").insert({ name: n, supervisor_id: me!.id, login_id: loginPick }).select("id"), { success: `${n} added. They can now pick their name when they sign in.` });
    if (ok) setName("");
  }
  async function rename() {
    if (!editing) return;
    const n = cleanName(editing.name);
    const before = store.internById.get(editing.id);
    if (!n || !before || n === before.name) return setEditing(null);
    if (taken(n, editing.id)) return toast.error(`There is already an intern called ${n}.`);
    // the database moves the intern's tasks and trials to the new name too
    const ok = await store.mutate(() => supabase.from("interns").update({ name: n }).eq("id", editing.id).select("id"), { success: "Name changed" });
    if (ok) setEditing(null);
  }
  const setLoginOf = (i: Intern, login_id: string) =>
    store.mutate(() => supabase.from("interns").update({ login_id: login_id || null }).eq("id", i.id).select("id"),
      { success: `${i.name} now signs in with ${store.profileById.get(login_id)?.full_name ?? "any Intern login"}` });

  async function run() {
    if (!action) return;
    const from = action.intern;
    const to = target ? store.internById.get(target) : undefined;
    if (action.kind === "transfer" && !to) return toast.error("Pick the intern who takes over the work.");
    setBusy(true);
    let moved = "";
    if (to) {
      const { data, error } = await supabase.rpc("transfer_intern_work", { p_from: from.id, p_to: to.id });
      if (error) { setBusy(false); return toast.error(errorText(error)); }
      const r = data as { tasks: number; trials: number; todos: number };
      moved = `${r.tasks} task${r.tasks === 1 ? "" : "s"}, ${r.trials} trial${r.trials === 1 ? "" : "s"} and ${r.todos} to-do${r.todos === 1 ? "" : "s"} moved to ${to.name}.`;
    }
    if (action.kind === "remove") {
      const { data, error } = await supabase.from("interns").delete().eq("id", from.id).select("id");
      if (error || !data?.length) { setBusy(false); await store.refresh(); return toast.error(error ? errorText(error) : "You can't remove this intern."); }
    }
    await store.refresh();
    setBusy(false);
    setAction(null);
    toast.success(action.kind === "remove" ? `${from.name} removed.${moved ? " " + moved : ""}` : moved);
  }

  const others = action ? store.interns.filter((i) => i.id !== action.intern.id).sort((a, b) => a.name.localeCompare(b.name)) : [];

  return (
    <Card className="mb-5 p-5">
      <div className="mb-1 flex items-center gap-2">
        <GraduationCap className="size-5 text-sky-600" />
        <h2 className="font-semibold">{all ? "Interns" : "My interns"}</h2>
      </div>
      <p className="mb-4 text-sm text-slate-500">
        Each intern signs in with one of the shared Intern logins and picks their name. Interns you add report to you, and you can see and add to their to-dos.
        {all && " As " + (me.role === "coordinator" ? "a Project Coordinator" : me.role === "manager" ? "a Manager" : "an Admin") + " you can see every intern."}
      </p>
      <form className="mb-4 flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); add(); }}>
        <Input aria-label="New intern's name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="New intern's full name" className="min-w-0 flex-1 basis-48" />
        <Select aria-label="Intern login they sign in with" value={loginPick} onChange={(e) => setLogin(e.target.value)} className="w-auto max-sm:flex-1">
          <option value="">{logins.length ? "Which Intern login?" : "No Intern logins yet"}</option>
          {logins.map((l) => <option key={l.id} value={l.id}>Signs in with {l.full_name}</option>)}
        </Select>
        <Button type="submit" variant="primary" icon={<Plus className="size-4" />} disabled={!cleanName(name) || !loginPick}>Add</Button>
      </form>
      {list.length === 0 ? (
        <p className="text-sm text-slate-500">No interns yet.</p>
      ) : (
        <ul className="divide-y divide-line-soft">
          {list.map((i) => {
            const sups = namesList(supervisorIds(i), (id) => store.profileById.get(id)?.full_name, me.id);
            const canEdit = all || supervises(me, i);
            return (
              <li key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5">
                <Avatar person={internPerson(i)} size={30} />
                {editing?.id === i.id ? (
                  <form className="flex min-w-0 flex-1 gap-2" onSubmit={(e) => { e.preventDefault(); rename(); }}>
                    <Input autoFocus aria-label="Intern's name" value={editing.name} maxLength={60} className="h-8 py-1"
                      onChange={(e) => setEditing({ id: i.id, name: e.target.value })} onKeyDown={(e) => { if (e.key === "Escape") setEditing(null); }} />
                    <Button size="sm" type="submit" variant="primary">Save</Button>
                    <Button size="sm" type="button" onClick={() => setEditing(null)}>Cancel</Button>
                  </form>
                ) : (<>
                  <span className="min-w-0 flex-1 basis-48">
                    <span className="block truncate text-sm font-medium text-ink">{i.name}</span>
                    {(all || i.shared_with.length > 0) && <span className="block truncate text-xs text-slate-500">{sups ? `Reports to ${sups}` : "No supervisor"}</span>}
                  </span>
                  {canEdit ? (
                    <Select aria-label={`Intern login for ${i.name}`} value={i.login_id ?? ""} onChange={(e) => setLoginOf(i, e.target.value)}
                      className={cx("h-8 w-auto max-w-44 py-1 text-[13px]", !i.login_id && "ring-2 ring-amber-400")}>
                      {!i.login_id && <option value="">Pick their login</option>}
                      {logins.map((l) => <option key={l.id} value={l.id}>{l.full_name}</option>)}
                    </Select>
                  ) : i.login_id && <span className="text-xs text-slate-500">{store.profileById.get(i.login_id)?.full_name}</span>}
                  {canEdit && <span className="flex">
                    <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setEditing({ id: i.id, name: i.name })}>Rename</Button>
                    <Button size="sm" variant="ghost" icon={<Users className="size-3.5" />} onClick={() => setAction({ kind: "share", intern: i })}>Share</Button>
                    <Button size="sm" variant="ghost" icon={<ArrowRightLeft className="size-3.5" />} onClick={() => { setTarget(""); setAction({ kind: "transfer", intern: i }); }}>Transfer</Button>
                    <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50" icon={<Trash2 className="size-3.5" />} onClick={() => { setTarget(""); setAction({ kind: "remove", intern: i }); }}>Remove</Button>
                  </span>}
                </>)}
              </li>
            );
          })}
        </ul>
      )}

      <Modal open={action?.kind === "share"} onClose={() => setAction(null)} title={`Share ${action?.intern.name ?? ""}`}
        footer={<Button variant="primary" onClick={() => setAction(null)}>Done</Button>}>
        {action?.kind === "share" && <ShareIntern intern={store.internById.get(action.intern.id) ?? action.intern} />}
      </Modal>

      <Modal open={!!action && action.kind !== "share"} onClose={() => !busy && setAction(null)}
        title={action?.kind === "remove" ? `Remove ${action.intern.name}?` : `Transfer ${action?.intern.name ?? ""}'s work`}
        footer={<>
          <Button onClick={() => setAction(null)} disabled={busy}>Cancel</Button>
          {action?.kind === "remove"
            ? <Button variant="primary" className="bg-red-600 hover:bg-red-700" loading={busy} onClick={run}>{target ? "Transfer and remove" : "Remove"}</Button>
            : <Button variant="primary" loading={busy} disabled={!target} onClick={run}>Transfer</Button>}
        </>}>
        {action && action.kind !== "share" && <div className="space-y-4 text-sm">
          <p className="text-slate-600">
            {action.kind === "remove"
              ? `${action.intern.name} will no longer be on the "Which intern are you?" list. Their to-dos are deleted unless you move them. Finished tasks and trials keep their name as history.`
              : `Moves ${action.intern.name}'s unfinished work to another intern: open tasks and subtasks, planned or postponed trials, and to-dos not done. Finished work stays under ${action.intern.name}'s name.`}
            {openTasks(action.intern) > 0 && ` ${action.intern.name} has ${openTasks(action.intern)} open task${openTasks(action.intern) === 1 ? "" : "s"}.`}
          </p>
          <Field label={action.kind === "remove" ? "Move their unfinished work to" : "New intern"}>
            <Select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="">{action.kind === "remove" ? "Don't move it" : others.length ? "Pick the intern who takes over" : "Add the new intern first"}</option>
              {others.map((o) => <option key={o.id} value={o.id}>{o.name}{o.login_id ? ` · ${store.profileById.get(o.login_id)?.full_name ?? ""}` : ""}</option>)}
            </Select>
          </Field>
          {action.kind === "transfer" && <p className="text-xs text-slate-500">Tasks and trials move to the new intern's Intern login. {action.intern.name} stays on the list. Use Remove to take them off.</p>}
        </div>}
      </Modal>
    </Card>
  );
}

/** Tick the members an intern also reports to. Changes save at once. */
function ShareIntern({ intern }: { intern: Intern }) {
  const store = useStore();
  const toast = useToast();
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState("");
  const people = store.profiles
    .filter((p) => p.is_active && ["admin", "manager", "coordinator", "member"].includes(p.role) && p.id !== intern.supervisor_id)
    .filter((p) => p.full_name.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(intern.shared_with.includes(b.id)) - Number(intern.shared_with.includes(a.id)) || a.full_name.localeCompare(b.full_name));
  const main = intern.supervisor_id ? store.profileById.get(intern.supervisor_id) : undefined;

  async function toggle(id: string) {
    setBusy(id);
    const on = intern.shared_with.includes(id);
    const { error } = on
      ? await supabase.from("intern_supervisors").delete().eq("intern_id", intern.id).eq("user_id", id)
      : await supabase.from("intern_supervisors").insert({ intern_id: intern.id, user_id: id });
    if (error) toast.error(errorText(error));
    await store.refresh();
    setBusy("");
  }

  return (
    <div className="space-y-3 text-sm">
      <p className="text-slate-600">
        {intern.name} reports to everyone ticked here{main ? `, as well as ${main.full_name}` : ""}. They all see and add to {intern.name}'s to-dos and can rename, transfer or remove them.
      </p>
      <Input aria-label="Find a person" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person" />
      <div className="-mx-1 max-h-72 overflow-y-auto p-1">
        {people.map((p) => {
          const on = intern.shared_with.includes(p.id);
          return (
            <button key={p.id} type="button" role="checkbox" aria-checked={on} disabled={!!busy} onClick={() => toggle(p.id)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-slate-100 disabled:opacity-60">
              <span className={cx("grid size-5 place-items-center rounded-md ring-1", on ? "bg-brand-500 text-on-accent ring-brand-500" : "ring-slate-300")}>{on && <Check className="size-3.5" />}</span>
              <Avatar person={p} size={24} />
              <span className="flex-1 truncate text-ink">{p.full_name}</span>
            </button>
          );
        })}
        {people.length === 0 && <p className="px-2 py-3 text-center text-slate-500">No one matches.</p>}
      </div>
    </div>
  );
}
