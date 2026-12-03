/**
 * Digital trial forms. Each form type is a template copied from the paper form (the updated
 * .docx versions, Dec 2026): a header, check-point sections (Value + Remarks), and the
 * department sign-off rows. The MPT (Main Plant Trial) cover sheet has its own layout.
 *
 * Filled-in values are stored on the trial as `form_data` (see FormData below). Templates are
 * versioned so a form keeps the layout it was filled in on if a template changes later.
 */
import type { Trial, TrialFormType } from "./types";

export type RowKind = "value" | "yesno";
export interface FormRow {
  id: string;
  label: string;
  kind: RowKind;
  /** Only shown when another row (or the section's YES/NO) is YES. */
  showIf?: string;
}
export interface FormSection {
  id: string;
  title: string;
  /** Extra guidance printed under the title. */
  note?: string;
  /** The section itself is a YES/NO question ("B. BOTTOM MARKINGS (YES/NO)"). */
  yesno?: boolean;
  /** Photos can be attached here (machine setting screens). */
  photos?: boolean;
  rows: FormRow[];
}
export interface FormTemplate {
  type: TrialFormType;
  title: string;
  version: number;
  /** Column heading for the value column ("Approved Value" on Screen Printing). */
  valueLabel: string;
  sections: FormSection[];
  departments: string[];
}

const DEPARTMENTS = ["Production", "R&D", "Quality", "Engineering"];

export const FORM_TEMPLATES: Record<Exclude<TrialFormType, "general">, FormTemplate> = {
  injection: {
    type: "injection", title: "Injection Moulding", version: 1, valueLabel: "Value", departments: DEPARTMENTS,
    sections: [
      { id: "a", title: "A. Raw material", rows: [
        { id: "material", label: "Material name, code and batch number (if trial material, mention)", kind: "value" },
        { id: "material_qty", label: "Material quantity", kind: "value" },
        { id: "mb", label: "Masterbatch name, code and batch number (if trial material, mention)", kind: "value" },
        { id: "mb_dosage", label: "Masterbatch dosage (%)", kind: "value" },
        { id: "crush_ratio", label: "If crush is used, crushed material ratio (%)", kind: "value" },
        { id: "crush_qty", label: "Crushed material quantity used (kg)", kind: "value" },
      ] },
      { id: "b", title: "B. Bottom markings", yesno: true, rows: [
        { id: "markings_what", label: "If YES, what?", kind: "value", showIf: "b" },
      ] },
      { id: "c", title: "C. Material drying or pre-heating", yesno: true, rows: [
        { id: "dry_temp", label: "Temperature", kind: "value", showIf: "c" },
        { id: "dry_time", label: "Duration", kind: "value", showIf: "c" },
      ] },
      { id: "d", title: "D. Injection machine settings", note: "Attach the setting window: speed, pressure, temperature, cycle time, cooling time etc.", photos: true, rows: [
        { id: "machine", label: "Machine number", kind: "value" },
      ] },
      { id: "e", title: "E. Mould temperature", rows: [
        { id: "core_temp", label: "Core side temperature (hot/cooling)", kind: "value" },
        { id: "cavity_temp", label: "Cavity side temperature (hot/cooling)", kind: "value" },
        { id: "hot_runner", label: "Hot runner", kind: "yesno" },
        { id: "hot_runner_temp", label: "If YES, temperature", kind: "value", showIf: "hot_runner" },
      ] },
      { id: "f", title: "F. Weight", rows: [
        { id: "shot_weight", label: "Shot weight", kind: "value" },
        { id: "article_weight", label: "Article weight", kind: "value" },
      ] },
    ],
  },
  blow: {
    type: "blow", title: "Blow Moulding", version: 1, valueLabel: "Value", departments: DEPARTMENTS,
    sections: [
      { id: "a", title: "A. Preform / raw material", rows: [
        { id: "preform_type", label: "Preform type", kind: "value" },
        { id: "preform_batch", label: "Preform batch number / production date", kind: "value" },
        { id: "preform_weight", label: "Preform weight (g)", kind: "value" },
      ] },
      { id: "b", title: "B. Machine setting", note: "Attach a picture: heater setting, mould cooling, cycle time, blow time, air pressure etc.", photos: true, rows: [
        { id: "machine", label: "Machine number", kind: "value" },
      ] },
      { id: "c", title: "C. Markings", rows: [
        { id: "date_code", label: "Date code", kind: "value" },
        { id: "sls", label: "SLS marking", kind: "value" },
        { id: "other_markings", label: "Other markings applicable", kind: "yesno" },
        { id: "other_markings_what", label: "If YES, what?", kind: "value", showIf: "other_markings" },
      ] },
    ],
  },
  foiling: {
    type: "foiling", title: "Foiling", version: 1, valueLabel: "Value", departments: DEPARTMENTS,
    sections: [
      { id: "a", title: "A. Foil & artwork", rows: [
        { id: "foil_type", label: "Foil type (base material / adhesive type)", kind: "value" },
        { id: "winding", label: "Winding direction (if applicable)", kind: "value" },
      ] },
      { id: "b", title: "B. Machine settings", note: "Mention any other settings that apply.", photos: true, rows: [
        { id: "machine", label: "Machine number", kind: "value" },
        { id: "heat_temp", label: "Heating temperature", kind: "value" },
        { id: "other_settings", label: "Other settings", kind: "value" },
      ] },
    ],
  },
  screen: {
    type: "screen", title: "Screen Printing", version: 1, valueLabel: "Approved value", departments: DEPARTMENTS,
    sections: [
      { id: "a", title: "A. Raw material", rows: [
        { id: "raw_material", label: "Raw material name, code and batch / production date", kind: "value" },
      ] },
      { id: "b", title: "B. Ink & artwork", rows: [
        { id: "ink", label: "Ink name & type", kind: "value" },
        { id: "ink_colour", label: "Ink colour", kind: "value" },
        { id: "additives", label: "Retarder / reducer / hardener name, code and batch number", kind: "value" },
        { id: "artwork", label: "Design / artwork", kind: "value" },
        { id: "mesh", label: "Mesh size", kind: "value" },
      ] },
      { id: "c", title: "C. Machine", note: "Mention any machine settings that apply.", photos: true, rows: [
        { id: "machine", label: "Machine number", kind: "value" },
        { id: "settings", label: "Machine settings", kind: "value" },
      ] },
    ],
  },
};

export const FORM_TYPE_LABEL: Record<TrialFormType, string> = {
  injection: "Injection Moulding", blow: "Blow Moulding", foiling: "Foiling", screen: "Screen Printing", general: "General (Trial Requisition)",
};
export const FORM_TYPES = Object.keys(FORM_TYPE_LABEL) as TrialFormType[];

/** A department that can be asked to sign a form. The id starts each of its sign slots. */
export interface SignDept { id: string; name: string }
/** General form ("Trial Requisition"). */
export const GENERAL_DEPARTMENTS: SignDept[] = [
  { id: "inm", name: "Injection Moulding Plant" },
  { id: "rnd", name: "R&D" },
  { id: "asm", name: "Assembly Plant" },
  { id: "qua", name: "Quality" },
];
/** MPT cover sheet. */
export const MPT_DEPARTMENTS: SignDept[] = [
  { id: "production", name: "Production" },
  { id: "rnd", name: "R&D" },
  { id: "engineering", name: "Engineering" },
  { id: "qa", name: "Quality Assurance" },
  { id: "assembly", name: "Assembly Plant" },
];
export const MPT_OUTCOMES = [
  { id: "launch", label: "Trial successful: no further trials are needed, and the product can proceed to launch" },
  { id: "refine", label: "Trial successful: but some further refinement is desirable as the product proceeds to launch" },
  { id: "retrial", label: "Trial unsuccessful: further trials are needed before the product can proceed to launch" },
  { id: "abandon", label: "Trial unsuccessful: product should be abandoned and not proceed to launch" },
] as const;

export interface ValueCell { value?: string; remarks?: string }
export interface FormPhoto { path: string; name: string; section: string }
/** What a filled-in form looks like in `trials.form_data`. Every field is optional. */
export interface FormData {
  version?: number;
  header?: Record<string, string>;
  /** typed forms: row/section id -> value + remarks ("yes"/"no" for YES/NO rows) */
  values?: Record<string, ValueCell>;
  photos?: FormPhoto[];
  /** MPT cover sheet */
  processes?: { process: string; start: string; end: string }[];
  observations?: { process: string; notes: string }[];
  actions?: { action: string; person: string; timeline: string }[];
  outcome?: string;
  /** General form: check points people add themselves */
  checks?: { point: string; value: string; remarks: string }[];
}

/** The form a trial uses, or null when it has none (older trials). */
export function trialFormKind(t: Pick<Trial, "is_mpt" | "form_type">): "mpt" | TrialFormType | null {
  if (t.is_mpt) return "mpt";
  return t.form_type || null;
}
export function formTitle(t: Pick<Trial, "is_mpt" | "form_type">) {
  const k = trialFormKind(t);
  return k === "mpt" ? "Main Plant Trial (MPT)" : k ? FORM_TYPE_LABEL[k] : "";
}

/** Header values filled from the trial itself when a form is first opened. */
export function headerDefaults(t: Trial, preparedBy: string): Record<string, string> {
  const date = t.actual_date ?? t.planned_date ?? t.request_date;
  return t.is_mpt
    ? { trial_date: date, objective: t.purpose }
    : t.form_type === "general"
      ? { date, item: t.mould, description: t.purpose }
      : { date, item: t.mould, purpose: t.purpose, prepared_by: preparedBy };
}

/** How much of a form is filled in, for the trial panel ("8 of 14"). */
export function formProgress(t: Trial): { filled: number; total: number } | null {
  const k = trialFormKind(t);
  if (!k) return null;
  const d = (t.form_data ?? {}) as FormData;
  const has = (s?: string) => !!s && !!s.trim();
  if (k === "mpt") {
    const h = d.header ?? {};
    const keys = ["trial_date", "project_name", "plant", "objective"];
    return { filled: keys.filter((x) => has(h[x])).length + (d.processes?.some((p) => has(p.process)) ? 1 : 0) + (d.outcome ? 1 : 0), total: keys.length + 2 };
  }
  if (k === "general") {
    const h = d.header ?? {};
    const keys = ["date", "item", "department", "description", "approved_qty"];
    return { filled: keys.filter((x) => has(h[x])).length, total: keys.length };
  }
  const tpl = FORM_TEMPLATES[k];
  const v = d.values ?? {};
  let filled = 0, total = 0;
  for (const s of tpl.sections) {
    if (s.yesno) { total++; if (has(v[s.id]?.value)) filled++; }
    for (const r of s.rows) {
      if (r.showIf && v[r.showIf]?.value !== "yes") continue;
      total++;
      if (has(v[r.id]?.value)) filled++;
    }
  }
  return { filled, total };
}

/* ---------- e-sign ---------- */

/** One place on a form that someone signs: one person of a department, or Approved / Authorized by. */
export interface SignSlot { slot: string; label: string; final: boolean }

const slug = (s: string) => s.toLowerCase().replace(/&/g, "n").replace(/[^a-z0-9]+/g, "");

/** The departments that can sign each form, in the order they're listed on paper. */
export function signDepartments(kind: "mpt" | TrialFormType): SignDept[] {
  if (kind === "mpt") return MPT_DEPARTMENTS;
  if (kind === "general") return GENERAL_DEPARTMENTS;
  return FORM_TEMPLATES[kind].departments.map((name) => ({ id: slug(name), name }));
}
/** Who signs after all the departments. */
export function finalSlots(kind: "mpt" | TrialFormType): SignSlot[] {
  if (kind === "mpt") return [];
  return [
    { slot: "approved", label: "Approved by", final: true },
    ...(kind === "general" ? [{ slot: "authorized", label: "Authorized by", final: true }] : []),
  ];
}
/**
 * A department's sign slot: one person each. Another person of the same department gets
 * "<id>:2", "<id>:3"… (older slots such as "inm:que" still belong to their department).
 */
export function deptSlotFor(dep: SignDept, taken: string[]): SignSlot {
  let n = 1;
  const slot = () => (n === 1 ? dep.id : `${dep.id}:${n}`);
  while (taken.includes(slot())) n++;
  return { slot: slot(), label: dep.name, final: false };
}
/** The department a sign-off belongs to, if any. */
export const slotDept = (kind: "mpt" | TrialFormType, slot: string) => signDepartments(kind).find((d) => d.id === slot.split(":")[0]);
/** Sign-offs in paper order: departments in their order (people in the order asked), then Approved / Authorized by. */
export function orderSignoffs<T extends { slot: string; final: boolean; created_at: string }>(kind: "mpt" | TrialFormType, list: T[]): T[] {
  const deps = signDepartments(kind);
  const finals = finalSlots(kind).map((x) => x.slot);
  const rank = (x: T) => (x.final ? 100 + finals.indexOf(x.slot) : deps.findIndex((d) => d.id === x.slot.split(":")[0]));
  return [...list].sort((a, b) => rank(a) - rank(b) || a.created_at.localeCompare(b.created_at));
}
/** How a sign-off is named on screen: its department (or Approved by), and who was asked. */
export const signoffName = (kind: "mpt" | TrialFormType, s: { slot: string; slot_label: string }) => slotDept(kind, s.slot)?.name ?? s.slot_label;

/** A request for one department's signature, and the signature once given. */
export interface Signoff {
  id: string;
  trial_id: string;
  slot: string;
  slot_label: string;
  final: boolean;
  requested_name: string;
  created_at: string;
  signed_at: string | null;
  signer_name: string;
  result: "" | "ok" | "failed";
  remarks: string;
  signature: string;
}
export const SIGNOFF_COLUMNS = "id, trial_id, slot, slot_label, final, requested_name, created_at, signed_at, signer_name, result, remarks, signature";

/** A document or picture attached to a form (from a department's remarks, or added in the app). */
export interface FormFile {
  id: string;
  trial_id: string;
  signoff_id: string | null;
  path: string;
  name: string;
  mime: string;
  size: number;
  uploaded_by: string | null;
  uploaded_by_name: string;
  created_at: string;
}

/** Everything needed to show a form outside the app (sign link, share link). */
export interface TrialBundle {
  trial: Trial;
  owner_name: string;
  project: { code: string; name: string } | null;
  /** The trial's plant name ('' when none; missing on an older database). */
  plant?: string;
  headers: Partial<Record<string, { doc_number?: string; version_number?: string }>>;
  company: string;
  signoffs: Signoff[];
  files: FormFile[];
}

export const isImageFile = (f: Pick<FormFile, "mime" | "name">) => f.mime.startsWith("image/") || /\.(png|jpe?g|gif|webp|bmp)$/i.test(f.name);
export const isPdfFile = (f: Pick<FormFile, "mime" | "name">) => f.mime === "application/pdf" || /\.pdf$/i.test(f.name);
export const safeFileName = (name: string) => name.replace(/[^\w.-]+/g, "_").slice(-80);
