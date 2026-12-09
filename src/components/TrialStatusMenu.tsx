import { useEffect, useRef, useState, type CSSProperties } from "react";
import { format } from "date-fns";
import { Check, ChevronDown } from "lucide-react";
import { supabase, errorText } from "../lib/supabase";
import { TRIAL_STATUS_LABEL as STATUS_LABEL, TRIAL_STATUS_STYLE as STATUS_STYLE } from "../lib/trials";
import type { Trial, TrialStatus } from "../lib/types";
import { cx } from "./ui";
import { useToast } from "./Toast";

const STATUS_DOT: Record<TrialStatus, string> = { planned: "bg-sky-500", in_progress: "bg-violet-500", done: "bg-emerald-500", postponed: "bg-amber-500", cancelled: "bg-slate-400" };

/** The status pill opens a short list to change the status (Trials list row and trial detail header). */
export function TrialStatusMenu({ t, onSaved }: { t: Trial; onSaved: () => void }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pos, setPos] = useState<CSSProperties>({});
  const btn = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!btn.current?.contains(e.target as Node) && !menu.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); btn.current?.focus(); } };
    const close = () => setOpen(false);
    document.addEventListener("mousedown", down); document.addEventListener("keydown", key);
    window.addEventListener("scroll", close, true); window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key);
      window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close);
    };
  }, [open]);
  function toggle() {
    if (open) { setOpen(false); return; }
    const r = btn.current!.getBoundingClientRect();
    const h = 5 * 36 + 8;
    setPos(window.innerHeight - r.bottom < h + 8 ? { left: r.left, bottom: window.innerHeight - r.top + 4 } : { left: r.left, top: r.bottom + 4 });
    setOpen(true);
  }
  async function pick(s: TrialStatus) {
    setOpen(false);
    if (s === t.status) return;
    const today = format(new Date(), "yyyy-MM-dd");
    // the actual date goes with Done: set it when done, clear it when the trial is reopened
    const row: Partial<Trial> = s === "done"
      ? { status: s, actual_date: t.actual_date ?? today, planned_date: t.planned_date ?? t.actual_date ?? today }
      : { status: s, actual_date: null };
    setBusy(true);
    const r = await supabase.from("trials").update(row).eq("id", t.id).select("id");
    setBusy(false);
    if (r.error) { toast.error(errorText(r.error)); return; }
    if (!r.data?.length) { toast.error("You can't change this trial."); return; }
    toast.success(`${t.trial_no} is now ${STATUS_LABEL[s].toLowerCase()}`);
    onSaved();
  }
  return (
    <>
      <button ref={btn} type="button" disabled={busy} onClick={(e) => { e.stopPropagation(); toggle(); }}
        aria-haspopup="menu" aria-expanded={open} title="Change the status"
        className={cx("inline-flex items-center gap-0.5 rounded-full py-0.5 pl-2 pr-1 text-xs font-semibold ring-1 hover:brightness-95 disabled:opacity-60", STATUS_STYLE[t.status])}>
        {STATUS_LABEL[t.status]}<ChevronDown className="size-3 opacity-70" />
      </button>
      {open && (
        <div ref={menu} role="menu" data-keep-panel style={{ position: "fixed", ...pos }} onClick={(e) => e.stopPropagation()}
          className="anim-pop z-[100] w-40 rounded-xl bg-white p-1 shadow-pop ring-1 ring-line">
          {(Object.keys(STATUS_LABEL) as TrialStatus[]).map((s) => (
            <button key={s} type="button" role="menuitem" onClick={() => pick(s)}
              className={cx("flex h-9 w-full items-center gap-2 rounded-lg px-2 text-left text-sm hover:bg-slate-100", s === t.status ? "font-semibold text-ink" : "text-slate-700")}>
              <span className={cx("size-2 rounded-full", STATUS_DOT[s])} />
              <span className="flex-1">{STATUS_LABEL[s]}</span>
              {s === t.status && <Check className="size-4 text-brand-600" />}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
