import type { PoStage, PoStatus, PrCategory, PrStatus, Profile, PurchaseOrder, PurchaseRequest } from "./types";
import { canApprove, canContribute } from "./perms";

export const PR_CATEGORIES: PrCategory[] = ["local", "capex", "import"];
export const PR_CATEGORY_LABEL: Record<PrCategory, string> = { local: "Local", capex: "Capex", import: "Import" };
export const PR_CATEGORY_STYLE: Record<PrCategory, string> = {
  local: "bg-slate-100 text-slate-700 ring-slate-200",
  capex: "bg-sky-50 text-sky-700 ring-sky-200",
  import: "bg-amber-50 text-amber-800 ring-amber-200",
};
export const PR_STATUSES: PrStatus[] = ["pending", "done", "cancelled"];
export const PR_STATUS_LABEL: Record<PrStatus, string> = { pending: "Pending", done: "Done", cancelled: "Cancelled" };
export const PR_STATUS_STYLE: Record<PrStatus, string> = {
  pending: "bg-amber-50 text-amber-800 ring-amber-200",
  done: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  cancelled: "bg-red-50 text-red-700 ring-red-200",
};

/** Financial year (April to March) a date falls in, by its starting year. */
export const fyOf = (d: Date) => (d.getMonth() >= 3 ? d.getFullYear() : d.getFullYear() - 1);
export const fyLabel = (fy: number) => `${fy}/${String((fy + 1) % 100).padStart(2, "0")}`;
/** The 12 months of a financial year, as yyyy-MM-01. */
export const fyMonths = (fy: number) =>
  Array.from({ length: 12 }, (_, i) => { const m = (3 + i) % 12; const y = i < 9 ? fy : fy + 1; return `${y}-${String(m + 1).padStart(2, "0")}-01`; });

export const money = (n: number | null | undefined, digits = 0) =>
  n == null ? "" : n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: 2 });

/** Payment tracking is hidden from Interns. */
export const canSeePayments = (me: Profile | null) => !!me && me.role !== "intern";
export function canEditPr(me: Profile | null, pr: PurchaseRequest) {
  return !!me && canContribute(me) && (pr.created_by === me.id || pr.responsible_id === me.id || canApprove(me));
}
export function canDeletePr(me: Profile | null, pr: PurchaseRequest) {
  return !!me && canContribute(me) && (pr.created_by === me.id || canApprove(me));
}

export const PO_STATUSES: PoStatus[] = ["open", "closed"];
export const PO_STATUS_LABEL: Record<PoStatus, string> = { open: "Open", closed: "Closed" };
export const PO_STATUS_STYLE: Record<PoStatus, string> = {
  open: "bg-sky-50 text-sky-700 ring-sky-200",
  closed: "bg-slate-100 text-slate-600 ring-slate-200",
};
export const PO_STAGES: PoStage[] = ["draft", "pending_approval", "partially_released", "fully_released", "closed"];
export const PO_STAGE_LABEL: Record<PoStage, string> = {
  draft: "Draft", pending_approval: "Pending approval", partially_released: "Partially released", fully_released: "Fully released", closed: "Closed",
};
export const PO_STAGE_STYLE: Record<PoStage, string> = {
  draft: "bg-slate-100 text-slate-600 ring-slate-200",
  pending_approval: "bg-amber-50 text-amber-800 ring-amber-200",
  partially_released: "bg-sky-50 text-sky-700 ring-sky-200",
  fully_released: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  closed: "bg-slate-100 text-slate-500 ring-slate-200",
};
/** Bar colour per release stage (summary card). */
export const PO_STAGE_BAR: Record<PoStage, string> = {
  draft: "bg-slate-400", pending_approval: "bg-amber-400", partially_released: "bg-sky-500", fully_released: "bg-emerald-500", closed: "bg-slate-300",
};
/** Not yet fully released (and not closed). */
export const poPendingRelease = (po: PurchaseOrder) => po.release_stage === "draft" || po.release_stage === "pending_approval" || po.release_stage === "partially_released";

/** Cost centers and GLs are typed by hand: compare them trimmed and without case. */
export const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Expense rule (Yash's default until he says otherwise): a PR counts as spent once it is not
 * cancelled and is either Done or has a PO. Its PR value is the amount spent.
 */
export const isExpense = (pr: PurchaseRequest) => pr.pr_status !== "cancelled" && (pr.pr_status === "done" || !!pr.po_no.trim());

/** Budgets are set by Admin, Manager and Network Planner. */
export const canEditBudgets = (me: Profile | null) => canApprove(me);
export function canEditPo(me: Profile | null, po: PurchaseOrder, pr?: PurchaseRequest) {
  return !!me && canContribute(me) && (po.created_by === me.id || canApprove(me) || (!!pr && pr.responsible_id === me.id));
}
export function canDeletePo(me: Profile | null, po: PurchaseOrder) {
  return !!me && canContribute(me) && (po.created_by === me.id || canApprove(me));
}
