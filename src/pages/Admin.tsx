import { FORM_TYPES, FORM_TYPE_LABEL } from "../lib/trialForms";
import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { BirthdayField, birthdayError } from "../components/BirthdayField";
import { fmtBirthday } from "../lib/birthdays";
import { UserPlus, KeyRound, Trash2, Tags, SlidersHorizontal, Users, ShieldCheck, GripVertical, Copy, RefreshCw, Search, Pencil, Settings, Check, X } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import { categoryCode, initials } from "../lib/projectCode";
import { ROLES, ROLE_HELP, ROLE_LABEL, SWATCHES, fmtDate } from "../lib/format";
import type { Category, Profile, Role } from "../lib/types";
import { Avatar, Button, Card, ColorPicker, Field, IconButton, Input, Modal, PageHeader, Select, Spinner, Tabs, cx, useConfirm } from "../components/ui";
import { useToast } from "../components/Toast";
import { PlantsAdmin } from "../components/PlantsAdmin";
import { Factory } from "lucide-react";

type Tab = "people" | "categories" | "plants" | "settings" | "roles";

async function callAdmin(body: Record<string, unknown>): Promise<{ ok?: boolean; error?: string; id?: string }> {
  const { data, error } = await supabase.functions.invoke("admin-users", { body });
  if (error) {
    let msg = error.message;
    try { const ctx = await (error as { context?: Response }).context?.json(); if (ctx?.error) msg = ctx.error; } catch { /* ignore */ }
    if (/Failed to send a request|FunctionsFetchError/i.test(msg)) msg = "The admin-users function isn't reachable. Check it is deployed in Supabase (see SETUP.md).";
    return { error: msg };
  }
  return data;
}

function makePassword() {
  const words = ["Rocket", "Launch", "Spark", "Orbit", "Bright", "Nova", "Pilot", "Comet", "Ignite", "Vector"];
  const pick = () => words[crypto.getRandomValues(new Uint32Array(1))[0] % words.length];
  const n = 100 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900);
  return `${pick()}-${pick()}-${n}`;
}

export default function Admin() {
  const store = useStore();
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const admin = me?.role === "admin";
  const asked = params.get("tab") as Tab | null;
  const tab: Tab = admin ? (asked || "people") : asked === "plants" ? "plants" : "categories";
  if (!store.ready) return <Spinner />;
  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = admin ? [
    { id: "people", label: "People", icon: <Users className="size-4" /> },
    { id: "categories", label: "Categories", icon: <Tags className="size-4" /> },
    { id: "plants", label: "Plants", icon: <Factory className="size-4" /> },
    { id: "settings", label: "Settings", icon: <SlidersHorizontal className="size-4" /> },
    { id: "roles", label: "Roles & access", icon: <ShieldCheck className="size-4" /> },
  ] : [{ id: "categories", label: "Categories", icon: <Tags className="size-4" /> }, { id: "plants", label: "Plants", icon: <Factory className="size-4" /> }];
  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader icon={admin ? <Settings /> : <Tags />} title={admin ? "Admin panel" : "Categories & plants"} subtitle={admin ? "Manage people, categories, plants and app settings." : "Managers can add and edit project categories and trial plants."} />
      <Tabs value={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} tabs={tabs} />
      <div className="mt-5">
        {tab === "people" && <PeopleAdmin />}
        {tab === "categories" && <CategoriesAdmin />}
        {tab === "plants" && <PlantsAdmin />}
        {tab === "settings" && <SettingsAdmin />}
        {tab === "roles" && <RolesHelp />}
      </div>
    </div>
  );
}

/* ---------------------------- People ---------------------------- */
function PeopleAdmin() {
  const store = useStore();
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [q, setQ] = useState("");
  const [addOpen, setAddOpen] = useState(false);
  const [resetFor, setResetFor] = useState<Profile | null>(null);
  const [editFor, setEditFor] = useState<Profile | null>(null);
  const [created, setCreated] = useState<{ username: string; password: string; name: string } | null>(null);

  const list = useMemo(() => store.profiles.filter((p) => (p.full_name + p.username + p.job_title).toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => Number(b.is_active) - Number(a.is_active) || a.full_name.localeCompare(b.full_name)), [store.profiles, q]);

  async function update(p: Profile, patch: Record<string, unknown>, success: string) {
    const r = await callAdmin({ action: "update", user_id: p.id, ...patch });
    if (r.error) toast.error(r.error); else { toast.success(success); store.refresh(); }
  }

  async function remove(p: Profile) {
    const owned = store.tasks.filter((t) => t.owner_id === p.id && t.status !== "done").length;
    const ok = await confirm({
      title: `Delete ${p.full_name}?`, danger: true, confirm: "Delete permanently",
      text: `${owned ? `Their ${owned} open task(s) will become unassigned. ` : ""}Their comments stay but show as "Former member". Usually it's better to turn the account off instead, which keeps everything and blocks sign-in.`,
    });
    if (!ok) return;
    const r = await callAdmin({ action: "delete", user_id: p.id });
    if (r.error) toast.error(r.error); else { toast.success(`${p.full_name} deleted`); store.refresh(); }
  }

  const activeCount = store.profiles.filter((p) => p.is_active).length;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <Input className="pl-9" placeholder="Find a person" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Find a person" />
        </div>
        <span className="text-sm text-slate-500">{activeCount} active</span>
        <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => setAddOpen(true)}>Add person</Button>
      </div>
      <Card className="overflow-hidden">
        <div className="hidden grid-cols-[minmax(0,1fr)_140px_210px_110px_110px] gap-3 border-b border-line bg-slate-50 px-4 py-2 text-xs font-medium text-slate-500 md:grid">
          <span>Person</span><span>Username</span><span>Role</span><span>Status</span><span className="text-right">Actions</span>
        </div>
        {list.map((p) => {
          const self = p.id === me?.id;
          return (
            <div key={p.id} className={cx("grid items-center gap-x-3 gap-y-2 border-b border-line-soft px-4 py-3 md:grid-cols-[minmax(0,1fr)_140px_210px_110px_110px]", !p.is_active && "bg-slate-50 opacity-70")}>
              <div className="flex min-w-0 items-center gap-3">
                <Avatar person={p} size={34} />
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{p.full_name} {self && <span className="text-xs font-normal text-slate-400">(you)</span>}</p>
                  <p className="truncate text-xs text-slate-500">{p.job_title || "No job title"}{p.role !== "intern" && <> · {p.birth_month ? `Birthday ${fmtBirthday(p)}` : "no birthday"}</>} <span className="max-sm:hidden"> · added {fmtDate(p.created_at)}</span></p>
                </div>
              </div>
              <span className="font-mono text-sm text-slate-600">{p.username}</span>
              <Select aria-label={`Role for ${p.full_name}`} value={p.role} disabled={self}
                onChange={(e) => update(p, { role: e.target.value }, `${p.full_name} is now ${ROLE_LABEL[e.target.value as Role]}`)}>
                {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
              </Select>
              <label className={cx("flex items-center gap-2 text-sm", self && "opacity-50")}>
                <input type="checkbox" role="switch" aria-label={`Account active for ${p.full_name}`} checked={p.is_active} disabled={self} className="size-4 accent-emerald-600"
                  onChange={(e) => update(p, { is_active: e.target.checked }, e.target.checked ? `${p.full_name} can sign in again` : `${p.full_name} can no longer sign in`)} />
                {p.is_active ? "Active" : "Turned off"}
              </label>
              <div className="flex justify-end gap-1">
                <IconButton label={`Edit ${p.full_name}`} onClick={() => setEditFor(p)}><Pencil className="size-4" /></IconButton>
                <IconButton label={`Reset password for ${p.full_name}`} onClick={() => setResetFor(p)}><KeyRound className="size-4" /></IconButton>
                {!self && <IconButton label={`Delete ${p.full_name}`} onClick={() => remove(p)}><Trash2 className="size-4" /></IconButton>}
              </div>
            </div>
          );
        })}
      </Card>

      <AddPersonModal open={addOpen} onClose={() => setAddOpen(false)} onCreated={(c) => { setAddOpen(false); setCreated(c); store.refresh(); }} />
      <ResetPasswordModal person={resetFor} onClose={() => setResetFor(null)} onDone={(c) => { setResetFor(null); setCreated(c); }} />
      <EditPersonModal person={editFor} onClose={() => setEditFor(null)} />
      <CredentialsModal creds={created} onClose={() => setCreated(null)} />
    </div>
  );
}

function AddPersonModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (c: { username: string; password: string; name: string }) => void }) {
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<Role>("member");
  const [password, setPassword] = useState(makePassword());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (open) { setUsername(""); setRole("member"); setPassword(makePassword()); setErr(""); }
  }, [open]);

  async function save() {
    setErr("");
    if (!/^[a-z0-9._-]{3,32}$/.test(username)) return setErr("Username must be 3 to 32 characters: lowercase letters, numbers, dot, dash or underscore.");
    if (password.length < 8) return setErr("Password must be at least 8 characters.");
    setBusy(true);
    const r = await callAdmin({ action: "create", username, password, role });
    setBusy(false);
    if (r.error) return setErr(r.error);
    onCreated({ username, password, name: username });
  }

  return (
    <Modal open={open} onClose={onClose} title="Add a person"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Create account</Button></>}>
      <div className="space-y-4">
        <Field label="Username" hint="They'll sign in with this. Lowercase, no spaces.">
          <Input autoFocus value={username} onChange={(e) => setUsername(e.target.value.toLowerCase().replace(/\s+/g, ""))} autoComplete="off" placeholder="e.g. nimal" />
        </Field>
        <Field label="Password" hint="A one-time password. At first sign-in they enter their name and choose their own password.">
          <div className="flex gap-2">
            <Input value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="new-password" className="font-mono" />
            <IconButton label="Generate a new password" onClick={() => setPassword(makePassword())} className="ring-1 ring-slate-300"><RefreshCw className="size-4" /></IconButton>
          </div>
        </Field>
        <Field label="Role" hint={ROLE_HELP[role]}>
          <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </Select>
        </Field>
        {err && <p className="text-sm text-red-600">{err}</p>}
      </div>
    </Modal>
  );
}

function ResetPasswordModal({ person, onClose, onDone }: { person: Profile | null; onClose: () => void; onDone: (c: { username: string; password: string; name: string }) => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  useEffect(() => { if (person) { setPassword(makePassword()); setErr(""); } }, [person?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!person) return null;
  async function save() {
    if (password.length < 8) return setErr("Password must be at least 8 characters.");
    setBusy(true);
    const r = await callAdmin({ action: "reset_password", user_id: person!.id, password });
    setBusy(false);
    if (r.error) return setErr(r.error);
    onDone({ username: person!.username, password, name: person!.full_name });
  }
  return (
    <Modal open onClose={onClose} title={`Reset password for ${person.full_name}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Set new password</Button></>}>
      <Field label="New password">
        <div className="flex gap-2">
          <Input value={password} onChange={(e) => setPassword(e.target.value)} className="font-mono" autoComplete="new-password" />
          <IconButton label="Generate a new password" onClick={() => setPassword(makePassword())} className="ring-1 ring-slate-300"><RefreshCw className="size-4" /></IconButton>
        </div>
      </Field>
      {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
    </Modal>
  );
}

function EditPersonModal({ person, onClose }: { person: Profile | null; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [bm, setBm] = useState<number | null>(null);
  const [bd, setBd] = useState<number | null>(null);
  useEffect(() => { if (person) { setName(person.full_name); setTitle(person.job_title); setBm(person.birth_month); setBd(person.birth_day); } }, [person?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!person) return null;
  async function save() {
    const be = birthdayError(bm, bd);
    if (be) return toast.error(be);
    setBusy(true);
    const { error } = await supabase.from("profiles").update({ full_name: name.trim(), job_title: title.trim(), birth_month: bm, birth_day: bd, ...(bm ? { birthday_asked: true } : {}) }).eq("id", person!.id);
    setBusy(false);
    if (error) return toast.error(errorText(error));
    toast.success("Saved");
    store.refresh();
    onClose();
  }
  return (
    <Modal open onClose={onClose} title={`Edit ${person.full_name}`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save} disabled={!name.trim()}>Save</Button></>}>
      <div className="space-y-4">
        <Field label="Full name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Job title"><Input value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        {person.role !== "intern" && <div><span className="mb-1 block text-[13px] font-semibold text-slate-600">Birthday</span>
          <BirthdayField month={bm} day={bd} onChange={(m, d) => { setBm(m); setBd(d); }} /></div>}
      </div>
    </Modal>
  );
}

function CredentialsModal({ creds, onClose }: { creds: { username: string; password: string; name: string } | null; onClose: () => void }) {
  const toast = useToast();
  if (!creds) return null;
  const text = `Idea2Launch sign-in for ${creds.name}\nLink: ${window.location.origin}\nUsername: ${creds.username}\nPassword: ${creds.password}\n(You'll choose your own password when you sign in.)`;
  return (
    <Modal open onClose={onClose} title="Share these sign-in details"
      footer={<>
        <Button icon={<Copy className="size-4" />} onClick={async () => { await navigator.clipboard.writeText(text); toast.success("Copied"); }}>Copy</Button>
        <Button variant="primary" onClick={onClose}>Done</Button>
      </>}>
      <p className="mb-3 text-sm text-slate-600">Send these to {creds.name} privately. This is a one-time password: they'll be asked to choose their own when they sign in. You won't see it again, but you can always reset it.</p>
      <pre className="rounded-lg bg-slate-50 p-3 font-mono text-sm whitespace-pre-wrap ring-1 ring-line">{text}</pre>
    </Modal>
  );
}

/* ---------------------------- Categories ---------------------------- */
function CategoriesAdmin() {
  const store = useStore();
  const confirm = useConfirm();
  const toast = useToast();
  const [name, setName] = useState("");
  const [color, setColor] = useState(SWATCHES[7]);
  const [short, setShort] = useState("");
  const [editing, setEditing] = useState<Category | null>(null);
  const cats = store.categories;
  const count = (id: string) => store.projects.filter((p) => p.category_id === id).length;

  async function add() {
    if (!name.trim()) return;
    const sort = cats.length ? Math.max(...cats.map((c) => c.sort_order)) + 1 : 0;
    const code = (short.trim() || initials(name)).toUpperCase();
    const r = await store.mutate(() => supabase.from("categories").insert({ name: name.trim(), color, sort_order: sort, short_code: code }), { success: "Category added" });
    if (r) { setName(""); setShort(""); }
  }
  /** Drag a row to change the order (mouse, or the grip on a phone). The row follows the pointer and the others slide out of its way. */
  const [drag, setDrag] = useState<{ id: string; from: number; to: number; dy: number; h: number } | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const shown = order ? order.map((id) => cats.find((c) => c.id === id)).filter((c): c is Category => !!c) : cats;
  function startDrag(e: React.PointerEvent, id: string) {
    // the whole row is the handle, except its buttons
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    // on a phone only the grip drags, so the list still scrolls
    if (e.pointerType !== "mouse" && !(e.target as HTMLElement).closest("[data-grip]")) return;
    e.preventDefault();
    const rects = cats.map((c) => document.querySelector(`[data-cat-id="${c.id}"]`)!.getBoundingClientRect());
    const from = cats.findIndex((c) => c.id === id);
    if (from < 0) return;
    const h = rects[from].height;
    const top = rects[0].top, bottom = rects[rects.length - 1].bottom;
    const startY = e.clientY;
    document.body.classList.add("cursor-grabbing", "select-none");
    let cur = { id, from, to: from, dy: 0, h };
    setDrag(cur);
    const onMove = (ev: PointerEvent) => {
      // keep the row inside the list
      const dy = Math.min(Math.max(ev.clientY - startY, top - rects[from].top), bottom - rects[from].bottom);
      const mid = rects[from].top + h / 2 + dy;
      const to = rects.filter((r, i) => i !== from && r.top + r.height / 2 < mid).length;
      cur = { ...cur, dy, to };
      setDrag(cur);
    };
    const onUp = async () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      document.body.classList.remove("cursor-grabbing", "select-none");
      setDrag(null);
      if (cur.to === from) return;
      const ids = cats.map((c) => c.id).filter((x) => x !== id);
      ids.splice(cur.to, 0, id);
      setOrder(ids);
      const res = await Promise.all(ids.map((x, i) => cats.find((c) => c.id === x)!.sort_order === i ? null : supabase.from("categories").update({ sort_order: i }).eq("id", x)));
      const bad = res.find((x) => x?.error);
      if (bad?.error) toast.error(errorText(bad.error));
      await store.refresh();
      setOrder(null);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  }
  /** How far a row slides while another is dragged: the dragged row follows the pointer, the rows it passes move one place. */
  const slide = (i: number, id: string) => {
    if (!drag) return undefined;
    if (id === drag.id) return `0 ${drag.dy}px`;
    if (drag.from < drag.to && i > drag.from && i <= drag.to) return `0 ${-drag.h}px`;
    if (drag.from > drag.to && i >= drag.to && i < drag.from) return `0 ${drag.h}px`;
    return "0 0";
  };

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
      <Card className="overflow-hidden">
        {cats.length === 0 && <p className="px-4 py-8 text-center text-sm text-slate-500">No categories yet. Add your first one.</p>}
        {shown.map((c, i) => (
          <div key={c.id} data-cat-id={c.id} onPointerDown={(e) => startDrag(e, c.id)} title="Drag up or down to change the order"
            style={{ translate: slide(i, c.id) }}
            className={cx("group/cat relative flex items-center gap-3 border-b border-line-soft px-4 py-2.5 last:border-0 [&_button]:cursor-pointer",
              drag ? "cursor-grabbing" : "cursor-grab transition-colors duration-150 ease-out hover:bg-slate-50",
              // the rows being passed slide smoothly; the dragged one stays right under the pointer
              drag && drag.id !== c.id && "transition-[translate] duration-200 ease-out motion-reduce:transition-none",
              drag?.id === c.id && "cat-emboss z-10 rounded-lg bg-white ring-1 ring-brand-300")}>
            <span aria-hidden data-grip className={cx("-ml-1 flex shrink-0 touch-none items-center transition-[color,transform] duration-150 ease-out motion-reduce:transition-colors",
              drag?.id === c.id ? "scale-110 text-brand-600" : "text-slate-300 group-hover/cat:scale-110 group-hover/cat:text-brand-500")}>
              <GripVertical className="size-4" />
            </span>
            <span className={cx("size-4 shrink-0 rounded-full transition-transform duration-150 ease-out motion-reduce:transition-none", drag?.id === c.id ? "scale-125" : "group-hover/cat:scale-110")} style={{ background: c.color }} />
            <span className="w-9 shrink-0 font-mono text-xs text-slate-500" title="Short code used in project codes">{categoryCode(c)}</span>
            <span className="flex-1 text-sm font-medium">{c.name}</span>
            <span className="text-xs text-slate-500">{count(c.id)} project{count(c.id) === 1 ? "" : "s"}</span>
            <IconButton label={`Edit ${c.name}`} onClick={() => setEditing(c)}><Pencil className="size-4" /></IconButton>
            <IconButton label={`Delete ${c.name}`} onClick={async () => {
              const n = count(c.id);
              if (!(await confirm({ title: `Delete "${c.name}"?`, danger: true, confirm: "Delete", text: n ? `${n} project(s) will become "No category". The projects themselves are kept.` : undefined }))) return;
              store.mutate(() => supabase.from("categories").delete().eq("id", c.id), { success: "Category deleted" });
            }}><Trash2 className="size-4" /></IconButton>
          </div>
        ))}
      </Card>
      <Card className="h-fit p-4">
        <h3 className="mb-3 text-sm font-semibold">Add a category</h3>
        <div className="space-y-3">
          <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Product development" onKeyDown={(e) => e.key === "Enter" && add()} /></Field>
          <Field label="Short code" hint={`Used in project codes, like RD-${String(new Date().getFullYear()).slice(2)}-${(short.trim() || (name.trim() ? initials(name) : "BS")).toUpperCase()}-01.`}>
            <Input value={short} maxLength={4} className="font-mono" placeholder={name.trim() ? initials(name) : "e.g. BS"} onChange={(e) => setShort(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} />
          </Field>
          <Field label="Colour"><ColorPicker value={color} onChange={setColor} colors={SWATCHES} /></Field>
          <Button variant="primary" onClick={add} disabled={!name.trim()} className="w-full">Add category</Button>
        </div>
      </Card>
      <CategoryEdit cat={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function CategoryEdit({ cat, onClose }: { cat: Category | null; onClose: () => void }) {
  const store = useStore();
  const [name, setName] = useState("");
  const [color, setColor] = useState("");
  const [short, setShort] = useState("");
  useEffect(() => { if (cat) { setName(cat.name); setColor(cat.color); setShort(categoryCode(cat)); } }, [cat?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!cat) return null;
  return (
    <Modal open onClose={onClose} title="Edit category"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!name.trim()} onClick={async () => {
        const r = await store.mutate(() => supabase.from("categories").update({ name: name.trim(), color, short_code: (short.trim() || initials(name)).toUpperCase() }).eq("id", cat.id), { success: "Saved" });
        if (r) onClose();
      }}>Save</Button></>}>
      <div className="space-y-4">
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Short code" hint="Used for new project codes. Existing project codes stay as they are.">
          <Input value={short} maxLength={4} className="font-mono" onChange={(e) => setShort(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} />
        </Field>
        <Field label="Colour"><ColorPicker value={color} onChange={setColor} colors={SWATCHES} /></Field>
      </div>
    </Modal>
  );
}

/* ---------------------------- Settings ---------------------------- */
function SettingsAdmin() {
  const store = useStore();
  const toast = useToast();
  const [threshold, setThreshold] = useState(String(store.settings.overload_threshold));
  const [maxMb, setMaxMb] = useState(String(store.settings.max_upload_mb));
  const [company, setCompany] = useState(store.settings.company_name);
  const [weekStart, setWeekStart] = useState(String(store.settings.week_starts_on));
  const [busy, setBusy] = useState(false);

  async function save() {
    const t = Number(threshold), mb = Number(maxMb);
    if (!Number.isInteger(t) || t < 1 || t > 500) return toast.error("Overload limit must be a whole number from 1 to 500.");
    if (!Number.isInteger(mb) || mb < 1 || mb > 50) return toast.error("File size limit must be a whole number from 1 to 50 MB.");
    setBusy(true);
    const rows = [
      { key: "overload_threshold", value: t },
      { key: "company_name", value: company.trim() || "Idea2Launch" },
      { key: "week_starts_on", value: Number(weekStart) },
    ];
    const { error } = await supabase.from("app_settings").upsert(rows.map((r) => ({ ...r, updated_at: new Date().toISOString() })));
    const { error: e2 } = mb !== Number(store.settings.max_upload_mb) ? await supabase.rpc("set_max_upload_mb", { p_mb: mb }) : { error: null };
    setBusy(false);
    if (error || e2) return toast.error(errorText(error || e2));
    toast.success("Settings saved");
    store.refresh();
  }

  return (
    <>
    <Card className="max-w-2xl p-5">
      <div className="space-y-5">
        <Field label="Overload limit (open tasks per person per week)" hint="People above this number are flagged red on the Workload page.">
          <Input type="number" min={1} max={500} value={threshold} onChange={(e) => setThreshold(e.target.value)} className="max-w-32" />
        </Field>
        <Field label="Largest file people can attach (MB)" hint="Between 1 and 50 MB. Supabase's free plan includes 1 GB of file storage in total.">
          <Input type="number" min={1} max={50} value={maxMb} onChange={(e) => setMaxMb(e.target.value)} className="max-w-32" />
        </Field>
        <Field label="Week starts on">
          <Select value={weekStart} onChange={(e) => setWeekStart(e.target.value)} className="max-w-48">
            <option value="1">Monday</option>
            <option value="0">Sunday</option>
          </Select>
        </Field>
        <Field label="Company name" hint="Used as the logo's alt text and in exports.">
          <Input value={company} onChange={(e) => setCompany(e.target.value)} className="max-w-sm" />
        </Field>
        <Button variant="primary" loading={busy} onClick={save}>Save settings</Button>
      </div>
    </Card>
    <TrialFormHeaders />
      <TrialShareLink />
    </>
  );
}

/** Document control numbers printed in the header of each trial form. */
function TrialFormHeaders() {
  const store = useStore();
  const toast = useToast();
  const forms: [string, string][] = [...FORM_TYPES.map((f) => [f, FORM_TYPE_LABEL[f]] as [string, string]), ["mpt", "Main Plant Trial (MPT)"]];
  const [v, setV] = useState(() => structuredClone(store.settings.trial_form_headers ?? {}));
  const [busy, setBusy] = useState(false);
  const set = (f: string, k: "doc_number" | "version_number", x: string) => setV((o) => ({ ...o, [f]: { ...(o[f] ?? {}), [k]: x } }));
  async function save() {
    setBusy(true);
    const clean = Object.fromEntries(forms.map(([f]) => [f, { doc_number: (v[f]?.doc_number ?? "").trim(), version_number: (v[f]?.version_number ?? "").trim() }]));
    const { error } = await supabase.from("app_settings").upsert({ key: "trial_form_headers", value: clean, updated_at: new Date().toISOString() });
    setBusy(false);
    if (error) return toast.error(errorText(error));
    toast.success("Trial form headers saved");
    store.refresh();
  }
  return (
    <Card className="mt-5 max-w-2xl p-5">
      <h3 className="text-sm font-semibold text-ink">Trial form headers</h3>
      <p className="mt-1 mb-4 text-xs text-slate-500">The document number and version number printed at the top of each trial form. Only Admins can change them.</p>
      <table className="w-full text-sm">
        <thead><tr className="text-left text-xs text-slate-500"><th className="pb-2 font-medium">Form</th><th className="pb-2 font-medium">Document number</th><th className="pb-2 font-medium">Version number</th></tr></thead>
        <tbody>
          {forms.map(([f, label]) => (
            <tr key={f}>
              <td className="py-1 pr-3 text-slate-700">{label}</td>
              <td className="py-1 pr-2"><Input aria-label={`${label} document number`} value={v[f]?.doc_number ?? ""} maxLength={40} onChange={(e) => set(f, "doc_number", e.target.value)} /></td>
              <td className="py-1"><Input aria-label={`${label} version number`} value={v[f]?.version_number ?? ""} maxLength={20} onChange={(e) => set(f, "version_number", e.target.value)} className="max-w-28" /></td>
            </tr>
          ))}
        </tbody>
      </table>
      <Button variant="primary" className="mt-4" loading={busy} onClick={save}>Save form headers</Button>
    </Card>
  );
}

/** One secret link that shows completed trials and their forms to anyone who has it (no login). */
function TrialShareLink() {
  const store = useStore();
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(false);
  const token = store.settings.public_trials?.token ?? "";
  const link = token ? `${window.location.origin}/shared/${token}` : "";
  const isAdmin = me?.role === "admin";
  async function setToken(next: string) {
    setBusy(true);
    const { error } = await supabase.from("app_settings").upsert({ key: "public_trials", value: { token: next }, updated_at: new Date().toISOString() });
    setBusy(false);
    if (error) return toast.error(errorText(error));
    store.refresh();
  }
  const fresh = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");
  return (
    <Card className="mt-5 max-w-2xl p-5">
      <h3 className="text-sm font-semibold text-ink">Share completed trials</h3>
      <p className="mt-1 mb-4 text-xs text-slate-500">One secret link that shows every Done trial with its form, signatures and attachments, read only and with no login. Anyone who has the link can open it, so share it with care. Only Admins can change it.</p>
      {link ? (
        <>
          <div className="flex flex-wrap gap-2">
            <Input readOnly value={link} aria-label="Share link" className="min-w-0 flex-1 font-mono text-xs" onFocus={(e) => e.target.select()} />
            <Button variant="secondary" icon={<Copy className="size-4" />} onClick={async () => { await navigator.clipboard.writeText(link).catch(() => {}); toast.success("Share link copied"); }}>Copy</Button>
          </div>
          {isAdmin && (
            <div className="mt-3 flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" icon={<RefreshCw className="size-4" />} loading={busy}
                onClick={async () => { if (await confirm({ title: "Make a new link?", text: "The current link stops working. Send the new one to the people who should see the trials.", confirm: "Make new link" })) setToken(fresh()); }}>Make a new link</Button>
              <Button variant="secondary" size="sm" loading={busy}
                onClick={async () => { if (await confirm({ title: "Turn off sharing?", text: "The link stops working for everyone.", confirm: "Turn off", danger: true })) setToken(""); }}>Turn off sharing</Button>
            </div>
          )}
        </>
      ) : isAdmin ? (
        <Button variant="primary" loading={busy} onClick={() => setToken(fresh())}>Create share link</Button>
      ) : (
        <p className="text-sm text-slate-600">Sharing is off. An Admin can turn it on.</p>
      )}
    </Card>
  );
}

/* ---------------------------- Roles ---------------------------- */
function RolesHelp() {
  // columns follow ROLES: Admin, Manager, Network Planner, Member, Intern, Viewer
  const rows: [string, boolean[]][] = [
    ["See all projects, tasks and trials", [true, true, true, true, true, true]],
    ["Complete and comment on tasks assigned to them", [true, true, true, true, true, false]],
    ["Comment on any task", [true, true, true, true, false, false]],
    ["Add tasks to any approved project, edit tasks in projects they're on", [true, true, true, true, false, false]],
    ["Add and edit R&D trials", [true, true, true, true, false, false]],
    ["Add projects (a Member's project waits for approval)", [true, true, true, true, false, false]],
    ["Approve projects, delete tasks and projects", [true, true, true, false, false, false]],
    ["Edit details and people of projects they lead", [true, true, true, false, false, false]],
    ["Edit any project", [true, true, false, false, false, false]],
    ["Manage categories", [true, true, false, false, false, false]],
    ["Add people, reset passwords, change settings", [true, false, false, false, false, false]],
  ];
  return (
    <Card className="overflow-x-auto">
      <table className="w-full min-w-[640px] text-sm">
        <thead>
          <tr className="border-b border-line bg-slate-50 text-xs text-slate-500">
            <th className="px-4 py-2 text-left font-medium">What they can do</th>
            {ROLES.map((r) => <th key={r} className="px-2 py-2 font-medium">{ROLE_LABEL[r]}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, allowed]) => (
            <tr key={label} className="border-b border-line-soft">
              <td className="px-4 py-2">{label}</td>
              {allowed.map((a, i) => <td key={i} className="px-2 py-2 text-center">{a ? <span className="inline-grid size-6 place-items-center rounded-full bg-emerald-100 text-emerald-700" title="Allowed"><Check className="size-3.5" strokeWidth={3} aria-label="Allowed" /></span> : <span className="inline-grid size-6 place-items-center rounded-full bg-slate-100 text-slate-400" title="Not allowed"><X className="size-3.5" strokeWidth={2.5} aria-label="Not allowed" /></span>}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="px-4 py-3 text-xs text-slate-500">
        "Projects they're on" means they lead it, were added on its People tab, or own or collaborate on one of its tasks. Interns can only change the status of their own tasks and comment on them; Viewers can only look. Change someone's role on the People tab.
      </p>
    </Card>
  );
}
