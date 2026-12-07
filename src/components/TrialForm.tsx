import { DateInput } from "./DatePicker";
import { useEffect, useState } from "react";
import { format, parseISO } from "date-fns";
import { Plus, Trash2, X } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import { canApprove, canContribute, isIntern } from "../lib/perms";
import { TRIAL_STATUS_LABEL as STATUS_LABEL } from "../lib/trials";
import type { Profile, Trial, TrialCollaborator, TrialFormType, TrialStatus } from "../lib/types";
import { FORM_TYPE_LABEL, formTypesForPlant, isPriForm } from "../lib/trialForms";
import { internsOnLogin, useCurrentIntern } from "../lib/interns";
import { categoryCode } from "../lib/projectCode";
import { Button, Field, Input, Modal, Select, Textarea, cx, useConfirm, useWeekendCheck } from "./ui";
import { PeoplePicker, PersonChip, PersonSelect, ProjectSearchSelect } from "./pickers";
import { useToast } from "./Toast";

/** The form choices for a plant (PRI sheets only for the PRI plant), keeping a form already chosen. */
function FormOptions({ plantName, current }: { plantName?: string; current?: TrialFormType | "" }) {
  const groups = formTypesForPlant(plantName);
  const listed = groups.flatMap((g) => g.types);
  const opts = (types: TrialFormType[]) => types.map((f) => <option key={f} value={f}>{FORM_TYPE_LABEL[f]}</option>);
  return <>
    {current && !listed.includes(current) && <option value={current}>{FORM_TYPE_LABEL[current]}</option>}
    {groups.map((g) => g.group ? <optgroup key={g.group} label={g.group}>{opts(g.types)}</optgroup> : opts(g.types))}
  </>;
}

/** Who can add trials: everyone except Viewers (interns too). */
export const canAddTrial = (me: Profile | null) => canContribute(me) || isIntern(me);

/** Who can change a trial: whoever added it, the person responsible, a collaborator (interns too),
 *  and Network Planners, Managers and Admins. */
export function canEditTrial(me: Profile | null, t: Trial, collabs: TrialCollaborator[]) {
  return !!me && canAddTrial(me) && (t.created_by === me.id || t.owner_id === me.id || canApprove(me)
    || collabs.some((c) => c.trial_id === t.id && c.user_id === me.id));
}

/** A trial inside an MPT, as typed in the form (no id yet) or already saved. */
interface Kid { key: string; id?: string; trial_no?: string; form_type: TrialFormType | ""; mould: string; purpose: string; planned_date: string }
const newKid = (): Kid => ({ key: crypto.randomUUID(), form_type: "", mould: "", purpose: "", planned_date: "" });

export function TrialForm({ trial, addTrial, month, moulds, internNames = [], projectId, onClose, onSaved }: {
  trial: Trial | null;
  /** Open an MPT with a new trial row ready to fill in. */
  addTrial?: boolean;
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
  const editable = trial ? canEditTrial(me, trial, store.trialCollaborators) : canAddTrial(me);
  const currentIntern = useCurrentIntern();
  const today = format(new Date(), "yyyy-MM-dd");
  const [d, setD] = useState({
    request_date: trial?.request_date ?? today,
    planned_date: trial?.planned_date ?? "",
    actual_date: trial?.actual_date ?? "",
    mould: trial?.mould ?? "",
    purpose: trial?.purpose ?? "",
    project_id: trial?.project_id ?? projectId ?? "",
    category_id: trial?.category_id ?? (projectId ? store.projectById.get(projectId)?.category_id ?? "" : ""),
    plant_id: trial?.plant_id ?? "",
    owner_id: trial?.owner_id ?? (me && canAddTrial(me) ? me.id : ""),
    // an intern adding a trial is responsible for it
    intern_name: trial?.intern_name ?? (isIntern(me) ? currentIntern?.name ?? "" : ""),
    status: trial?.status ?? ("planned" as TrialStatus),
    is_mpt: trial?.is_mpt ?? false,
    form_type: (trial?.form_type ?? "") as TrialFormType | "",
  });
  /** The trials inside this MPT: saved ones (read only here) and new ones typed in. */
  const [kids, setKids] = useState<Kid[]>(() => (addTrial ? [newKid()] : []));
  const savedKids = kids.filter((k) => k.id);
  useEffect(() => {
    if (!trial?.is_mpt) return;
    supabase.from("trials").select("id, trial_no, form_type, mould, purpose, planned_date").eq("parent_id", trial.id).order("trial_no")
      .then(({ data }) => setKids((ks) => [...(data ?? []).map((k) => ({ ...k, key: k.id as string, planned_date: (k.planned_date as string | null) ?? "" }) as Kid), ...ks.filter((k) => !k.id)]));
  }, [trial?.id, trial?.is_mpt]);
  const setKid = (key: string, patch: Partial<Kid>) => setKids((ks) => ks.map((k) => (k.key === key ? { ...k, ...patch } : k)));
  /** Collaborators as saved, and as picked in this form (saved with the trial). */
  const savedCollabs = trial ? store.trialCollaborators.filter((c) => c.trial_id === trial.id) : [];
  const [collabs, setCollabs] = useState<{ user_id: string; intern_name: string }[]>(() => savedCollabs.map(({ user_id, intern_name }) => ({ user_id, intern_name })));
  const collabKey = (c: { user_id: string; intern_name: string }) => `${c.user_id}|${c.intern_name}`;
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
  // current interns (plus the name already on this trial, if that intern has since finished)
  const internChoices = [...new Set([...(d.owner_id ? internsOnLogin(store.interns, d.owner_id) : []).map((i) => i.name), ...(d.intern_name ? [d.intern_name] : [])])].sort((a, b) => a.localeCompare(b));
  void internNames;
  const [err, setErr] = useState("");
  const plantName = d.plant_id ? store.plantById.get(d.plant_id)?.name : undefined;
  const set = <K extends keyof typeof d>(k: K, v: (typeof d)[K]) => setD((o) => {
    const n = { ...o, [k]: v };
    // picking a project fills in its category, unless a different one was chosen by hand
    if (k === "project_id") {
      const was = o.project_id ? store.projectById.get(o.project_id)?.category_id ?? "" : "";
      const cat = v ? store.projectById.get(v as string)?.category_id ?? "" : "";
      if (cat && (!o.category_id || o.category_id === was)) n.category_id = cat;
    }
    // the status follows the actual date
    if (k === "actual_date") n.status = v ? (o.status === "planned" || o.status === "in_progress" ? "done" : o.status) : (o.status === "done" ? "planned" : o.status);
    return n;
  });

  async function save() {
    setErr("");
    if (!d.request_date) { setErr("The request date is required."); return; }
    if (d.planned_date && d.planned_date < d.request_date) { setErr("The planned date can't be before the request date."); return; }
    if (d.actual_date && !d.planned_date) { setErr("Add the planned date before the actual date."); return; }
    if (!d.category_id) { setErr("Choose the category. Its letters start the trial number."); return; }
    if (!d.plant_id && store.plants.length && (!trial || !trial.parent_id)) { setErr("Choose the plant this trial is for."); return; }
    if (!d.mould.trim()) { setErr("The product is required."); return; }
    if (!d.purpose.trim()) { setErr("The trial purpose is required."); return; }
    if (ownerIsIntern && !d.intern_name.trim()) { setErr("Which intern is this for? Pick the intern."); return; }
    if (d.status === "done" && !d.actual_date) { setErr("A done trial needs its actual date."); return; }
    if (!trial && !d.is_mpt && !d.form_type) { setErr("Choose the trial form."); return; }
    const priOk = (f: string) => !isPriForm(f) || formTypesForPlant(plantName).some((g) => g.types.includes(f as TrialFormType));
    if (!d.is_mpt && d.form_type && d.form_type !== trial?.form_type && !priOk(d.form_type)) { setErr("The PRI forms are for trials at the PRI plant. Choose the PRI plant, or another form."); return; }
    const added = d.is_mpt ? kids.filter((k) => !k.id) : [];
    for (const [i, k] of added.entries()) {
      const n = savedKids.length + i + 1;
      if (!k.form_type) { setErr(`Choose the trial form for trial ${n} in this MPT.`); return; }
      if (!priOk(k.form_type)) { setErr(`Trial ${n} in this MPT: the PRI forms are for the PRI plant.`); return; }
      if (k.planned_date && k.planned_date < d.request_date) { setErr(`Trial ${n} in this MPT: the planned date can't be before the request date.`); return; }
    }
    setBusy(true);
    try {
      const row = {
        request_date: d.request_date, planned_date: d.planned_date || null, actual_date: d.actual_date || null, mould: d.mould.trim(), purpose: d.purpose.trim(),
        project_id: d.project_id || null, category_id: d.category_id || null, plant_id: d.plant_id || null, owner_id: d.owner_id || null, intern_name: ownerIsIntern ? d.intern_name.trim().replace(/\s+/g, " ") : "", status: d.status,
        is_mpt: d.is_mpt, form_type: d.is_mpt ? "" : d.form_type,
      };
      const r = trial
        ? await supabase.from("trials").update(row).eq("id", trial.id).select("id")
        : await supabase.from("trials").insert(row).select("id");
      if (r.error) throw r.error;
      if (!r.data?.length) throw new Error("You don't have permission to change this trial.");
      const id = r.data[0].id as string;
      // collaborators: remove the ones taken off, add the new ones
      const was = new Set(savedCollabs.map(collabKey)), now = new Set(collabs.map(collabKey));
      for (const c of savedCollabs.filter((c) => !now.has(collabKey(c)))) {
        const x = await supabase.from("trial_collaborators").delete().match({ trial_id: id, user_id: c.user_id, intern_name: c.intern_name });
        if (x.error) throw x.error;
      }
      const toAdd = collabs.filter((c) => !was.has(collabKey(c)));
      if (toAdd.length) {
        const x = await supabase.from("trial_collaborators").insert(toAdd.map((c) => ({ trial_id: id, ...c })));
        if (x.error) throw x.error;
      }
      if (toAdd.length || savedCollabs.length !== collabs.length) store.refresh();
      // the trials inside an MPT share its project, person responsible and request date
      if (trial?.is_mpt && savedKids.length && (trial.project_id !== row.project_id || trial.category_id !== row.category_id || (trial.plant_id ?? null) !== row.plant_id)) {
        await supabase.from("trials").update({ project_id: row.project_id, category_id: row.category_id, plant_id: row.plant_id }).eq("parent_id", id);
      }
      if (added.length) {
        const k = await supabase.from("trials").insert(added.map((k) => ({
          parent_id: id, is_mpt: false, form_type: k.form_type, status: "planned" as TrialStatus,
          mould: k.mould.trim() || row.mould, purpose: k.purpose.trim() || row.purpose,
          request_date: row.request_date, planned_date: k.planned_date || row.planned_date, actual_date: null,
          project_id: row.project_id, category_id: row.category_id, plant_id: row.plant_id, owner_id: row.owner_id, intern_name: row.intern_name,
        })));
        if (k.error) {
          // the MPT itself is saved: keep the form open on it so the trials can be added again
          setErr(`The MPT is saved, but its trials weren't added: ${errorText(k.error)}`);
          onSaved(id);
          return;
        }
      }
      toast.success(added.length ? `${trial ? "MPT saved" : "MPT added"} with ${added.length} new trial${added.length > 1 ? "s" : ""}` : trial ? "Trial saved" : "Trial added");
      const listed = d.planned_date || d.request_date;
      if (month && format(parseISO(listed), "yyyy-MM") !== format(month, "yyyy-MM")) toast.success(`It's listed under ${format(parseISO(listed), "MMMM yyyy")}.`);
      onSaved(id);
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function del() {
    if (!trial) return;
    const ok = await confirm({
      title: trial.is_mpt ? "Delete this MPT?" : "Delete this trial?",
      text: savedKids.length ? `This can't be undone. The ${savedKids.length} trial${savedKids.length > 1 ? "s" : ""} inside it stay, as separate trials.` : "This can't be undone.",
      confirm: "Delete", danger: true,
    });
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
          <Field label="Request date"><DateInput required value={d.request_date} onChange={(e) => setDay("request_date", e.target.value, "The request date")} /></Field>
          <Field label="Planned date (optional)" hint={d.planned_date ? undefined : "Add it later if not known yet"}><DateInput value={d.planned_date} min={d.request_date || undefined} onChange={(e) => setDay("planned_date", e.target.value, "The planned date")} /></Field>
          {trial && <>
            <Field label="Actual trial date" hint={d.actual_date ? undefined : "Fill in after the trial runs"}><DateInput value={d.actual_date} min={d.planned_date || undefined} onChange={(e) => setDay("actual_date", e.target.value, "The trial date")} /></Field>
            <Field label="Status">
              <Select value={d.status} onChange={(e) => set("status", e.target.value as TrialStatus)}>
                {(Object.keys(STATUS_LABEL) as TrialStatus[]).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </Select>
            </Field>
          </>}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Category" hint={trial && d.category_id !== (trial.category_id ?? "") ? `Saving gives ${trial.is_mpt && savedKids.length ? "this MPT and its trials" : "this trial"} a new number in this category.` : trial ? undefined : "Its letters start the trial number, e.g. PN-26-12-01"}>
            <Select required value={d.category_id} onChange={(e) => set("category_id", e.target.value)} disabled={!!trial?.parent_id}
              title={trial?.parent_id ? "A trial inside an MPT has the MPT's category" : undefined}>
              <option value="" disabled>Choose the category…</option>
              {store.categories.map((c) => <option key={c.id} value={c.id}>{categoryCode(c)} · {c.name}</option>)}
            </Select>
          </Field>
          <Field label="Plant" hint={trial?.parent_id ? "The MPT's plant" : !store.plants.length ? "Add plants in the Admin panel" : undefined}>
            <Select required={!!store.plants.length} value={d.plant_id} onChange={(e) => set("plant_id", e.target.value)} disabled={!!trial?.parent_id || !store.plants.length}
              title={trial?.parent_id ? "A trial inside an MPT has the MPT's plant" : undefined}>
              <option value="" disabled={!trial}>{trial && !d.plant_id ? "No plant" : "Choose the plant…"}</option>
              {store.plants.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </Field>
          <Field label="Project (optional)" className="sm:col-span-2">
            <ProjectSearchSelect value={d.project_id} onChange={(v) => set("project_id", v)} disabled={!editable} />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <span className="mb-1.5 block text-[13px] font-medium text-slate-600">Is this a Main Plant Trial (MPT)?</span>
            <div role="radiogroup" aria-label="Is this a Main Plant Trial (MPT)?" className="inline-flex rounded-lg bg-slate-100 p-0.5 ring-1 ring-line">
              {([[false, "No"], [true, "Yes, MPT"]] as const).map(([v, label]) => (
                <button key={label} type="button" role="radio" aria-checked={d.is_mpt === v} onClick={() => set("is_mpt", v)} disabled={v ? !!trial?.parent_id : savedKids.length > 0}
                  title={!v && savedKids.length ? "This MPT has trials inside it" : v && trial?.parent_id ? "A trial inside an MPT can't be an MPT itself" : undefined}
                  className={cx("rounded-md px-3.5 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50", d.is_mpt === v ? "bg-white text-ink shadow-sm ring-1 ring-line" : "text-slate-500 hover:text-ink")}>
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
                <FormOptions plantName={plantName} current={trial?.form_type} />
              </Select>
            </Field>
          )}
        </div>
        {d.is_mpt && (
          <div className="rounded-xl bg-slate-50 p-3 ring-1 ring-line">
            <div className="flex items-center gap-2">
              <span className="flex-1 text-[13px] font-medium text-slate-600">Trials in this MPT{kids.length ? ` · ${kids.length}` : ""}</span>
            </div>
            <p className="mt-0.5 text-xs text-slate-500">Each one is a full trial with its own number, form and signatures. They take this MPT's category, plant, project, person responsible and request date.</p>
            {kids.length > 0 && (
              <ul className="mt-2 space-y-2">
                {kids.map((k, i) => k.id ? (
                  <li key={k.key} className="flex items-center gap-2 rounded-lg bg-white px-3 py-2 text-sm ring-1 ring-line-soft">
                    <span className="font-mono text-xs text-slate-500">{k.trial_no}</span>
                    <span className="min-w-0 flex-1 truncate text-ink">{k.mould || k.purpose}</span>
                    <span className="text-xs text-slate-500">{k.form_type ? FORM_TYPE_LABEL[k.form_type].replace(" (Trial Requisition)", "") : "No form"}</span>
                  </li>
                ) : (
                  <li key={k.key} className="rounded-lg bg-white p-3 ring-1 ring-brand-200">
                    <div className="mb-2 flex items-center gap-2">
                      <span className="flex-1 text-xs font-semibold text-brand-700">New trial {i + 1}</span>
                      <button type="button" onClick={() => setKids((ks) => ks.filter((x) => x.key !== k.key))} aria-label={`Remove new trial ${i + 1}`} className="text-slate-400 hover:text-red-600"><X className="size-4" /></button>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <Select aria-label={`Trial form for trial ${i + 1}`} required value={k.form_type} onChange={(e) => setKid(k.key, { form_type: e.target.value as TrialFormType | "" })}>
                        <option value="" disabled>Choose the form…</option>
                        <FormOptions plantName={plantName} />
                      </Select>
                      <DateInput aria-label={`Planned date for trial ${i + 1}`} title="Planned date (optional, else the MPT's)" value={k.planned_date} min={d.request_date || undefined}
                        onChange={async (e) => { const v = e.target.value; if (await weekendOk(v, "The planned date")) setKid(k.key, { planned_date: v }); }} />
                      <Input list="trial-moulds" aria-label={`Product for trial ${i + 1}`} value={k.mould} onChange={(e) => setKid(k.key, { mould: e.target.value })} placeholder={d.mould ? `Product (else ${d.mould})` : "Product (else the MPT's)"} />
                      <Input aria-label={`Purpose for trial ${i + 1}`} value={k.purpose} onChange={(e) => setKid(k.key, { purpose: e.target.value })} placeholder="Purpose (else the MPT's)" />
                    </div>
                  </li>
                ))}
              </ul>
            )}
            {editable && (
              <button type="button" onClick={() => setKids((ks) => [...ks, newKid()])}
                className="mt-2 flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-semibold text-cta hover:bg-white hover:text-cta-hover">
                <Plus className="size-4" /> Add trial
              </button>
            )}
          </div>
        )}
        <div>
          <Field label="Product">
            <Input list="trial-moulds" required value={d.mould} onChange={(e) => set("mould", e.target.value)} placeholder="Which product is being trialled?" />
            <datalist id="trial-moulds">{productList.map((m) => <option key={m} value={m} />)}</datalist>
          </Field>
        </div>
        <Field label="Trial purpose"><Textarea required value={d.purpose} onChange={(e) => set("purpose", e.target.value)} placeholder="What is this trial checking?" className="min-h-16" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Responsible"><PersonSelect value={d.owner_id || null} onChange={(v) => set("owner_id", v ?? "")} placeholder="No one yet" /></Field>
          {ownerIsIntern && <Field label="Which intern is this for?">
            <Select required value={d.intern_name} onChange={(e) => set("intern_name", e.target.value)}>
              <option value="">{internChoices.length ? "Pick the intern" : "No interns yet. Add them under My account."}</option>
              {internChoices.map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
          </Field>}
        </div>
        <Field label="Collaborators (optional)" hint="They can edit the trial, fill in its form and complete it, and get its reminders too.">
          <div className="flex min-h-9 flex-wrap items-center gap-1.5">
            {collabs.map((c) => (
              <PersonChip key={collabKey(c)} person={store.profileById.get(c.user_id)} internName={c.intern_name}
                onRemove={editable ? () => setCollabs((cs) => cs.filter((x) => collabKey(x) !== collabKey(c))) : undefined} />
            ))}
            {editable && (
              <PeoplePicker selected={collabs.map((c) => c.user_id)} exclude={d.owner_id ? [d.owner_id] : []} selectedInterns={collabs}
                onToggle={(uid, on) => setCollabs((cs) => on ? [...cs, { user_id: uid, intern_name: "" }] : cs.filter((x) => x.user_id !== uid))}
                onToggleIntern={(uid, name, on) => setCollabs((cs) => on
                  ? [...cs.filter((x) => !(x.user_id === uid && !x.intern_name)), { user_id: uid, intern_name: name }]
                  : cs.filter((x) => !(x.user_id === uid && x.intern_name === name)))} />
            )}
            {!editable && collabs.length === 0 && <span className="text-sm text-slate-400">None</span>}
          </div>
        </Field>
        {!trial && <p className="text-xs text-slate-500">Open the trial after adding it to fill in its form. After it runs, mark it complete and add documents and feedback.</p>}
      </fieldset>
      {!editable && trial && <p className="mt-3 text-xs text-slate-500">Only the person who added this trial, the person responsible, its collaborators, and Network Planners, Managers and Admins can change it.</p>}
      {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
    </Modal>
  );
}
