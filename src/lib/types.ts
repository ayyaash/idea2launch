export type Role = "admin" | "manager" | "coordinator" | "member" | "intern" | "viewer";
export type ProjectStatus = "planning" | "active" | "on_hold" | "completed" | "cancelled";
export type TaskStatus = "todo" | "in_progress" | "review" | "done";
export type Priority = "high" | "medium" | "low";

export interface Profile {
  id: string;
  username: string;
  full_name: string;
  job_title: string;
  role: Role;
  is_active: boolean;
  must_change_password: boolean;
  color: string;
  birth_month: number | null;
  birth_day: number | null;
  birthday_asked: boolean;
  /** The birthday (yyyy-MM-dd) whose popup the person already closed. */
  birthday_thanked_on?: string | null;
  created_at: string;
}

/** An intern. Interns share Intern logins; this row is the person. */
export interface Intern {
  id: string;
  name: string;
  /** The member who added them and whom they report to. */
  supervisor_id: string | null;
  /** Other members the intern also reports to (shared supervisors), filled in by the store. */
  shared_with: string[];
  /** The Intern login this intern signs in with (null: not picked yet, shows on every Intern login). */
  login_id: string | null;
  /** false once their internship is finished (hidden from pickers, history kept). */
  active: boolean;
  created_at: string;
}

export interface Category {
  id: string;
  name: string;
  color: string;
  sort_order: number;
  short_code: string;
}

/** A plant a trial is for (INM/BLO, ASS…). Managed in the Admin panel. */
export interface Plant {
  id: string;
  name: string;
  description: string;
  sort_order: number;
}

export interface Project {
  id: string;
  code: string;
  name: string;
  description: string;
  category_id: string | null;
  status: ProjectStatus;
  /** High / Medium / Low; project lists sort by it. */
  priority: Priority;
  lead_id: string | null;
  start_date: string | null;
  end_date: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  approval: "pending" | "approved" | "rejected";
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string;
  /** A project template (Project Templates page): never counted as real work. */
  is_template?: boolean;
}

export interface ProjectMember {
  project_id: string;
  user_id: string;
}

export interface Task {
  id: string;
  /** null: a task without a project (it then has a category). */
  project_id: string | null;
  /** Only used when the task has no project. */
  category_id: string | null;
  parent_id: string | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: Priority;
  owner_id: string | null;
  /** Which intern the task is for, when owned by a shared intern account. */
  intern_name: string;
  start_date: string | null;
  due_date: string | null;
  sort_order: number;
  completed_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface Collaborator {
  task_id: string;
  user_id: string;
  /** Which intern, when user_id is a shared Intern login ("" otherwise). */
  intern_name: string;
}

export interface Dependency {
  task_id: string;
  depends_on_id: string;
}

export interface Comment {
  id: string;
  task_id: string;
  author_id: string | null;
  body: string;
  created_at: string;
  updated_at: string;
}

export interface Attachment {
  id: string;
  task_id: string;
  file_name: string;
  storage_path: string;
  size_bytes: number;
  mime_type: string;
  uploaded_by: string | null;
  created_at: string;
}

export interface Notification {
  id: string;
  user_id: string;
  actor_id: string | null;
  kind: string;
  title: string;
  project_id: string | null;
  task_id: string | null;
  event_id?: string | null;
  /** A trial reminder's trial, and the day the reminder is for. */
  trial_id?: string | null;
  remind_date?: string | null;
  read_at: string | null;
  created_at: string;
}

export interface Settings {
  overload_threshold: number;
  max_upload_mb: number;
  company_name: string;
  week_starts_on: 0 | 1;
  /** Document control numbers printed in each trial form's header (set by Admins). */
  /** The share link for completed trials ({ token: "" } = off). */
  public_trials?: { token?: string };
  trial_form_headers: Partial<Record<string, { doc_number?: string; version_number?: string }>>;
}

export type TrialStatus = "planned" | "in_progress" | "done" | "postponed" | "cancelled";
export interface Trial {
  id: string;
  /** CC-YY-MM-NN (category letters, year and month of the request date, number in that category and month).
   *  Given when the trial is added; changes only if the trial's category is changed. */
  trial_no: string;
  /** The trial's category (its letters start the trial number). */
  category_id: string | null;
  /** The plant the trial is for (each plant can have its own view-only link). */
  plant_id: string | null;
  request_date: string;
  planned_date: string | null;
  actual_date: string | null;
  mould: string;
  purpose: string;
  project_id: string | null;
  owner_id: string | null;
  /** Which intern, when a shared intern account is responsible. */
  intern_name: string;
  status: TrialStatus;
  doc_url: string;
  feedback: string;
  /** What came out of the trial ('' until someone sets it). */
  result: TrialResult;
  /** A Main Plant Trial: carries the MPT cover sheet instead of a process form. */
  is_mpt: boolean;
  /** Which digital form the trial uses ('' = none, older trials). */
  form_type: TrialFormType | "";
  /** The filled-in form (see src/lib/trialForms.ts). */
  form_data: Record<string, unknown>;
  /** The MPT this trial is a process step of. */
  parent_id: string | null;
  created_by: string | null;
  created_at: string;
}
export type TrialResult = "" | "pass" | "fail" | "retrial";
/** Someone working on a trial besides the person responsible (on an Intern login: which intern). */
export interface TrialCollaborator {
  trial_id: string;
  user_id: string;
  intern_name: string;
}
export type TrialFormType = "injection" | "blow" | "foiling" | "screen" | "general" | PriFormType;
/** PRI (printing) plant: the Material / Machine / Trial Run Validation Form, one preset per material. */
export type PriFormType = "pri_ink" | "pri_board" | "pri_reel" | "pri_glue" | "pri_varnish";

/** A feedback note on a trial. */
export interface TrialNote {
  id: string;
  trial_id: string;
  author_id: string | null;
  body: string;
  created_at: string;
}

/** A document link on a trial. */
export interface TrialLink {
  id: string;
  trial_id: string;
  url: string;
  label: string;
  added_by: string | null;
  created_at: string;
}

/** A trial linked to a task, as a predecessor or as a subtask. */
export interface TaskTrial {
  task_id: string;
  trial_id: string;
  kind: "predecessor" | "subtask";
  trial: Trial;
}

export type PrCategory = "local" | "capex" | "import";
export type PrStatus = "pending" | "done" | "cancelled";
/** One asset line of a purchase request. */
export interface PrItem { description: string; old_asset: string; new_asset: string; order_no: string }
/** An R&D purchase request (Payment tracking). */
export interface PurchaseRequest {
  id: string;
  /** 1, 2, 3… within the financial year. */
  seq: number;
  /** Year the financial year starts (2026 = 2026/27). */
  fy: number;
  /** yyyy-MM-01 */
  month: string;
  category: PrCategory;
  responsible_id: string | null;
  cost_center: string;
  gl: string;
  usd_amount: number | null;
  pr_value: number | null;
  pr_date: string | null;
  pr_no: string;
  pr_status: PrStatus;
  po_no: string;
  grn_status: PrStatus | "";
  items: PrItem[];
  notes: string;
  project_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type PoStatus = "open" | "closed";
export type PoStage = "draft" | "pending_approval" | "partially_released" | "fully_released" | "closed";
/** A purchase order (Payment tracking). Linked to the PR it came from when there is one. */
export interface PurchaseOrder {
  id: string;
  /** Financial year, from po_date. */
  fy: number;
  po_no: string;
  po_date: string;
  supplier: string;
  pr_id: string | null;
  cost_center: string;
  gl: string;
  amount: number | null;
  status: PoStatus;
  release_stage: PoStage;
  notes: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}
/** A yearly budget for one cost center + GL. */
export interface Budget {
  id: string;
  fy: number;
  cost_center: string;
  gl: string;
  gl_name: string;
  amount: number;
  notes: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}
