/**
 * Digital trial forms. Each form type is a template copied from the paper form (the updated
 * .docx versions, Dec 2026): a header, check-point sections (Value + Remarks), and the
 * department sign-off rows. The MPT (Main Plant Trial) cover sheet has its own layout.
 *
 * Filled-in values are stored on the trial as `form_data` (see FormData below). Templates are
 * versioned so a form keeps the layout it was filled in on if a template changes later.
 */
import type { PriFormType, Trial, TrialFormType } from "./types";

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

export const FORM_TEMPLATES: Record<Exclude<TrialFormType, "general" | PriFormType>, FormTemplate> = {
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

/* ---------- PRI plant: Material / Machine / Trial Run Validation Form ---------- */

/**
 * The PRI (printing) plant's trial sheets (Excel, Dec 2026). All five are the same paper form,
 * "Material/Machine / Trial Run Validation Form", filled in for a different material: up to three
 * process blocks (date, process, machine, inspection criteria with Operator and QA acceptance /
 * rejection and remarks), the machine defects checklist (OK / N/OK), then Production, R&D and
 * Quality Managers. Each type only presets the processes and criteria; people can add more.
 */
export interface PriCriterion { criterion: string; operator?: string; qa?: string; remarks?: string }
export interface PriBlock {
  /** "machine" = MC Inspection Criteria, "product" = Product Inspection Criteria, "other" = Inspection Criteria */
  kind: "machine" | "product" | "other";
  date?: string;
  process: string;
  machine: string;
  rows: PriCriterion[];
}
export const PRI_BLOCK_KIND_LABEL: Record<PriBlock["kind"], string> = {
  machine: "MC inspection criteria", product: "Product inspection criteria", other: "Inspection criteria",
};
export interface PriTemplate { type: PriFormType; title: string; material: string; blocks: PriBlock[] }

const crit = (...names: string[]): PriCriterion[] => names.map((criterion) => ({ criterion }));
const block = (kind: PriBlock["kind"], process: string, machine: string, ...names: string[]): PriBlock => ({ kind, process, machine, rows: crit(...names) });

export const PRI_FORMS: Record<PriFormType, PriTemplate> = {
  pri_ink: {
    type: "pri_ink", title: "Ink (Green 354C)", material: "Ink",
    blocks: [
      block("machine", "Printing", "SM 03", "Drying time", "Printability", "Ink drying on machine", "Ink penetration", "Ink density", "Mileage",
        "Odour", "Viscosity", "Set-off", "PMS colour match", "Misting"),
      block("product", "", ""),
      block("other", "", ""),
    ],
  },
  pri_board: {
    type: "pri_board", title: "Ivory board 215 gsm", material: "Board",
    blocks: [
      block("machine", "Printing", "SM 03", "Drying time", "Printability", "Rub resistance", "Ink penetration", "Pantone colour match", "Set-off",
        "Material feeding to machine", "Material delivery in machine", "Board dust", "Effect on ink consumption", "Effect on colour variation"),
      block("product", "", ""),
      block("other", "", ""),
    ],
  },
  pri_reel: {
    type: "pri_reel", title: "Paper reel IKP 60", material: "Paper reel",
    blocks: [
      block("machine", "Ruling", "WEB", "Material feeding to machine", "Material delivery in machine", "Paper particles", "Paper dust", "Printing contrast",
        "Ink build-up due to dust", "Effect on ink consumption", "Effect on colour variation", "Waviness", "Dimensional stability"),
      block("machine", "Folding", "FM", "Material feeding to machine", "Material delivery in machine", "Paper sticking together", "Folding ability",
        "Waviness", "Dimensional stability"),
      block("other", "Sewing", "", "Form stitching", "Needle breaking"),
    ],
  },
  pri_glue: {
    type: "pri_glue", title: "Perfect binding main & side glue", material: "Perfect binding glue",
    blocks: [
      block("other", "Main glue", "Perfect Binding", "Colour", "Odour", "Flash point (melting temp)", "Fumes", "Foam", "Elasticity", "Brittleness",
        "Spreadability", "Drying time", "Bonding (pasting property)", "Glue holes"),
      block("machine", "Side glue", "Perfect Binding", "Colour", "Odour", "Flash point (melting temp)", "Fumes", "Foam", "Elasticity", "Brittleness",
        "Spreadability", "Drying time", "Bonding (pasting property)", "Hardness"),
      block("other", "", ""),
    ],
  },
  pri_varnish: {
    type: "pri_varnish", title: "UV varnish (gloss)", material: "UV varnish",
    blocks: [
      block("machine", "UV varnishing", "UV Machine 01", "Mileage", "Odour (smell)", "Foaming", "Curing", "Gloss level", "Coverage (mottle)", "Colour",
        "Print colour loss", "Viscosity", "Slipping", "Sticking", "MEK", "Other defects"),
      block("product", "Bielomatik", "Bielomatik 01", "Slipping", "Material feeding to machine", "Material delivery in machine"),
      block("other", "", ""),
    ],
  },
};
export const PRI_FORM_TYPES = Object.keys(PRI_FORMS) as PriFormType[];
export const isPriForm = (k: string | null | undefined): k is PriFormType => !!k && k in PRI_FORMS;
/** A fresh copy of a PRI form's preset processes, for a form opened the first time. */
export const priBlocks = (k: PriFormType): PriBlock[] => structuredClone(PRI_FORMS[k].blocks);
/** The plant these forms belong to (matched by name, as set up in the Admin panel). */
export const isPriPlant = (name: string | undefined) => !!name && /^pri\b/i.test(name.trim());

/** "Potential defects that can originate from machine": the same on every PRI sheet. */
export const PRI_CHECKLIST: { group: string; items: { id: string; label: string }[] }[] = [
  { group: "Registration", items: [
    { id: "reg_straight", label: "Straight two colours (one on one)" },
    { id: "reg_perfecting", label: "Perfecting two colours (front & back)" },
  ] },
  { group: "Colour variation", items: [
    { id: "cv_vertical", label: "Top & bottom (vertical variation)" },
    { id: "cv_lateral", label: "Lateral (left to right)" },
    { id: "cv_consecutive", label: "In consecutive 5 sheets" },
  ] },
  { group: "Doubling", items: [{ id: "dbl_vertical", label: "Vertical" }, { id: "dbl_lateral", label: "Lateral" }] },
  { group: "Slur", items: [{ id: "slur_vertical", label: "Vertical" }, { id: "slur_lateral", label: "Lateral" }] },
  { group: "", items: [
    { id: "low_spots", label: "Print low spots (in solids)" },
    { id: "roller_marks", label: "Roller marks" },
    { id: "scumming", label: "Scumming" },
  ] },
];
/** Values of the checklist are stored as form_data.values["cl_<id>"] = "ok" | "nok". */
export const checklistKey = (id: string) => `cl_${id}`;

/** Who signs a PRI sheet: the people on each process block, then the three managers at the bottom. */
export const PRI_DEPARTMENTS: SignDept[] = [
  { id: "operator", name: "Operator" },
  { id: "supervisor", name: "Supervisor" },
  { id: "sectionhead", name: "Section Head" },
  { id: "rnd", name: "R&D" },
  { id: "qa", name: "Quality Assurance" },
];
const PRI_FINALS: SignSlot[] = [
  { slot: "production_manager", label: "Production Manager", final: true },
  { slot: "rnd_manager", label: "R&D Manager", final: true },
  { slot: "quality_manager", label: "Quality Manager", final: true },
];

export const FORM_TYPE_LABEL: Record<TrialFormType, string> = {
  injection: "Injection Moulding", blow: "Blow Moulding", foiling: "Foiling", screen: "Screen Printing", general: "General (Trial Requisition)",
  ...(Object.fromEntries(PRI_FORM_TYPES.map((k) => [k, `PRI · ${PRI_FORMS[k].title}`])) as Record<PriFormType, string>),
};
export const FORM_TYPES = Object.keys(FORM_TYPE_LABEL) as TrialFormType[];
/** The forms offered for a trial: the PRI sheets only when the plant is PRI. */
export function formTypesForPlant(plantName: string | undefined): { group: string; types: TrialFormType[] }[] {
  const general = FORM_TYPES.filter((f) => !isPriForm(f));
  return isPriPlant(plantName) ? [{ group: "PRI plant", types: PRI_FORM_TYPES }, { group: "Other forms", types: general }] : [{ group: "", types: general }];
}
/** The form whose document / version numbers a sheet prints (each form type has its own, set in Admin). */
export const headerKey = (k: string) => k;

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
  /** PRI sheets: the process blocks (preset from the form type when first opened) */
  blocks?: PriBlock[];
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
  if (isPriForm(k)) {
    const rows = (d.blocks ?? PRI_FORMS[k].blocks).flatMap((b) => b.rows.filter((r) => has(r.criterion)));
    const items = PRI_CHECKLIST.flatMap((g) => g.items);
    return {
      filled: rows.filter((r) => has(r.operator) || has(r.qa)).length + items.filter((x) => has(d.values?.[checklistKey(x.id)]?.value)).length,
      total: rows.length + items.length,
    };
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
  if (isPriForm(kind)) return PRI_DEPARTMENTS;
  return FORM_TEMPLATES[kind].departments.map((name) => ({ id: slug(name), name }));
}
/** Who signs after all the departments. */
export function finalSlots(kind: "mpt" | TrialFormType): SignSlot[] {
  if (kind === "mpt") return [];
  if (isPriForm(kind)) return PRI_FINALS;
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
  /** Signed by a signed-in person in the app instead of through a link. */
  in_app?: boolean;
  /** In the app: who was asked (null = anyone who can sign). */
  signer_id?: string | null;
  signed_by?: string | null;
}
export const SIGNOFF_COLUMNS = "id, trial_id, slot, slot_label, final, requested_name, created_at, signed_at, signer_name, result, remarks, signature, in_app, signer_id, signed_by";

/** R&D's own sign-offs (R&D and R&D Manager) are signed in the app by default; other departments get a link. */
export const signsInAppByDefault = (slot: string) => slot.split(":")[0] === "rnd" || slot === "rnd_manager";

/** Interns and Viewers never sign trial forms. */
export const canSignInApp = (me: { role: string } | null | undefined) => !!me && me.role !== "intern" && me.role !== "viewer";

/** Whether this person can sign this in-app sign-off now (ignoring the departments-first rule). */
export const mayISign = (s: Signoff, me: { id: string; role: string } | null | undefined) =>
  !!s.in_app && !s.signed_at && canSignInApp(me) && (!s.signer_id || s.signer_id === me!.id);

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
