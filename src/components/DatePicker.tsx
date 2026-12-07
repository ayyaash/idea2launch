import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import {
  addDays, addMonths, addYears, endOfMonth, endOfWeek, format, isSameDay, isSameMonth, isValid, parseISO,
  startOfMonth, startOfWeek, setMonth as withMonth,
} from "date-fns";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { cx } from "./ui";

/** Same shape as an input change event, so call sites keep reading e.target.value. */
export type DateChange = { target: { value: string } };

const ISO = "yyyy-MM-dd";
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const toDay = (s?: string | null) => {
  if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return null;
  const d = parseISO(s.slice(0, 10));
  return isValid(d) ? d : null;
};
const iso = (d: Date) => format(d, ISO);

const fieldBase = "rounded-lg bg-white px-3 py-2 text-sm ring-1 ring-slate-300 hover:ring-slate-400 focus:ring-2 focus:ring-brand-500 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-500";
const quietBase = "rounded-lg bg-white px-2.5 py-1.5 text-sm ring-1 ring-slate-300 hover:ring-slate-400 focus:ring-2 focus:ring-brand-500 focus:outline-none disabled:cursor-default disabled:bg-transparent disabled:text-slate-600 disabled:ring-transparent";

/**
 * Date field with an Atlas-styled calendar popover. Drop-in for <Input type="date">:
 * value is "yyyy-MM-dd" (or ""), onChange gets { target: { value } }. Picking a day closes the calendar.
 */
export function DateInput({
  value, onChange, min, max, disabled, required, className, placeholder = "Pick a date", title, variant = "field",
  "aria-label": ariaLabel, id, mode = "day", labelFormat,
}: {
  value?: string | null;
  onChange: (e: DateChange) => void;
  min?: string | null; max?: string | null;
  disabled?: boolean; required?: boolean;
  className?: string; placeholder?: string; title?: string; id?: string;
  "aria-label"?: string;
  /** "bare": no field styling, the caller's className styles the button (trial form sheets). */
  variant?: "field" | "bare";
  /** "month": pick a whole month, value is "yyyy-MM" (replaces <input type="month">). */
  mode?: "day" | "month";
  /** date-fns format for the shown date, e.g. "d MMM" in tight table cells. */
  labelFormat?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({});
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const months = mode === "month";
  const picked = toDay(months && value && /^\d{4}-\d{2}$/.test(value) ? `${value}-01` : value);
  const lo = toDay(min);
  const hi = toDay(max);

  function place() {
    const b = btn.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    // phones: nearly full width with the usual 12px gutters; elsewhere a compact card under the field
    const phone = window.innerWidth < 640;
    const width = phone ? Math.min(360, window.innerWidth - 24) : 304;
    const height = pop.current?.offsetHeight || 360;
    const left = phone ? (window.innerWidth - width) / 2 : Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const below = window.innerHeight - r.bottom;
    setPos(below < height + 12 && r.top > below
      ? { position: "fixed", left, width, bottom: Math.max(8, window.innerHeight - r.top + 6) }
      : { position: "fixed", left, width, top: Math.min(r.bottom + 6, Math.max(8, window.innerHeight - height - 8)) });
  }

  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", down);
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => { document.removeEventListener("mousedown", down); window.removeEventListener("scroll", place, true); window.removeEventListener("resize", place); };
  }, [open]);
  // re-place once the real height is known (opens upward near the bottom of the screen)
  useLayoutEffect(() => { if (open) place(); }, [open]);

  const commit = (v: string) => {
    setOpen(false);
    btn.current?.focus();
    if (v !== (value ?? "")) onChange({ target: { value: v } });
  };

  const isBare = variant === "bare";
  const quiet = className?.includes("field-quiet");
  const width = className && /(^|\s)(w-|max-w-)/.test(className) ? "" : "w-full";
  const label = picked ? format(picked, labelFormat ?? (months ? "MMMM yyyy" : "EEE, d MMM yyyy")) : "";

  return (
    <div ref={box} className={cx("relative min-w-0", isBare ? "" : width, !isBare && className?.match(/(^|\s)(max-w-\S+|w-\S+)/g)?.join(" "))}>
      <button ref={btn} id={id} type="button" disabled={disabled} title={title}
        aria-label={`${ariaLabel ?? "Date"}: ${label || "not set"}. Change`} aria-haspopup="dialog" aria-expanded={open}
        onClick={() => { if (open) setOpen(false); else { place(); setOpen(true); } }}
        onKeyDown={(e) => { if (!open && e.key === "ArrowDown") { e.preventDefault(); place(); setOpen(true); } }}
        className={cx(
          "group flex w-full min-w-0 items-center gap-2 text-left",
          isBare ? className : cx(quiet ? quietBase : fieldBase, className?.replace(/(^|\s)(field-quiet|max-w-\S+|w-\S+)/g, " ")),
          open && !isBare && "ring-2! ring-brand-500!",
        )}>
        <span className={cx("min-w-0 flex-1 truncate tabular-nums", picked ? "text-ink" : "text-slate-400")}>{label || placeholder}</span>
        {!disabled && <CalendarDays aria-hidden className={cx("size-4 shrink-0 transition-colors", open ? "text-brand-600" : "text-slate-400 group-hover:text-slate-600")} />}
      </button>
      {/* keeps the browser's own "please fill in" check for required fields */}
      {required && <input tabIndex={-1} aria-hidden required value={value ?? ""} onChange={() => {}} className="pointer-events-none absolute inset-x-0 bottom-0 h-px opacity-0" />}
      {open && (
        <div ref={pop} style={pos} className="z-[100]" data-keep-panel>
          <Calendar selected={picked} min={lo} max={hi} canClear={!required && !!picked} monthOnly={months}
            onPick={(d) => commit(d ? (months ? format(d, "yyyy-MM") : iso(d)) : "")} onClose={() => { setOpen(false); btn.current?.focus(); }} />
        </div>
      )}
    </div>
  );
}

function Calendar({ selected, min, max, canClear, onPick, onClose, monthOnly }: {
  selected: Date | null; min: Date | null; max: Date | null; canClear: boolean; monthOnly?: boolean;
  onPick: (d: Date | null) => void; onClose: () => void;
}) {
  const today = new Date();
  const start = selected ?? (min && today < min ? min : max && today > max ? max : today);
  const [focus, setFocus] = useState<Date>(start);
  const [view, setView] = useState<"days" | "months">(monthOnly ? "months" : "days");
  const [month, setMonthShown] = useState<Date>(startOfMonth(start));
  const grid = useRef<HTMLDivElement>(null);
  const kbd = useRef(false);

  const off = (d: Date) => (min && iso(d) < iso(min)) || (max && iso(d) > iso(max));
  const days: Date[] = [];
  for (let d = startOfWeek(month, { weekStartsOn: 1 }); d <= endOfWeek(endOfMonth(month), { weekStartsOn: 1 }); d = addDays(d, 1)) days.push(d);

  useEffect(() => { grid.current?.querySelector<HTMLElement>(`[data-day="${iso(focus)}"]`)?.focus({ preventScroll: true }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!kbd.current) return;
    grid.current?.querySelector<HTMLElement>(`[data-day="${iso(focus)}"]`)?.focus({ preventScroll: true });
  }, [focus, month]);

  const move = (d: Date) => { kbd.current = true; setFocus(d); if (!isSameMonth(d, month)) setMonthShown(startOfMonth(d)); };
  const onKey = (e: ReactKeyboardEvent) => {
    const k = e.key;
    if (k === "Escape") { e.preventDefault(); e.stopPropagation(); if (view === "months" && !monthOnly) setView("days"); else onClose(); return; }
    if (view !== "days") return;
    const step: Record<string, () => Date> = {
      ArrowLeft: () => addDays(focus, -1), ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7), ArrowDown: () => addDays(focus, 7),
      PageUp: () => (e.shiftKey ? addYears(focus, -1) : addMonths(focus, -1)),
      PageDown: () => (e.shiftKey ? addYears(focus, 1) : addMonths(focus, 1)),
      Home: () => startOfWeek(focus, { weekStartsOn: 1 }), End: () => endOfWeek(focus, { weekStartsOn: 1 }),
    };
    if (step[k]) { e.preventDefault(); move(step[k]()); }
    else if (k === "t" || k === "T") { e.preventDefault(); if (!off(today)) onPick(today); }
  };

  const navBtn = "inline-flex size-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-ink focus-visible:outline-2 focus-visible:outline-brand-500";
  const todayOk = !off(today);

  return (
    <div role="dialog" aria-label="Choose a date" onKeyDown={onKey}
      className="anim-pop w-full rounded-xl bg-white p-3 text-ink shadow-pop ring-1 ring-line">
      <div className="mb-2 flex items-center gap-1">
        <button type="button" className={navBtn} aria-label={view === "days" ? "Previous month" : "Previous year"}
          onClick={() => setMonthShown((m) => (view === "days" ? addMonths(m, -1) : addYears(m, -1)))}><ChevronLeft className="size-4" /></button>
        <button type="button" disabled={monthOnly} onClick={() => setView((v) => (v === "days" ? "months" : "days"))} aria-label={view === "days" ? "Pick month and year" : "Back to days"}
          className="flex-1 rounded-lg py-1 text-sm font-semibold enabled:hover:bg-slate-100">
          {view === "days" ? format(month, "MMMM yyyy") : format(month, "yyyy")}
        </button>
        <button type="button" className={navBtn} aria-label={view === "days" ? "Next month" : "Next year"}
          onClick={() => setMonthShown((m) => (view === "days" ? addMonths(m, 1) : addYears(m, 1)))}><ChevronRight className="size-4" /></button>
      </div>

      {view === "days" ? (
        <div ref={grid} role="grid" aria-label={format(month, "MMMM yyyy")}>
          <div className="grid grid-cols-7 pb-1" role="row">
            {WEEKDAYS.map((w, i) => (
              <span key={w} role="columnheader" className={cx("text-center text-[11px] font-medium", i > 4 ? "text-slate-400" : "text-slate-500")}>{w}</span>
            ))}
          </div>
          <div className="grid grid-cols-7 gap-y-0.5" role="row">
            {days.map((d) => {
              const inMonth = isSameMonth(d, month);
              const isSel = !!selected && isSameDay(d, selected);
              const isToday = isSameDay(d, today);
              const weekend = d.getDay() === 0 || d.getDay() === 6;
              const disabled = !!off(d);
              return (
                <button key={iso(d)} type="button" role="gridcell" data-day={iso(d)} disabled={disabled}
                  aria-selected={isSel} aria-current={isToday ? "date" : undefined}
                  aria-label={`${format(d, "EEEE d MMMM yyyy")}${isToday ? ", today" : ""}${weekend ? ", weekend" : ""}`}
                  tabIndex={isSameDay(d, focus) ? 0 : -1}
                  onClick={() => onPick(d)}
                  className={cx(
                    "relative mx-auto flex h-9 w-full max-w-10 items-center justify-center rounded-lg text-sm tabular-nums transition-colors",
                    "focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-brand-500",
                    isSel ? "bg-cta font-semibold text-on-accent hover:bg-cta-hover"
                      : disabled ? "cursor-not-allowed text-slate-300 line-through decoration-slate-300/70"
                      : cx("hover:bg-brand-50 hover:text-brand-700", !inMonth ? "text-slate-400" : weekend ? "text-slate-500" : "text-ink", isToday && "font-semibold text-brand-700 ring-1 ring-brand-300 ring-inset"),
                  )}>
                  {format(d, "d")}
                </button>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-3 gap-1.5 py-1">
          {MONTHS.map((m, i) => {
            const isCur = monthOnly ? !!selected && isSameMonth(selected, withMonth(month, i)) : month.getMonth() === i;
            return (
              <button key={m} type="button" onClick={() => { const nm = withMonth(month, i); if (monthOnly) { onPick(nm); return; } setMonthShown(nm); setFocus(nm); setView("days"); }}
                className={cx("h-10 rounded-lg text-sm", isCur ? "bg-brand-50 font-semibold text-brand-700 ring-1 ring-brand-300" : "text-ink hover:bg-slate-100")}>
                {m}
              </button>
            );
          })}
        </div>
      )}

      <div className="mt-2 flex items-center justify-between gap-2 border-t border-line-soft pt-2">
        <button type="button" disabled={!todayOk && !monthOnly} onClick={() => onPick(today)}
          className="rounded-lg px-2.5 py-1.5 text-[13px] font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-40 disabled:hover:bg-transparent">
          {monthOnly ? "This month" : "Today"}
        </button>
        {canClear && (
          <button type="button" onClick={() => onPick(null)}
            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-slate-500 hover:bg-slate-100 hover:text-ink">
            <X className="size-3.5" /> Clear
          </button>
        )}
      </div>
    </div>
  );
}
