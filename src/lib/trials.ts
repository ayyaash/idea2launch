import type { Trial, TrialResult, TrialStatus } from "./types";

export const TRIAL_STATUS_LABEL: Record<TrialStatus, string> = { planned: "Planned", in_progress: "In progress", done: "Done", postponed: "Postponed", cancelled: "Cancelled" };
export const TRIAL_STATUS_STYLE: Record<TrialStatus, string> = {
  planned: "bg-sky-50 text-sky-700 ring-sky-200",
  in_progress: "bg-violet-50 text-violet-700 ring-violet-200",
  done: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  postponed: "bg-amber-50 text-amber-800 ring-amber-200",
  cancelled: "bg-slate-100 text-slate-600 ring-slate-200",
};

/** Short name for a trial: its product, or the start of its purpose. */
export const trialName = (t: Pick<Trial, "mould" | "purpose">) => t.mould.trim() || t.purpose.trim().slice(0, 60) || "Untitled trial";

/** The date that matters most for a trial right now. */
export function trialWhen(t: Trial) {
  if (t.actual_date) return { label: "ran", date: t.actual_date };
  if (t.planned_date) return { label: "planned", date: t.planned_date };
  return { label: "requested", date: t.request_date };
}

export const TRIAL_RESULT_LABEL: Record<Exclude<TrialResult, "">, string> = { pass: "Passed", fail: "Failed", retrial: "Needs another trial" };
export const TRIAL_RESULT_STYLE: Record<Exclude<TrialResult, "">, string> = {
  pass: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  fail: "bg-red-50 text-red-700 ring-red-200",
  retrial: "bg-amber-50 text-amber-800 ring-amber-200",
};

/** Short label for a link: its name, or the site it points to. */
export function linkLabel(url: string, label = "") {
  if (label.trim()) return label.trim();
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; }
}
