import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { Trash2 } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import { canApprove, canContribute } from "../lib/perms";
import { TRIAL_STATUS_LABEL as STATUS_LABEL } from "../lib/trials";
import type { Profile, Trial, TrialFormType, TrialStatus } from "../lib/types";
import { FORM_TYPES, FORM_TYPE_LABEL } from "../lib/trialForms";
import { Button, Field, Input, Modal, Select, Textarea, cx, useConfirm, useWeekendCheck } from "./ui";
import { PersonSelect, ProjectSearchSelect } from "./pickers";
import { useToast } from "./Toast";

export function canEditTrial(me: Profile | null, t: Trial) {
  return !!me && canContribute(me) && (t.created_by === me.id || t.owner_id === me.id || canApprove(me));
}

export function TrialForm({ trial, month, moulds, internNames = [], projectId, onClose, onSaved }: {
  trial: Trial | null;
  /** The month on screen, to say when a saved trial is listed under another month. */
  month?: Date;
  /** Products used before, as suggestions (loaded here when not given). */
  moulds?: string[];
  internNames?: string[];
  /** Project for a new trial. */
  projectId?: string;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const store = useStore();
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const editable = trial ? canEditTrial(me, trial) : canContribute(me);
  const today = format(new Date(), "yyyy-MM-dd");
  const [d, setD] = useState({
    request_date: trial?.request_date ?? today,
    planned_date: trial?.planned_date ?? "",
    actual_date: trial?.actual_date ?? "",
    mould: trial?.mould ?? "",
    purpose: trial?.purpose ?? "",
    project_id: trial?.project_id ?? projectId ?? "",
    owner_id: trial?.owner_id ?? (me && canContribute(me) ? me.id : ""),
    intern_name: trial?.intern_name ?? "",
    status: trial?.status ?? ("planned" as TrialStatus),
    is_mpt: trial?.is_mpt ?? false,
    form_type: (trial?.form_type ?? "") as TrialFormType | "",
  });
  const [busy, setBusy] = useState(false);
  const [loadedMoulds, setLoadedMoulds] = useState<string[]>([]);
  useEffect(() => {
    if (moulds) return;
    supabase.from("trials").select("mould").neq("mould", "").limit(1000)
      .then(({ data }) => setLoadedMoulds([...new Set((data ?? []).map((r) => r.mould as string))].sort((a, b) => a.localeCompare(b))));
  }, [moulds]);
  const productList = moulds ?? loadedMoulds;
  const weekendOk = useWeekendCheck();
  const setDay = async (k: "request_date" | "planned_date" | "actual_date", v: string, what: string) => { if (await weekendOk(v, what)) set(k, v); };
  const ownerIsIntern = !!d.owner_id && store.profileById.get(d.owner_id)?.role === "intern";
  // names used before on tasks and trials, as suggestions
  const pastInterns = [...new Set([...store.tasks.map((t) => t.intern_name), ...internNames].filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const [err, setErr] = useState("");
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD((o) => {
    const n = { ...o, [k]: v };
    // the status follows the actual date
    if (k === "actual_date") n.status = v ? (o.status === "planned" ? "done" : o.status) : (o.status === "done" ? "planned" : o.status);
    return n;
  });

  async function save() {
    setErr("");
    if (!d.request_date) { setErr("The request date is required."); return; }
    if (d.planned_date && d.planned_date < d.request_date) { setErr("The planned date can't be before the request date."); return; }
    if (d.actual_date && !d.planned_date) { setErr("Add the planned date before the actual date."); return; }
    if (!d.mould.trim()) { setErr("The product is required."); return; }
    if (!d.purpose.trim()) { setErr("The trial purpose is required."); return; }
    if (ownerIsIntern && !d.intern_name.trim()) { setErr("Which intern is this for? Type the intern's name."); return; }
    if (d.status === "done" && !d.actual_date) { setErr("A done trial needs its actual date."); return; }
    if (!trial && !d.is_mpt && !d.form_type) { setErr("Choose the trial form: Injection Moulding, Blow Moulding, Foiling, Screen Printing or General."); return; }
    setBusy(true);
    try {
      const row = {
        request_date: d.request_date, planned_date: d.planned_date || null, actual_date: d.actual_date || null, mould: d.mould.trim(), purpose: d.purpose.trim(),
        project_id: d.project_id || null, owner_id: d.owner_id || null, intern_name: ownerIsIntern ? d.intern_name.trim().replace(/\s+/g, " ") : "", status: d.status,
        is_mpt: d.is_mpt, form_type: d.is_mpt ? "" : d.form_type,
      };
      const r = trial
        ? await supabase.from("trials").update(row).eq("id", trial.id).select("id")
        : await supabase.from("trials").insert(row).select("id");
      if (r.error) throw r.error;
      if (!r.data?.length) throw new Error("You don't have permission to change this trial.");
      toast.success(trial ? "Trial saved" : "Trial added");
      const listed = d.planned_date || d.request_date;
      if (month && format(parseISO(listed), "yyyy-MM") !== format(month, "yyyy-MM")) toast.success(`It's listed under ${format(parseISO(listed), "MMMM yyyy")}.`);
      onSaved(r.data[0].id as string);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function del() {
    if (!trial) return;
    const ok = await confirm({ title: "Delete this trial?", text: "This can't be undone.", confirm: "Delete", danger: true });
    if (!ok) return;
    const r = await supabase.from("trials").delete().eq("id", trial.id).select("id");
    if (r.error || !r.data?.length) { toast.error(r.error ? errorText(r.error) : "You don't have permission to delete this trial."); return; }
    toast.success("Trial deleted");
    onSaved(trial.id);
  }

  const canDelete = !!trial && !!me && (trial.created_by === me.id || canApprove(me));

  return (
    <Modal open onClose={onClose} title={trial ? (editable ? "Edit trial" : "Trial") : "New trial"} wide
      footer={<>
        {canDelete && <Button variant="ghost" className="mr-auto text-red-600 hover:bg-red-50" icon={<Trash2 className="size-4" />} onClick={del}>Delete</Button>}
        <Button onClick={onClose}>{editable ? "Cancel" : "Close"}</Button>
        {editable && <Button variant="primary" loading={busy} onClick={save}>{trial ? "Save" : "Add trial"}</Button>}
      </>}>
      <fieldset disabled={!editable} className="space-y-4">
        <div className={cx("grid gap-4", trial ? "sm:grid-cols-2 lg:grid-cols-4" : "sm:grid-cols-2")}>
          <Field label="Request date"><Input type="date" required value={d.request_date} onChange={(e) => setDay("request_date", e.target.value, "The request date")} /></Field>
          <Field label="Planned date (optional)" hint={d.planned_date ? undefined : "Add it later if not known yet"}><Input type="date" value={d.planned_date} min={d.request_date || undefined} onChange={(e) => setDay("planned_date", e.target.value, "The planned date")} /></Field>
          {trial && <>
            <Field label="Actual trial date" hint={d.actual_date ? undefined : "Fill in after the trial runs"}><Input type="date" value={d.actual_date} min={d.planned_date || undefined} onChange={(e) => setDay("actual_date", e.target.value, "The trial date")} /></Field>
            <Field label="Status">
              <Select value={d.status} onChange={(e) => set("status", e.target.value as TrialStatus)}>
                {(Object.keys(STATUS_LABEL) as TrialStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </Select>
            </Field>
          </>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <span className="mb-1.5 block text-[13px] font-medium text-slate-600">Is this a Main Plant Trial (MPT)?</span>
            <div role="radiogroup" aria-label="Is this a Main Plant Trial (MPT)?" className="inline-flex rounded-lg bg-slate-100 p-0.5 ring-1 ring-line">
              {([[false, "No"], [true, "Yes, MPT"]] as const).map(([v, label]) => (
                <button key={label} type="button" role="radio" aria-checked={d.is_mpt === v} onClick={() => set("is_mpt", v)}
                  className={cx("rounded-md px-3.5 py-1.5 text-sm font-medium", d.is_mpt === v ? "bg-white text-ink shadow-sm ring-1 ring-line" : "text-slate-500 hover:text-ink")}>
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-1.5 text-xs text-slate-500">{d.is_mpt ? "It gets the MPT cover sheet: plant, objective, process steps, observations, actions and outcome." : "A trial on one process, with that process's trial form."}</p>
          </div>
          {!d.is_mpt && (
            <Field label="Trial form" hint={trial?.form_type && d.form_type !== trial.form_type ? "Values already typed for the other form are kept, but only this form's fields show." : undefined}>
              <Select required={!trial} value={d.form_type} onChange={(e) => set("form_type", e.target.value as TrialFormType | "")}>
                <option value="" disabled={!trial}>{trial ? "No form" : "Choose the form…"}</option>
                {FORM_TYPES.map((f) => <option key={f} value={f}>{FORM_TYPE_LABEL[f]}</option>)}
              </Select>
            </Field>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Product">
            <Input list="trial-moulds" required value={d.mould} onChange={(e) => set("mould", e.target.value)} placeholder="Which product is being trialled?" />
            <datalist id="trial-moulds">{productList.map((m) => <option key={m} value={m} />)}</datalist>
          </Field>
          <Field label="Project (optional)">
            <ProjectSearchSelect value={d.project_id} onChange={(v) => set("project_id", v)} disabled={!editable} />
          </Field>
        </div>
        <Field label="Trial purpose"><Textarea required value={d.purpose} onChange={(e) => set("purpose", e.target.value)} placeholder="What is this trial checking?" className="min-h-16" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Responsible"><PersonSelect value={d.owner_id || null} onChange={(v) => set("owner_id", v ?? "")} placeholder="No one yet" /></Field>
          {ownerIsIntern && <Field label="Which intern is this for?">
            <Input list="trial-interns" required autoFocus={!trial} value={d.intern_name} maxLength={60} onChange={(e) => set("intern_name", e.target.value)} placeholder="Intern's name" />
            <datalist id="trial-interns">{pastInterns.map((n) => <option key={n} value={n} />)}</datalist>
          </Field>}
        </div>
        {!trial && <p className="text-xs text-slate-500">Open the trial after adding it to fill in its form. After it runs, mark it complete and add documents and feedback.</p>}
      </fieldset>
      {!editable && trial && <p className="mt-3 text-xs text-slate-500">Only the person who added this trial, the person responsible, and Project Coordinators, Managers and Admins can change it.</p>}
      {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
    </Modal>
  );
}
