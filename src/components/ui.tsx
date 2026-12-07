import {
  createContext, forwardRef, useCallback, useContext, useEffect, useRef, useState,
  type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes,
} from "react";
import { X, Loader2, SlidersHorizontal, MoreHorizontal, Check, ChevronDown } from "lucide-react";
import { avatarColor, initials } from "../lib/format";
import type { Profile } from "../lib/types";

export function cx(...xs: (string | false | null | undefined)[]) {
  return xs.filter(Boolean).join(" ");
}

type Variant = "primary" | "secondary" | "ghost" | "danger";
const VARIANT: Record<Variant, string> = {
  primary: "bg-cta text-on-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_1px_2px_rgba(201,79,0,0.25)] hover:bg-cta-hover",
  secondary: "bg-white text-slate-700 ring-1 ring-slate-300 shadow-card hover:bg-slate-50 hover:ring-slate-400 hover:text-ink",
  ghost: "text-slate-600 hover:bg-slate-100 hover:text-ink",
  danger: "bg-red-600 text-on-accent hover:bg-red-700",
};

export const Button = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant; size?: "sm" | "md"; loading?: boolean; icon?: ReactNode;
}>(function Button({ variant = "secondary", size = "md", loading, icon, className, children, disabled, ...rest }, ref) {
  return (
    <button ref={ref} disabled={disabled || loading}
      className={cx(
        "inline-flex items-center justify-center gap-1.5 rounded-lg font-medium whitespace-nowrap select-none enabled:active:scale-[0.97] disabled:cursor-not-allowed disabled:opacity-50 [&>svg]:shrink-0",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500",
        size === "sm" ? "h-8 px-2.5 text-[13px] max-sm:h-9" : "h-9 px-3.5 text-sm max-sm:h-10",
        VARIANT[variant], className)}
      {...rest}>
      {loading ? <Loader2 className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  );
});

export function IconButton({ label, className, children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button aria-label={label} title={label}
      className={cx("inline-flex size-8 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800 enabled:active:scale-[0.94] disabled:opacity-40 max-sm:size-10", className)}
      {...rest}>
      {children}
    </button>
  );
}

const fieldBase = "rounded-lg border-0 bg-white px-3 py-2 text-sm text-ink ring-1 ring-slate-300 hover:ring-slate-400 placeholder:text-slate-400 focus:ring-2 focus:ring-brand-500 focus:outline-none disabled:bg-slate-50 disabled:text-slate-500";

/** "field-quiet" in className: lighter field for property lists such as the task panel; still clearly a field. */
const quietBase = "rounded-lg border-0 bg-white px-2.5 py-1.5 text-sm text-ink ring-1 ring-slate-300 hover:ring-slate-400 placeholder:text-slate-400 focus:ring-2 focus:ring-brand-500 focus:outline-none disabled:bg-transparent disabled:text-slate-600 disabled:ring-transparent";
const baseOf = (c?: string) => (c?.includes("field-quiet") ? quietBase : fieldBase);

/** Full width unless the caller sets its own width. */
const widthOf = (c?: string) => (c && /(^|\s)w-/.test(c) ? "" : "w-full");

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cx(baseOf(className), widthOf(className), className)} {...rest} />;
});

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cx(fieldBase, "min-h-20", widthOf(className), className)} {...rest} />;
});

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cx(baseOf(className), "pr-8", widthOf(className), className)} {...rest}>{children}</select>;
}

export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx("block", className)}>
      <span className="mb-1.5 block text-[13px] font-medium text-slate-700">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

/** Priority as three small rising bars (filled 3 high, 2 medium, 1 low), in the current text colour. */
export function PriorityBars({ p, className }: { p: "high" | "medium" | "low"; className?: string }) {
  const n = p === "high" ? 3 : p === "medium" ? 2 : 1;
  return (
    <svg viewBox="0 0 12 12" className={cx("inline-block size-3 shrink-0", className)} aria-hidden>
      {[0, 1, 2].map((i) => <rect key={i} x={1 + i * 4} y={8 - i * 3} width="2.5" height={3 + i * 3} rx="0.8" fill="currentColor" opacity={i < n ? 1 : 0.25} />)}
    </svg>
  );
}

export function Pill({ className, children }: { className?: string; children: ReactNode }) {
  return <span className={cx("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset", className)}>{children}</span>;
}

export function Avatar({ person, size = 28, ring }: { person?: Profile | null; size?: number; ring?: boolean }) {
  const name = person?.full_name || person?.username || "Unassigned";
  return (
    <span title={name}
      className={cx("inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-on-accent select-none", ring && "ring-2 ring-white",
        !person && "bg-slate-200 text-slate-400")}
      style={{ width: size, height: size, fontSize: size < 24 ? size * 0.4 : Math.max(10, size * 0.38), letterSpacing: size < 24 ? "-0.02em" : undefined, background: person ? avatarColor(person.id) : undefined }}>
      {person ? initials(name) : "–"}
    </span>
  );
}

export function Modal({ open, onClose, title, children, footer, wide, top }: {
  open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; wide?: boolean | "xl";
  /** Show above a full-screen trial form ("max": above everything, for confirmations). */
  top?: boolean | "max";
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className={cx("anim-fade fixed inset-0 flex items-end justify-center bg-scrim/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4", top === "max" ? "z-[90]" : top ? "z-[80]" : "z-[60]")} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title}
        className={cx("anim-dialog flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-pop ring-1 ring-line sm:rounded-2xl", wide === "xl" ? "sm:max-w-4xl" : wide ? "sm:max-w-2xl" : "sm:max-w-lg")}>
        <span className="mx-auto mt-2 h-1 w-9 shrink-0 rounded-full bg-slate-300 sm:hidden" aria-hidden />
        <div className="flex items-center justify-between gap-3 border-b border-line-soft px-5 py-3 max-sm:pt-2">
          <h2 className="min-w-0 truncate text-base font-semibold text-ink">{title}</h2>
          <IconButton label="Close" onClick={onClose} className="-mr-1.5"><X className="size-4" /></IconButton>
        </div>
        <div className="overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
        {footer && <div className="flex justify-end gap-2 border-t border-line-soft bg-slate-50/60 px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:rounded-b-2xl">{footer}</div>}
      </div>
    </div>
  );
}

export function EmptyState({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl bg-white px-6 py-12 text-center ring-1 ring-line">
      {icon && <div className="mb-3 grid size-12 place-items-center rounded-full bg-slate-100 text-slate-400 [&>svg]:size-6">{icon}</div>}
      <p className="font-semibold text-ink">{title}</p>
      {text && <p className="mt-1 max-w-sm text-sm text-slate-500">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-slate-500">
      <Loader2 className="size-5 animate-spin text-brand-500" /> {label}…
    </div>
  );
}

/** Page title row. The icon prop is kept for callers but not drawn: the sidebar already says where you are. */
export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 sm:mb-6">
      <div className="min-w-0 flex-1 basis-64">
        <h1 className="truncate text-[22px] leading-7 font-semibold tracking-tight text-ink sm:text-2xl sm:leading-8">{title}</h1>
        {subtitle && <div className="mt-1 max-w-2xl text-sm text-slate-500 max-sm:line-clamp-2">{subtitle}</div>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

/** One number with its label. Colour only when it needs attention (tone "danger"). Clickable when onClick is set. */
export function Stat({ icon, label, value, note, tone, onClick, active, disabled }: {
  icon?: ReactNode; label: string; value: ReactNode; note?: ReactNode; tone?: "danger"; onClick?: () => void; active?: boolean; disabled?: boolean;
}) {
  const C = onClick ? "button" : "div";
  return (
    <C onClick={onClick} disabled={onClick ? disabled : undefined} aria-pressed={onClick ? !!active : undefined}
      className={cx("group flex min-w-0 flex-col rounded-xl bg-white p-3.5 text-left shadow-card ring-1 sm:p-4",
        tone === "danger" ? "ring-red-200" : "ring-line",
        onClick && "enabled:hover:shadow-lift enabled:hover:ring-slate-300 enabled:active:scale-[0.985]",
        active && "bg-brand-50/50 ring-2 ring-brand-500 enabled:hover:ring-brand-500")}>
      <span className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium text-slate-600">
        {icon && <span className={cx("shrink-0 [&>svg]:size-4", tone === "danger" ? "text-red-500" : active ? "text-brand-600" : "text-slate-400")} aria-hidden>{icon}</span>}
        <span className="truncate">{label}</span>
      </span>
      <span className={cx("mt-2 truncate text-2xl leading-8 font-semibold tracking-tight tabular-nums sm:text-[28px]", tone === "danger" ? "text-red-600" : "text-ink")}>{value}</span>
      {note && <span className="mt-0.5 truncate text-xs text-slate-500">{note}</span>}
    </C>
  );
}

/** Filters that fold behind one button on phones (with a count of the ones in use) and sit in a row on wider screens. */
export function FilterBar({ active = 0, children, className, trailing, inline }: {
  active?: number; children: ReactNode; className?: string; trailing?: ReactNode;
  /** Children are items of the parent's flex row on wider screens (the bar adds no box of its own there). */
  inline?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cx(inline && "max-sm:w-full sm:contents", className)}>
      <div className="flex items-center gap-2 sm:hidden">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
          className={cx("inline-flex h-10 items-center gap-2 rounded-lg bg-white px-3.5 text-sm font-medium ring-1 shadow-card active:scale-[0.97]",
            active ? "text-brand-700 ring-brand-300" : "text-slate-700 ring-slate-300")}>
          <SlidersHorizontal className="size-4" />Filters
          {active > 0 && <span className="grid min-w-5 place-items-center rounded-full bg-cta px-1.5 text-[11px] leading-5 font-semibold text-on-accent tabular-nums">{active}</span>}
        </button>
        {trailing}
      </div>
      <div className={cx("max-sm:mt-2", inline && "max-sm:flex max-sm:flex-col max-sm:gap-2 max-sm:[&>*]:w-full sm:contents", !open && "max-sm:hidden", open && "max-sm:anim-pop")}>{children}</div>
    </div>
  );
}

export interface MenuItem { label: string; icon?: ReactNode; onClick: () => void; danger?: boolean; hidden?: boolean; disabled?: boolean }
/** A "More" button that opens a short list of secondary actions. */
export function MoreMenu({ items, label = "More actions", className, button }: { items: MenuItem[]; label?: string; className?: string; button?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", f); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", f); document.removeEventListener("keydown", k); };
  }, [open]);
  const shown = items.filter((i) => !i.hidden);
  if (!shown.length) return null;
  return (
    <div className={cx("relative", className)} ref={ref}>
      {button ? <span onClick={() => setOpen((o) => !o)}>{button}</span> : (
        <Button aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} className="px-2.5" icon={<MoreHorizontal className="size-4" />} />
      )}
      {open && <div className="anim-fade fixed inset-0 z-40 bg-scrim/30 sm:hidden" onClick={() => setOpen(false)} aria-hidden />}
      {open && (
        <div role="menu" className="anim-pop absolute right-0 z-50 mt-1.5 w-52 overflow-hidden rounded-xl bg-white p-1 shadow-pop ring-1 ring-line max-sm:fixed max-sm:inset-x-3 max-sm:top-auto max-sm:bottom-[calc(4.75rem+env(safe-area-inset-bottom))] max-sm:mt-0 max-sm:w-auto max-sm:rounded-2xl max-sm:p-1.5">
          {shown.map((i) => (
            <button key={i.label} role="menuitem" disabled={i.disabled} onClick={() => { setOpen(false); i.onClick(); }}
              className={cx("flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-left text-sm disabled:opacity-50 max-sm:h-11 [&>svg]:size-4",
                i.danger ? "text-red-600 hover:bg-red-50" : "text-slate-700 hover:bg-slate-100 hover:text-ink")}>
              {i.icon}{i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-xl bg-white shadow-card ring-1 ring-line", className)}>{children}</div>;
}

export function Tabs<T extends string>({ value, onChange, tabs }: { value: T; onChange: (v: T) => void; tabs: { id: T; label: string; icon?: ReactNode }[] }) {
  return (
    <div className="no-scrollbar flex max-w-full min-w-0 gap-1 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--color-line)]" role="tablist">
      {tabs.map((t) => (
        <button key={t.id} role="tab" aria-selected={value === t.id} onClick={() => onChange(t.id)}
          className={cx("flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 py-2.5 text-sm font-medium sm:px-3 [&_svg]:size-4",
            value === t.id ? "border-brand-500 text-ink [&_svg]:text-brand-600" : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800")}>
          {t.icon && <span className="max-sm:hidden">{t.icon}</span>}{t.label}
        </button>
      ))}
    </div>
  );
}

export function ColorPicker({ value, onChange, colors }: { value: string; onChange: (c: string) => void; colors: string[] }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {colors.map((c) => (
        <button key={c} type="button" aria-label={`Colour ${c}`} onClick={() => onChange(c)}
          className={cx("size-7 rounded-full ring-offset-2", value === c && "ring-2 ring-slate-800")} style={{ background: c }} />
      ))}
    </div>
  );
}

/* ---- confirm dialog ---- */
interface ConfirmOpts { title: string; text?: string; confirm?: string; cancel?: string; danger?: boolean }
const ConfirmCtx = createContext<(o: ConfirmOpts) => Promise<boolean>>(async () => false);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOpts | null>(null);
  const resolver = useRef<(v: boolean) => void>(() => {});
  const ask = useCallback((o: ConfirmOpts) => new Promise<boolean>((res) => { resolver.current = res; setOpts(o); }), []);
  const close = (v: boolean) => { resolver.current(v); setOpts(null); };
  return (
    <ConfirmCtx.Provider value={ask}>
      {children}
      <Modal open={!!opts} top="max" onClose={() => close(false)} title={opts?.title ?? ""}
        footer={<>
          <Button onClick={() => close(false)}>{opts?.cancel ?? "Cancel"}</Button>
          <Button variant={opts?.danger ? "danger" : "primary"} onClick={() => close(true)} autoFocus>{opts?.confirm ?? "OK"}</Button>
        </>}>
        <p className="text-sm text-slate-600">{opts?.text}</p>
      </Modal>
    </ConfirmCtx.Provider>
  );
}
export const useConfirm = () => useContext(ConfirmCtx);

/** Asks before a Saturday or Sunday is used as a date. Resolves true to go ahead. */
export function useWeekendCheck() {
  const confirm = useConfirm();
  return useCallback(async (iso: string | null | undefined, what = "This date") => {
    if (!iso || !/^\d{4}-\d{2}-\d{2}$/.test(iso)) return true;
    const [y, m, d] = iso.split("-").map(Number);
    const day = new Date(y, m - 1, d).getDay();
    if (day !== 0 && day !== 6) return true;
    const name = day === 6 ? "Saturday" : "Sunday";
    const nice = new Date(y, m - 1, d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
    return confirm({ title: `${what} is a ${name}`, text: `${nice} falls on a weekend. Do you want to use it anyway?`, confirm: "Use this date", cancel: "Pick another day" });
  }, [confirm]);
}

export interface MultiOption { value: string; label: string; hint?: string }
/** A filter dropdown where any number of options can be ticked. None ticked = no filter ("All …"). */
export function MultiSelect({ label, all, options, value, onChange, className, search }: {
  /** Name of the filter, e.g. "Plant" (screen readers, and the "2 plants" summary). */
  label: string;
  /** Text when nothing is ticked, e.g. "All plants". */
  all: string;
  options: MultiOption[];
  value: string[];
  onChange: (v: string[]) => void;
  className?: string;
  /** Show a search box (defaults to on for long lists). */
  search?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const f = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false); };
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", f); document.addEventListener("keydown", k);
    return () => { document.removeEventListener("mousedown", f); document.removeEventListener("keydown", k); };
  }, [open]);
  useEffect(() => { if (!open) setQ(""); }, [open]);
  const picked = new Set(value);
  const names = options.filter((o) => picked.has(o.value)).map((o) => o.label);
  // a ticked value missing from the options (e.g. a person with no trials this month) still counts
  const extra = value.length - names.length;
  const summary = !value.length ? all : value.length === 1 && names.length === 1 ? names[0]
    : names.length ? `${names[0]} +${value.length - 1}` : `${extra} ${label.toLowerCase()}`;
  const withSearch = search ?? options.length > 8;
  const s = q.trim().toLowerCase();
  const list = s ? options.filter((o) => `${o.label} ${o.hint ?? ""}`.toLowerCase().includes(s)) : options;
  const flip = (v: string) => onChange(picked.has(v) ? value.filter((x) => x !== v) : [...value, v]);
  return (
    <div className={cx("relative", className)} ref={ref}>
      <button type="button" aria-label={label} aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className={cx(fieldBase, "flex w-full items-center gap-1.5 text-left sm:max-w-56", value.length > 0 && "ring-brand-300 text-brand-700")}>
        <span className="min-w-0 flex-1 truncate">{summary}</span>
        <ChevronDown className="size-4 shrink-0 text-slate-400" />
      </button>
      {open && (
        <div className="anim-pop absolute left-0 z-50 mt-1.5 w-64 max-w-[calc(100vw-1.5rem)] overflow-hidden rounded-xl bg-white shadow-pop ring-1 ring-line max-sm:w-full">
          {withSearch && (
            <div className="border-b border-line-soft p-1.5">
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find ${label.toLowerCase()}`} aria-label={`Find ${label.toLowerCase()}`}
                className="w-full rounded-md bg-slate-50 px-2.5 py-1.5 text-sm text-ink outline-none placeholder:text-slate-400 focus:ring-2 focus:ring-brand-500" />
            </div>
          )}
          <div role="listbox" aria-multiselectable aria-label={label} className="max-h-72 overflow-y-auto p-1">
            {!list.length && <p className="px-2.5 py-2 text-sm text-slate-500">Nothing found</p>}
            {list.map((o) => (
              <button key={o.value} type="button" role="option" aria-selected={picked.has(o.value)} onClick={() => flip(o.value)}
                className="flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left text-sm text-ink hover:bg-slate-100 max-sm:py-2.5">
                <span className={cx("grid size-4 shrink-0 place-items-center rounded ring-1",
                  picked.has(o.value) ? "bg-cta text-on-accent ring-cta" : "bg-white ring-slate-300")}>
                  {picked.has(o.value) && <Check className="size-3" strokeWidth={3} />}
                </span>
                <span className="min-w-0 flex-1 truncate">{o.label}</span>
                {o.hint && <span className="shrink-0 text-xs text-slate-400">{o.hint}</span>}
              </button>
            ))}
          </div>
          {value.length > 0 && (
            <div className="flex items-center justify-between border-t border-line-soft px-2.5 py-1.5 text-xs">
              <span className="text-slate-500">{value.length} picked</span>
              <button type="button" onClick={() => onChange([])} className="rounded px-1.5 py-1 font-semibold text-cta hover:text-cta-hover">Clear</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
