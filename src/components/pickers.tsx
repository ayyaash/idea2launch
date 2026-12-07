import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Check, ChevronDown, Plus, Search } from "lucide-react";
import { internsOnLogin } from "../lib/interns";
import { useStore } from "../lib/store";
import { Avatar, cx } from "./ui";
import type { Profile, Project } from "../lib/types";

/** Person picker you can type in, with avatars: people on the project first, then everyone else. */
export function PersonSelect({ value, onChange, projectId, disabled, placeholder = "Unassigned", id, className, label = "Person", inline }: {
  value: string | null; onChange: (id: string | null) => void; projectId?: string; disabled?: boolean;
  placeholder?: string; id?: string; className?: string; label?: string;
  /** Show as plain text (project header) instead of a bordered field; gets the picked person. */
  inline?: (p: Profile | undefined) => ReactNode;
}) {
  const { profiles, profileById, membersOf } = useStore();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState<CSSProperties>({});
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // fixed position so a modal's scroll area doesn't cut the list off; follows the field on scroll or when the phone keyboard opens
  function place() {
    const b = btn.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    const width = Math.max(inline ? 0 : r.width, Math.min(288, window.innerWidth - 16));
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setPos(window.innerHeight - r.bottom < 320 && r.top > 320
      ? { position: "fixed", left, width, bottom: window.innerHeight - r.top + 4 }
      : { position: "fixed", left, width, top: r.bottom + 4 });
  }
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", f);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => { document.removeEventListener("mousedown", f); window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [open]);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" }); }, [hi]);

  const current = value ? profileById.get(value) : undefined;
  const members = projectId ? membersOf(projectId) : new Set<string>();
  const s = q.trim().toLowerCase();
  const people = profiles.filter((p) => p.is_active && p.role !== "viewer" && (!s || (p.full_name + " " + p.username).toLowerCase().includes(s)))
    .sort((a, b) => Number(members.has(b.id)) - Number(members.has(a.id)) || a.full_name.localeCompare(b.full_name));
  const options: (Profile | null)[] = [...(s ? [] : [null]), ...people];
  const pick = (p: Profile | null) => { setOpen(false); setQ(""); if ((p?.id ?? null) !== value) onChange(p?.id ?? null); btn.current?.focus(); };
  const openList = () => {
    if (open) { setOpen(false); return; }
    place(); setQ("");
    setHi(Math.max(0, options.findIndex((p) => (p?.id ?? null) === value)));
    setOpen(true);
  };

  if (disabled && inline) return <>{inline(current)}</>;
  const firstMember = options.findIndex((p) => p && members.has(p.id));
  const firstOther = members.size ? options.findIndex((p) => p && !members.has(p.id)) : -1;
  return (
    <div className={inline ? "relative -mx-1 max-w-[calc(100%+0.5rem)]" : "relative min-w-0"} ref={box}>
      <button ref={btn} id={id} type="button" disabled={disabled} aria-label={`${label}: ${current?.full_name ?? placeholder}. Change`}
        aria-haspopup="listbox" aria-expanded={open} onClick={(e) => { e.stopPropagation(); openList(); }}
        onKeyDown={(e) => { if (!open && (e.key === "ArrowDown" || e.key === "Enter")) { e.preventDefault(); openList(); } }}
        className={inline
          ? "flex max-w-full min-w-0 items-center gap-1.5 rounded-lg px-1 py-0.5 text-left hover:bg-slate-100 hover:ring-1 hover:ring-slate-300 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none"
          : cx("flex w-full min-w-0 items-center gap-2 rounded-lg bg-white px-3 py-2 text-left text-sm ring-1 ring-slate-300 hover:ring-slate-400 focus:ring-2 focus:ring-brand-500 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500", className)}>
        {inline ? <>{inline(current)}<ChevronDown className="size-3.5 shrink-0 text-slate-400" /></> : <>
          {current ? <Avatar person={current} size={20} /> : null}
          <span className={cx("min-w-0 flex-1 truncate", current ? "text-ink" : "text-slate-400")}>{current?.full_name ?? placeholder}</span>
          {current?.role === "intern" && <InternTag />}
          <ChevronDown className="size-4 shrink-0 text-slate-500" />
        </>}
      </button>
      {open && (
        <div style={pos} onClick={(e) => e.preventDefault()} className="anim-pop z-[70] rounded-xl bg-white p-2 shadow-pop ring-1 ring-line">
          <div className="relative mb-1">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-slate-400" />
            <input autoFocus aria-label="Search people" value={q} placeholder="Search people"
              onChange={(e) => { setQ(e.target.value); setHi(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, options.length - 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
                else if (e.key === "Enter") { e.preventDefault(); if (options[hi] !== undefined) pick(options[hi]); }
                else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); }
                else if (e.key === "Tab") setOpen(false);
              }}
              className="h-9 w-full rounded-md bg-slate-100 pr-2 pl-8 text-sm text-ink placeholder:text-slate-400 focus:ring-2 focus:ring-brand-500 focus:outline-none" />
          </div>
          <div ref={list} className="max-h-64 overflow-y-auto" role="listbox" aria-label="People">
            {options.length === 0 && <p className="px-2 py-3 text-center text-sm text-slate-500">No one matches “{q.trim()}”.</p>}
            {options.map((p, i) => {
              const selected = (p?.id ?? null) === value;
              return (
                <div key={p?.id ?? "none"}>
                  {i === firstMember && firstOther > 0 && <p className="px-2 pt-1 pb-0.5 text-xs font-medium text-slate-400">On this project</p>}
                  {i === firstOther && firstMember >= 0 && <p className="px-2 pt-2 pb-0.5 text-xs font-medium text-slate-400">Everyone else</p>}
                  <button data-i={i} type="button" role="option" aria-selected={selected} onMouseEnter={() => setHi(i)} onClick={() => pick(p)}
                    className={cx("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm", i === hi && "bg-slate-100")}>
                    {p ? <Avatar person={p} size={22} /> : <span className="size-[22px] shrink-0" />}
                    <span className={cx("min-w-0 flex-1 truncate", p ? "text-ink" : "text-slate-500")}>{p ? p.full_name : placeholder}</span>
                    {p?.role === "intern" && <InternTag />}
                    {selected && <Check className="size-4 shrink-0 text-brand-600" />}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/** Multi-select of people in a small popover. */
export function PeoplePicker({ selected, onToggle, disabled, exclude = [], label = "Add", selectedInterns = [], onToggleIntern }: {
  selected: string[]; onToggle: (id: string, on: boolean) => void; disabled?: boolean; exclude?: string[]; label?: string;
  /** Interns already picked on shared Intern logins. */
  selectedInterns?: { user_id: string; intern_name: string }[];
  /** When given, picking an Intern login asks which intern it is, and this is called instead of onToggle. */
  onToggleIntern?: (loginId: string, internName: string, on: boolean) => void;
}) {
  const { profiles, interns } = useStore();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  // second step when an Intern login is picked: which intern?
  const [askFor, setAskFor] = useState<Profile | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", f);
    return () => document.removeEventListener("mousedown", f);
  }, [open]);
  const asksIntern = (p: Profile) => !!onToggleIntern && p.role === "intern";
  // an Intern login stays on the list even when it owns the task: another of its interns may help
  const list = profiles.filter((p) => p.is_active && p.role !== "viewer" && (asksIntern(p) || !exclude.includes(p.id))
    && (p.full_name + p.username).toLowerCase().includes(q.toLowerCase()));
  const picked = (loginId: string) => selectedInterns.filter((c) => c.user_id === loginId && c.intern_name).map((c) => c.intern_name);
  const internChoices = askFor
    ? [...new Set([...internsOnLogin(interns, askFor.id).map((i) => i.name), ...picked(askFor.id)])]
      .filter((n) => n.toLowerCase().includes(q.trim().toLowerCase())).sort((a, b) => a.localeCompare(b))
    : [];
  return (
    <div className="relative inline-block" ref={box}>
      <button type="button" disabled={disabled} onClick={() => { setOpen((o) => !o); setAskFor(null); setQ(""); }}
        className="inline-flex h-7 items-center gap-1 rounded-full border border-dashed border-slate-300 px-2.5 text-xs font-medium text-slate-600 hover:border-brand-400 hover:text-brand-600 disabled:hidden">
        <Plus className="size-3.5" /> {label}
      </button>
      {open && (
        <div className="anim-pop absolute left-0 z-50 mt-1 w-64 rounded-xl bg-white p-2 shadow-pop ring-1 ring-line">
          {askFor ? (
            <div className="space-y-2 p-1">
              <div className="flex items-center gap-2">
                <Avatar person={askFor} size={22} />
                <span className="flex-1 truncate text-sm font-medium text-ink">{askFor.full_name}</span>
                <InternTag />
              </div>
              <p className="text-[13px] font-medium text-slate-600">Which intern?</p>
              {interns.some((i) => i.active) && (
                <input autoFocus aria-label="Find an intern" value={q} placeholder="Find an intern" onChange={(e) => setQ(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setAskFor(null); setQ(""); } }}
                  className="h-8 w-full rounded-md bg-slate-100 px-2 text-sm text-ink focus:outline-none" />
              )}
              <div className="max-h-48 overflow-y-auto">
                {internChoices.map((n) => {
                  const on = picked(askFor.id).includes(n);
                  return (
                    <button key={n} type="button" onClick={() => onToggleIntern!(askFor.id, n, !on)}
                      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-100">
                      <span className="flex-1 truncate text-ink">{n}</span>
                      {on && <Check className="size-4 text-brand-600" />}
                    </button>
                  );
                })}
                {!interns.some((i) => i.active) && <p className="px-1 py-2 text-xs text-slate-500">No interns yet. Add them under My account → My interns.</p>}
                {interns.some((i) => i.active) && !internChoices.length && <p className="px-1 py-2 text-xs text-slate-500">No intern matches.</p>}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => { setAskFor(null); setQ(""); }} className="rounded-md px-2.5 py-1 text-sm text-slate-600 hover:bg-slate-100">Back</button>
                <button type="button" onClick={() => setOpen(false)} className="rounded-md bg-brand-600 px-2.5 py-1 text-sm font-medium text-white hover:bg-brand-700">Done</button>
              </div>
            </div>
          ) : (<>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a person"
            className="mb-1 h-8 w-full rounded-md bg-slate-100 px-2 text-sm focus:outline-none" />
          <div className="max-h-60 overflow-y-auto">
            {list.map((p) => {
              const ask = asksIntern(p);
              const names = ask ? picked(p.id) : [];
              const on = ask ? names.length > 0 : selected.includes(p.id);
              return (
                <button key={p.id} type="button" onClick={() => { if (ask) { setAskFor(p); setQ(""); } else onToggle(p.id, !on); }}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-50">
                  <Avatar person={p} size={22} />
                  <span className="min-w-0 flex-1 truncate">{p.full_name}{names.length > 0 && <span className="text-xs text-slate-500"> · {names.join(", ")}</span>}</span>
                  {ask ? <ChevronDown className="size-4 -rotate-90 text-slate-400" /> : on && <Check className="size-4 text-brand-600" />}
                </button>
              );
            })}
            {list.length === 0 && <p className="px-2 py-2 text-xs text-slate-500">Nobody found</p>}
          </div>
          </>)}
        </div>
      )}
    </div>
  );
}

export function PersonChip({ person, internName, onRemove }: { person?: Profile; internName?: string; onRemove?: () => void }) {
  if (!person) return null;
  const label = internName || person.full_name;
  return (
    <span title={internName ? `${internName} (${person.full_name})` : undefined}
      className="inline-flex h-7 items-center gap-1.5 rounded-full bg-slate-100 pr-2 pl-0.5 text-xs font-medium text-slate-700">
      <Avatar person={person} size={24} /> {label}
      {person.role === "intern" && <InternTag />}
      {onRemove && (
        <button type="button" aria-label={`Remove ${label}`} onClick={onRemove} className={cx("ml-0.5 text-slate-400 hover:text-red-600")}>×</button>
      )}
    </span>
  );
}

/** Owner shown as a button; clicking opens a searchable list to (re)assign right there. */
export function OwnerQuickPick({ value, internName = "", projectId, onChange, disabled, compact, field }: {
  value: string | null; projectId: string | null; disabled?: boolean; compact?: boolean;
  /** Which intern a task on a shared intern account is for. */
  internName?: string;
  /** internName is "" unless the picked account is an intern account. */
  onChange: (id: string | null, internName: string) => void;
  /** Show as a bordered field with a chevron (task panel). */
  field?: boolean;
}) {
  const { profiles, profileById, membersOf, interns } = useStore();
  const [open, setOpen] = useState(false);
  // second step when an intern account is picked: which intern is it for?
  const [askFor, setAskFor] = useState<Profile | null>(null);
  const [name, setName] = useState("");
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({});
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const close = (e: Event) => { if (!(e.target instanceof Node && box.current?.contains(e.target))) setOpen(false); };
    document.addEventListener("mousedown", f);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => { document.removeEventListener("mousedown", f); window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [open]);
  function toggle(btn: HTMLElement) {
    if (open) { setOpen(false); return; }
    // fixed position so the list isn't cut off by scrolling cards; opens upward near the bottom of the screen
    const r = btn.getBoundingClientRect();
    const left = Math.max(8, Math.min(compact ? r.right - 256 : r.left, window.innerWidth - 264));
    setPos(window.innerHeight - r.bottom < 340 && r.top > 340
      ? { position: "fixed", left, bottom: window.innerHeight - r.top + 4 }
      : { position: "fixed", left, top: r.bottom + 4 });
    setHi(0); setAskFor(null); setOpen(true);
  }
  const owner = value ? profileById.get(value) : undefined;
  const members = membersOf(projectId);
  const s = q.toLowerCase();
  const people = profiles.filter((p) => p.is_active && p.role !== "viewer" && (p.full_name + " " + p.username).toLowerCase().includes(s))
    .sort((a, b) => Number(members.has(b.id)) - Number(members.has(a.id)) || a.full_name.localeCompare(b.full_name));
  const options: (Profile | null)[] = [...(value && !q ? [null] : []), ...people];
  const pick = (id: string | null) => {
    const p = id ? profileById.get(id) : undefined;
    if (p?.role === "intern") { setAskFor(p); setName(""); return; }
    setOpen(false); setQ(""); if (id !== value || internName) onChange(id, "");
  };
  const assignIntern = (picked?: string) => {
    const n = picked ?? (internChoices.length === 1 ? internChoices[0] : "");
    if (!askFor || !n) return;
    setOpen(false); setQ(""); setAskFor(null);
    if (askFor.id !== value || n !== internName) onChange(askFor.id, n);
  };
  // current interns (plus the name already on this task, if that intern has since finished)
  const internChoices = [...new Set([...(askFor ? internsOnLogin(interns, askFor.id) : []).map((i) => i.name), ...(internName ? [internName] : [])])]
    .filter((n) => n.toLowerCase().includes(name.trim().toLowerCase())).sort((a, b) => a.localeCompare(b));
  const ownerLabel = owner ? (owner.role === "intern" && internName ? internName : owner.full_name) : "Unassigned";

  const face = (
    <>
      <Avatar person={owner} size={22} />
      {!compact && <span className={cx("truncate text-sm", owner ? "text-slate-600" : "text-slate-400")} title={owner?.role === "intern" && internName ? `${internName} (${owner.full_name})` : undefined}>{ownerLabel}</span>}
      {!compact && owner?.role === "intern" && <InternTag />}
    </>
  );
  if (disabled) return <div className="flex min-w-0 items-center gap-2">{face}</div>;
  let firstOther = -1;
  return (
    <div className="relative min-w-0" ref={box}>
      <button type="button" aria-label={owner ? `Owner: ${ownerLabel}. Change owner` : "Assign an owner"} aria-expanded={open}
        onClick={(e) => { e.stopPropagation(); toggle(e.currentTarget); }}
        className={cx("flex max-w-full min-w-0 items-center gap-2 rounded-lg",
          field ? "w-full bg-white px-2.5 py-[5px] ring-1 ring-slate-300 hover:ring-slate-400" : "-mx-1 px-1 py-0.5 hover:bg-slate-100 hover:ring-1 hover:ring-slate-300")}>
        {face}
        {field && <ChevronDown className="ml-auto size-4 shrink-0 text-slate-500" />}
      </button>
      {open && (
        <div style={pos} className="anim-pop z-[60] w-64 rounded-xl bg-white p-2 shadow-pop ring-1 ring-line">
          {askFor ? (
            <form onSubmit={(e) => { e.preventDefault(); assignIntern(); }} className="space-y-2 p-1">
              <div className="flex items-center gap-2">
                <Avatar person={askFor} size={22} />
                <span className="flex-1 truncate text-sm font-medium text-ink">{askFor.full_name}</span>
                <InternTag />
              </div>
              <p className="text-[13px] font-medium text-slate-600">Which intern is this for?</p>
              {interns.some((i) => i.active) && (
                <input autoFocus aria-label="Find an intern" value={name} placeholder="Find an intern"
                  onChange={(e) => setName(e.target.value)}
                  onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); setAskFor(null); } }}
                  className="h-8 w-full rounded-md bg-slate-100 px-2 text-sm text-ink focus:outline-none" />
              )}
              <div className="max-h-48 overflow-y-auto">
                {internChoices.map((n) => (
                  <button key={n} type="button" onClick={() => assignIntern(n)}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-slate-100">
                    <span className="flex-1 truncate text-ink">{n}</span>
                    {n === internName && askFor.id === value && <Check className="size-4 text-brand-600" />}
                  </button>
                ))}
                {!interns.some((i) => i.active) && <p className="px-1 py-2 text-xs text-slate-500">No interns yet. Add them under My account → My interns.</p>}
                {interns.some((i) => i.active) && !internChoices.length && <p className="px-1 py-2 text-xs text-slate-500">No intern matches.</p>}
              </div>
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setAskFor(null)} className="rounded-md px-2.5 py-1 text-sm text-slate-600 hover:bg-slate-100">Back</button>
              </div>
            </form>
          ) : (<>
          <input autoFocus aria-label="Find a person" value={q} placeholder="Find a person"
            onChange={(e) => { setQ(e.target.value); setHi(0); }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, options.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
              else if (e.key === "Enter" && options[hi] !== undefined) { e.preventDefault(); pick(options[hi]?.id ?? null); }
              else if (e.key === "Escape") setOpen(false);
            }}
            className="mb-1 h-8 w-full rounded-md bg-slate-100 px-2 text-sm text-ink focus:outline-none" />
          <div className="max-h-64 overflow-y-auto" role="listbox">
            {options.length === 0 && <p className="px-2 py-3 text-center text-sm text-slate-500">No one matches.</p>}
            {options.map((p, i) => {
              const header = p && !members.has(p.id) && firstOther < 0 && members.size > 0 ? (firstOther = i, true) : false;
              return (
                <div key={p?.id ?? "none"}>
                  {i === (value && !q ? 1 : 0) && p && members.has(p.id) && <p className="px-2 pt-1 pb-0.5 text-xs font-medium text-slate-400">On this project</p>}
                  {header && <p className="px-2 pt-2 pb-0.5 text-xs font-medium text-slate-400">Everyone else</p>}
                  <button type="button" role="option" aria-selected={p?.id === value} onMouseEnter={() => setHi(i)} onClick={() => pick(p?.id ?? null)}
                    className={cx("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm", i === hi && "bg-slate-100")}>
                    {p ? <Avatar person={p} size={22} /> : <span className="size-[22px]" />}
                    <span className={cx("flex-1 truncate", p ? "text-ink" : "text-slate-500")}>{p ? p.full_name : "Remove owner"}</span>
                    {p?.role === "intern" && <InternTag />}
                    {p?.id === value && <Check className="size-4 text-brand-600" />}
                  </button>
                </div>
              );
            })}
          </div>
          </>)}
        </div>
      )}
    </div>
  );
}

function InternTag() {
  return <span className="shrink-0 rounded-full bg-sky-500/10 px-1.5 text-[11px] font-semibold text-sky-600 ring-1 ring-sky-500/30">Intern</span>;
}

/** A clickable cell that opens a small panel next to it (fixed position, so it isn't cut off by cards). */
export function QuickPopover({ label, trigger, disabled, children, width = 224 }: {
  label: string; trigger: ReactNode; disabled?: boolean; width?: number;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({});
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    const close = (e: Event) => { if (!(e.target instanceof Node && box.current?.contains(e.target))) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", f);
    document.addEventListener("keydown", key);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", f); document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close);
    };
  }, [open]);
  if (disabled) return <>{trigger}</>;
  function toggle(btn: HTMLElement) {
    if (open) { setOpen(false); return; }
    const r = btn.getBoundingClientRect();
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setPos(window.innerHeight - r.bottom < 260 && r.top > 260
      ? { position: "fixed", left, bottom: window.innerHeight - r.top + 4, width }
      : { position: "fixed", left, top: r.bottom + 4, width });
    setOpen(true);
  }
  return (
    <div className="relative min-w-0" ref={box}>
      <button type="button" aria-label={label} aria-expanded={open} onClick={(e) => { e.stopPropagation(); toggle(e.currentTarget); }}
        className="-mx-1 flex max-w-full min-w-0 items-center rounded-lg px-1 py-0.5 hover:bg-slate-100 hover:ring-1 hover:ring-slate-300">
        {trigger}
      </button>
      {open && <div style={pos} className="anim-pop z-[60] rounded-xl bg-white p-1.5 shadow-pop ring-1 ring-line">{children(() => setOpen(false))}</div>}
    </div>
  );
}

/** One choice inside a QuickPopover list. */
export function QuickOption({ selected, onClick, children }: { selected?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" role="option" aria-selected={selected} onClick={onClick}
      className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-ink hover:bg-slate-100">
      <span className="flex-1">{children}</span>
      {selected && <Check className="size-4 text-brand-600" />}
    </button>
  );
}

/** Letters and digits only, so "rd2601" finds RD-26-01-03. */
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** Project picker you can type in: finds projects by name or code (RD-YY-CC-NN). */
export function ProjectSearchSelect({ value, onChange, disabled, placeholder = "No project", label = "Project", templates: pickTemplates = false, noneOption = true }: {
  value: string; onChange: (id: string) => void; disabled?: boolean; placeholder?: string; label?: string;
  /** Pick a project template instead of a project (shows each template's category, not a code). */
  templates?: boolean;
  /** Offer the placeholder as an option (choosing it clears the field). */
  noneOption?: boolean;
}) {
  const store = useStore();
  const { projectById, categoryById } = store;
  const projects = pickTemplates ? store.templates : store.projects.filter((p) => !p.is_template);
  const catName = (p: Project) => (p.category_id ? categoryById.get(p.category_id)?.name ?? "" : "");
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [hi, setHi] = useState(0);
  const [pos, setPos] = useState<CSSProperties>({});
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);

  // fixed position so the modal's scroll area doesn't cut the list off; follows the field when the page scrolls or the phone keyboard opens
  function place() {
    const b = btn.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    const width = Math.max(r.width, Math.min(320, window.innerWidth - 16));
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    setPos(window.innerHeight - r.bottom < 320 && r.top > 320
      ? { position: "fixed", left, width, bottom: window.innerHeight - r.top + 4 }
      : { position: "fixed", left, width, top: r.bottom + 4 });
  }
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", f);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => { document.removeEventListener("mousedown", f); window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [open]);
  useEffect(() => { list.current?.querySelector<HTMLElement>(`[data-i="${hi}"]`)?.scrollIntoView({ block: "nearest" }); }, [hi]);

  const current = value ? projectById.get(value) : undefined;
  const s = q.trim().toLowerCase();
  const sq = squash(q);
  const found = [...projects]
    .filter((p) => !s || p.name.toLowerCase().includes(s) || (pickTemplates
      ? catName(p).toLowerCase().includes(s)
      : p.code.toLowerCase().includes(s) || (sq !== "" && squash(p.code).includes(sq))))
    .sort((a, b) => (pickTemplates ? a.name.localeCompare(b.name) : a.code.localeCompare(b.code)));
  const options: (string | null)[] = [...(s || !noneOption ? [] : [null]), ...found.map((p) => p.id)];
  const tag = (p: Project) => pickTemplates
    ? <span className="flex max-w-[45%] shrink-0 items-center gap-1.5 text-xs font-medium text-slate-500" title={catName(p)}>
        <span className="size-2 shrink-0 rounded-[3px]" style={{ background: p.category_id ? categoryById.get(p.category_id)?.color : undefined }} />
        <span className="truncate">{catName(p) || "No category"}</span></span>
    : <span className="w-[6.5rem] shrink-0 text-xs font-medium text-slate-500 tabular-nums">{p.code}</span>;
  const pick = (id: string | null) => { setOpen(false); setQ(""); if ((id ?? "") !== value) onChange(id ?? ""); btn.current?.focus(); };
  const openList = () => {
    if (open) { setOpen(false); return; }
    place(); setQ("");
    setHi(Math.max(0, options.indexOf(value || null)));
    setOpen(true);
  };

  return (
    <div className="relative min-w-0" ref={box}>
      <button ref={btn} type="button" disabled={disabled} aria-label={current ? `${label}: ${current.code} ${current.name}. Change` : `${label}: ${placeholder}. Change`}
        aria-haspopup="listbox" aria-expanded={open} onClick={openList}
        onKeyDown={(e) => { if (!open && (e.key === "ArrowDown" || e.key === "Enter")) { e.preventDefault(); openList(); } }}
        className="flex w-full min-w-0 items-center gap-2 rounded-lg bg-white px-3 py-2 text-left text-sm ring-1 ring-slate-300 hover:ring-slate-400 focus:ring-2 focus:ring-brand-500 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500">
        {current
          ? <>{!pickTemplates && <span className="shrink-0 font-medium text-slate-500 tabular-nums">{current.code}</span>}<span className="min-w-0 flex-1 truncate text-ink">{current.name}</span></>
          : <span className="flex-1 truncate text-slate-400">{placeholder}</span>}
        <ChevronDown className="size-4 shrink-0 text-slate-500" />
      </button>
      {open && (
        <div style={pos} onClick={(e) => e.preventDefault()} className="anim-pop z-[70] rounded-xl bg-white p-2 shadow-pop ring-1 ring-line">
          <div className="relative mb-1">
            <Search className="pointer-events-none absolute top-1/2 left-2 size-4 -translate-y-1/2 text-slate-400" />
            <input autoFocus aria-label={pickTemplates ? "Search templates by name or category" : "Search projects by name or code"} value={q} placeholder={pickTemplates ? "Search name or category" : "Search name or code"}
              onChange={(e) => { setQ(e.target.value); setHi(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown") { e.preventDefault(); setHi((h) => Math.min(h + 1, options.length - 1)); }
                else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
                else if (e.key === "Enter") { e.preventDefault(); if (options[hi] !== undefined) pick(options[hi]); }
                else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); setOpen(false); btn.current?.focus(); }
                else if (e.key === "Tab") setOpen(false);
              }}
              className="h-9 w-full rounded-md bg-slate-100 pr-2 pl-8 text-sm text-ink placeholder:text-slate-400 focus:ring-2 focus:ring-brand-500 focus:outline-none" />
          </div>
          <div ref={list} className="max-h-64 overflow-y-auto" role="listbox" aria-label={pickTemplates ? "Templates" : "Projects"}>
            {options.length === 0 && <p className="px-2 py-3 text-center text-sm text-slate-500">{s ? `No ${pickTemplates ? "template" : "project"} matches “${q.trim()}”.` : `No ${pickTemplates ? "templates" : "projects"} yet.`}</p>}
            {options.map((id, i) => {
              const p = id ? projectById.get(id) : undefined;
              const selected = (id ?? "") === value;
              return (
                <button key={id ?? "none"} data-i={i} type="button" role="option" aria-selected={selected}
                  onMouseEnter={() => setHi(i)} onClick={() => pick(id)}
                  className={cx("flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm", i === hi && "bg-slate-100")}>
                  {p
                    ? pickTemplates
                      ? <><span className="min-w-0 flex-1 truncate text-ink" title={p.name}>{p.name}</span>{tag(p)}</>
                      : <>{tag(p)}<span className="min-w-0 flex-1 truncate text-ink" title={p.name}>{p.name}</span></>
                    : <span className="flex-1 text-slate-500">{placeholder}</span>}
                  {selected && <Check className="size-4 shrink-0 text-brand-600" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
