import type { ReactNode } from "react";
import { cx } from "../ui";

export const Chip = ({ label, style }: { label: string; style: string }) => (
  <span className={cx("inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-semibold ring-1", style)}>{label}</span>
);
export const Dash = () => <span className="text-slate-300">–</span>;

/** A titled dashboard panel. */
export function Panel({ title, icon, action, children, className, bodyClass }: {
  title: string; icon?: ReactNode; action?: ReactNode; children: ReactNode; className?: string; bodyClass?: string;
}) {
  return (
    <section className={cx("flex min-w-0 flex-col rounded-xl bg-white shadow-card ring-1 ring-line", className)}>
      <header className="flex items-center gap-2 border-b border-line-soft px-4 py-3">
        {icon && <span className="text-slate-400 [&>svg]:size-4" aria-hidden>{icon}</span>}
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{title}</h2>
        {action}
      </header>
      <div className={cx("min-w-0 flex-1", bodyClass ?? "p-4")}>{children}</div>
    </section>
  );
}

/** Short money: 1.2M, 860k, 950. */
export function short(n: number) {
  const a = Math.abs(n);
  if (a >= 1e9) return `${+(n / 1e9).toFixed(a >= 1e10 ? 0 : 1)}B`;
  if (a >= 1e6) return `${+(n / 1e6).toFixed(a >= 1e7 ? 0 : 1)}M`;
  if (a >= 1e3) return `${+(n / 1e3).toFixed(a >= 1e4 ? 0 : 1)}k`;
  return String(Math.round(n));
}

/** Series colours: tokens only, so dark mode follows. */
export const SERIES_BG = ["bg-navy-500", "bg-brand-500", "bg-sky-400", "bg-emerald-500", "bg-amber-400", "bg-navy-300", "bg-brand-300", "bg-slate-400"];
export const SERIES_TEXT = ["text-navy-500", "text-brand-500", "text-sky-400", "text-emerald-500", "text-amber-400", "text-navy-300", "text-brand-300", "text-slate-400"];

/** Ring chart from stroked circles; colours come from currentColor (SERIES_TEXT). */
export function Donut({ parts, center }: { parts: { value: number; cls: string; label: string }[]; center: ReactNode }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  const r = 15.9155; // circumference 100
  let at = 0;
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[200px]">
      <svg viewBox="0 0 42 42" className="size-full -rotate-90" role="img" aria-label="Expense split">
        <circle cx="21" cy="21" r={r} fill="none" strokeWidth="6" className="stroke-slate-100" />
        {total > 0 && parts.map((p) => {
          const pct = (p.value / total) * 100;
          const el = (
            <circle key={p.label} cx="21" cy="21" r={r} fill="none" strokeWidth="6" stroke="currentColor" className={p.cls}
              strokeDasharray={`${pct} ${100 - pct}`} strokeDashoffset={-at}>
              <title>{`${p.label}: ${pct.toFixed(1)}%`}</title>
            </circle>
          );
          at += pct;
          return el;
        })}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{center}</div>
    </div>
  );
}
