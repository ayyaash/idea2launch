import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { format } from "date-fns";
import {
  ArrowLeft, CheckCircle2, ChevronRight, Circle, ClipboardList, Layers, ExternalLink, FlaskConical, Link2, ListTree, Lock, MessageSquare, Pencil, Plus, X,
} from "lucide-react";
import { useStore, taskHref } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import { canApprove, canContribute } from "../lib/perms";
import { fmtDate, timeAgo } from "../lib/format";
import { TRIAL_RESULT_LABEL, TRIAL_STATUS_LABEL, TRIAL_STATUS_STYLE, linkLabel, trialName } from "../lib/trials";
import type { Trial, TrialLink, TrialNote, TrialResult } from "../lib/types";
import { Avatar, Button, IconButton, Input, Select, Spinner, Textarea, cx, useConfirm } from "./ui";
import { TrialForm, canEditTrial } from "./TrialForm";
import { TrialStatusMenu } from "./TrialStatusMenu";
import { PersonChip } from "./pickers";
import { TrialSheet, canFillTrialForm } from "./TrialSheet";
import { formProgress, formTitle, mayISign, trialFormKind, type Signoff } from "../lib/trialForms";
import { useToast } from "./Toast";

/**
 * A trial's detail panel: everything about the trial at a glance, a running feedback log,
 * document links, the result, and a button to mark it complete. "Edit" opens the trial form.
 */
export function TrialDetail({ trialId: startId, onClose, onChanged, month, moulds, internNames }: {
  trialId: string;
  onClose: () => void;
  /** Called after anything about the trial changes (or it is deleted), so lists can reload. */
  onChanged?: () => void;
  month?: Date;
  moulds?: string[];
  internNames?: string[];
}) {
  const store = useStore();
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  /** The trial showing: starts as the one opened; an MPT's trials (and a trial's MPT) open in place. */
  const [trialId, setTrialId] = useState(startId);
  const [trial, setTrial] = useState<Trial | null | undefined>(undefined);
  const [kids, setKids] = useState<Trial[]>([]);
  const [parent, setParent] = useState<Pick<Trial, "id" | "trial_no" | "mould" | "purpose"> | null>(null);
  const [notes, setNotes] = useState<TrialNote[]>([]);
  const [links, setLinks] = useState<TrialLink[]>([]);
  const [editing, setEditing] = useState<false | true | "add">(false);
  const [sheet, setSheet] = useState(false);
  // R&D parts of the form this person is asked to sign in the app
  const [toSign, setToSign] = useState<string[]>([]);
  useEffect(() => {
    if (sheet) return;
    let live = true;
    supabase.from("trial_signoffs").select("id, slot_label, final, in_app, signer_id, signed_at").eq("trial_id", trialId).is("signed_at", null)
      .then(({ data }) => {
        if (!live) return;
        const open = (data ?? []) as Signoff[];
        const deptsLeft = open.some((s) => !s.final);
        setToSign(open.filter((s) => mayISign(s, me) && !(s.final && deptsLeft)).map((s) => s.slot_label));
      });
    return () => { live = false; };
  }, [trialId, sheet, me]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [t, n, l] = await Promise.all([
      supabase.from("trials").select("*").eq("id", trialId).maybeSingle(),
      supabase.from("trial_notes").select("*").eq("trial_id", trialId).order("created_at"),
      supabase.from("trial_links").select("*").eq("trial_id", trialId).order("created_at"),
    ]);
    const tr = (t.data as Trial | null) ?? null;
    const [k, pa] = await Promise.all([
      tr?.is_mpt ? supabase.from("trials").select("*").eq("parent_id", tr.id).order("trial_no") : Promise.resolve({ data: [] }),
      tr?.parent_id ? supabase.from("trials").select("id, trial_no, mould, purpose").eq("id", tr.parent_id).maybeSingle() : Promise.resolve({ data: null }),
    ]);
    setKids((k.data ?? []) as Trial[]);
    setParent((pa.data as Trial | null) ?? null);
    setTrial(tr);
    setNotes((n.data ?? []) as TrialNote[]);
    setLinks((l.data ?? []) as TrialLink[]);
  }, [trialId]);
  useEffect(() => { load(); }, [load]);

  const changed = useCallback(async () => { await load(); onChanged?.(); }, [load, onChanged]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // leave Escape to a dialog opened on top (the edit form, a confirm)
      if (e.key === "Escape" && !editing && !sheet && document.querySelectorAll("[role=dialog][aria-modal=true]").length <= 1) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, editing, sheet]);

  const go = (id: string) => { setTrial(undefined); setTrialId(id); };
  if (trial === undefined) return <Shell onClose={onClose}><Spinner /></Shell>;
  if (trial === null) {
    return <Shell onClose={onClose}><div className="p-8 text-center text-sm text-slate-500">This trial no longer exists.</div></Shell>;
  }

  const collabs = store.trialCollaborators.filter((c) => c.trial_id === trial.id);
  const editable = canEditTrial(me, trial, store.trialCollaborators);
  // members, and anyone on the trial (interns too), add feedback and links
  const canAdd = canContribute(me) || editable;
  const canRemove = (by: string | null) => !!me && (by === me.id || canApprove(me));
  const done = trial.status === "done";
  const project = trial.project_id ? store.projectById.get(trial.project_id) : undefined;
  const owner = trial.owner_id ? store.profileById.get(trial.owner_id) : undefined;
  const creator = trial.created_by ? store.profileById.get(trial.created_by) : undefined;
  const taskLinks = store.taskTrials.filter((l) => l.trial_id === trial.id);
  const late = !!trial.actual_date && !!trial.planned_date && trial.actual_date > trial.planned_date;
  const overdue = trial.status === "planned" && !!trial.planned_date && trial.planned_date < format(new Date(), "yyyy-MM-dd");

  async function update(row: Partial<Trial>, success?: string) {
    setBusy(true);
    const r = await supabase.from("trials").update(row).eq("id", trialId).select("id");
    setBusy(false);
    if (r.error || !r.data?.length) { toast.error(r.error ? errorText(r.error) : "You don't have permission to change this trial."); return false; }
    if (success) toast.success(success);
    await changed();
    return true;
  }

  async function toggleComplete() {
    if (!trial) return;
    if (done) {
      const ok = await confirm({ title: "Reopen this trial?", text: "It goes back to Planned and its actual trial date is cleared.", confirm: "Reopen" });
      if (ok) await update({ status: "planned", actual_date: null }, "Trial reopened");
      return;
    }
    const today = format(new Date(), "yyyy-MM-dd");
    const actual = trial.actual_date ?? today;
    await update({ status: "done", actual_date: actual, planned_date: trial.planned_date ?? actual },
      taskLinks.some((l) => l.kind === "predecessor") ? "Trial completed. Tasks waiting on it can start now."
        : trial.is_mpt && kids.some((k) => k.status !== "done") ? `MPT completed. ${kids.filter((k) => k.status !== "done").length} of its trials are still open.` : "Trial completed");
  }

  async function addNote(body: string) {
    const { error } = await supabase.from("trial_notes").insert({ trial_id: trialId, author_id: me!.id, body });
    if (error) { toast.error(errorText(error)); return false; }
    await changed();
    return true;
  }
  async function removeNote(n: TrialNote) {
    if (!(await confirm({ title: "Delete this feedback?", confirm: "Delete", danger: true }))) return;
    const r = await supabase.from("trial_notes").delete().eq("id", n.id).select("id");
    if (r.error || !r.data?.length) toast.error(r.error ? errorText(r.error) : "You can only delete your own feedback."); else await changed();
  }
  async function addLink(url: string, label: string) {
    const { error } = await supabase.from("trial_links").insert({ trial_id: trialId, url, label, added_by: me!.id });
    if (error) { toast.error(errorText(error)); return false; }
    await changed();
    return true;
  }
  async function removeLink(l: TrialLink) {
    if (!(await confirm({ title: "Remove this link?", text: "Only the link is removed, not the document.", confirm: "Remove", danger: true }))) return;
    const r = await supabase.from("trial_links").delete().eq("id", l.id).select("id");
    if (r.error || !r.data?.length) toast.error(r.error ? errorText(r.error) : "You can only remove links you added."); else await changed();
  }

  const docCount = links.length + (trial.doc_url ? 1 : 0);
  const noteCount = notes.length + (trial.feedback ? 1 : 0);

  return (
    <Shell onClose={onClose}>
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-line-soft px-4">
        <Button size="sm" variant="secondary" disabled={!editable} loading={busy}
          title={editable ? undefined : "Only the person who added this trial, the person responsible, its collaborators, and Network Planners, Managers and Admins can complete it"}
          icon={done ? <CheckCircle2 className="size-4 text-emerald-600" /> : <Circle className="size-4 text-slate-400" />}
          onClick={toggleComplete}>
          {done ? "Completed" : "Mark complete"}
        </Button>
        <div className="flex-1" />
        {editable && <Button size="sm" variant="secondary" icon={<Pencil className="size-3.5" />} onClick={() => setEditing(true)}>Edit</Button>}
        <IconButton label="Close" onClick={onClose}><X className="size-5" /></IconButton>
      </div>

      <div className="flex-1 overflow-y-auto px-5 pt-4 pb-8 scroll-thin sm:px-6">
        {parent && (
          <button type="button" onClick={() => go(parent.id)} className="mb-2 flex max-w-full items-center gap-1.5 rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 ring-1 ring-brand-100 hover:bg-brand-100">
            <ArrowLeft className="size-3.5 shrink-0" /><Layers className="size-3.5 shrink-0" />
            <span className="truncate">Part of MPT <span className="font-mono">{parent.trial_no}</span> · {trialName(parent)}</span>
          </button>
        )}
        <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          <span className="inline-flex items-center gap-1 font-medium text-brand-600"><FlaskConical className="size-3.5" /> {trial.is_mpt ? "Main Plant Trial (MPT)" : "R&D trial"}</span>
          {trial.trial_no && <><span aria-hidden>·</span><span className="font-mono font-medium text-ink">{trial.trial_no}</span></>}
          {project && <>
            <span aria-hidden>·</span>
            <Link to={`/projects/${project.id}`} onClick={onClose} className="font-medium hover:text-navy-700">
              <span className="font-mono">{project.code}</span> · {project.name}
            </Link>
          </>}
        </div>
        <h2 className={cx("text-xl leading-snug font-semibold tracking-tight text-ink", done && "text-slate-500")}>{trialName(trial)}</h2>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {editable
            ? <TrialStatusMenu t={trial} onSaved={changed} />
            : <span className={cx("inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ring-1", TRIAL_STATUS_STYLE[trial.status])}>{TRIAL_STATUS_LABEL[trial.status]}</span>}
          {overdue && <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-red-200">Not run yet</span>}
          {late && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">Ran late</span>}
        </div>

        {trial.purpose && <p className="mt-3 text-sm whitespace-pre-wrap text-slate-700">{trial.purpose}</p>}

        <FormCard trial={trial} canFill={canFillTrialForm(me, trial, store.trialCollaborators)} canEdit={editable} toSign={toSign} onOpen={() => setSheet(true)} onChoose={() => setEditing(true)} />

        {trial.is_mpt && (
          <Section title={`Trials in this MPT${kids.length ? ` · ${kids.filter((k) => k.status === "done").length} of ${kids.length} done` : ""}`} icon={<Layers className="size-4" />}>
            {kids.length > 0 ? (
              <ul className="mb-2 divide-y divide-line-soft rounded-xl ring-1 ring-line">
                {kids.map((k) => (
                  <li key={k.id}>
                    <button type="button" onClick={() => go(k.id)} className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-slate-50">
                      {k.status === "done" ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : <Circle className="size-4 shrink-0 text-slate-300" />}
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-ink"><span className="mr-1.5 font-mono text-xs font-normal text-slate-500">{k.trial_no}</span>{trialName(k)}</span>
                        <span className="block truncate text-xs text-slate-500">{formTitle(k) || "No form"}{k.planned_date ? ` · planned ${fmtDate(k.planned_date, "d MMM")}` : ""}</span>
                      </span>
                      <span className={cx("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1", TRIAL_STATUS_STYLE[k.status])}>{TRIAL_STATUS_LABEL[k.status]}</span>
                      <ChevronRight className="size-4 shrink-0 text-slate-400" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : !editable && <p className="text-sm text-slate-400">No trials added yet.</p>}
            {editable && (
              <button onClick={() => setEditing("add")} className="flex items-center gap-1.5 text-sm font-semibold text-cta hover:text-cta-hover">
                <Plus className="size-4" /> Add trial
              </button>
            )}
          </Section>
        )}

        <dl className="mt-4 grid grid-cols-[112px_1fr] items-center gap-x-2 gap-y-2.5 text-sm [&>dt]:text-[13px] [&>dt]:text-slate-500">
          <dt>Responsible</dt>
          <dd className="flex min-w-0 items-center gap-1.5 text-slate-800">
            {owner ? <><Avatar person={owner} size={22} /><span className="truncate">{trial.intern_name ? `${trial.intern_name} (${owner.full_name})` : owner.full_name}</span></>
              : <span className="text-slate-400">No one yet</span>}
          </dd>
          {collabs.length > 0 && <>
            <dt className="self-start pt-1">Collaborators</dt>
            <dd className="flex min-w-0 flex-wrap gap-1.5">
              {collabs.map((c) => <PersonChip key={c.user_id + "|" + c.intern_name} person={store.profileById.get(c.user_id)} internName={c.intern_name} />)}
            </dd>
          </>}
          <dt>Plant</dt>
          <dd className="text-slate-800">{trial.plant_id && store.plantById.get(trial.plant_id) ? store.plantById.get(trial.plant_id)!.name : <span className="text-slate-400">Not set</span>}</dd>
          <dt>Requested</dt>
          <dd className="text-slate-800">{fmtDate(trial.request_date)}</dd>
          <dt>Planned</dt>
          <dd className="text-slate-800">{trial.planned_date ? fmtDate(trial.planned_date) : <span className="text-slate-400">Not set</span>}</dd>
          <dt>Actual</dt>
          <dd className="text-slate-800">{trial.actual_date ? fmtDate(trial.actual_date) : <span className="text-slate-400">Not run yet</span>}</dd>
          <dt>Result</dt>
          <dd>
            <Select aria-label="Result" value={trial.result ?? ""} disabled={!editable || busy} className="field-quiet max-w-60"
              onChange={(e) => update({ result: e.target.value as TrialResult }, "Result saved")}>
              <option value="">Not set</option>
              {(Object.keys(TRIAL_RESULT_LABEL) as Exclude<TrialResult, "">[]).map((r) => <option key={r} value={r}>{TRIAL_RESULT_LABEL[r]}</option>)}
            </Select>
          </dd>
          {taskLinks.length > 0 && <>
            <dt className="self-start pt-0.5">Linked tasks</dt>
            <dd className="min-w-0 space-y-1">
              {taskLinks.map((l) => {
                const task = store.taskById.get(l.task_id);
                if (!task) return null;
                return (
                  <Link key={l.task_id} to={taskHref(task)} onClick={onClose}
                    className="flex min-w-0 items-center gap-1.5 text-slate-700 hover:text-brand-600">
                    {l.kind === "predecessor" ? <Lock className="size-3.5 shrink-0 text-slate-400" /> : <ListTree className="size-3.5 shrink-0 text-slate-400" />}
                    <span className="truncate"><span className="text-slate-500">{l.kind === "predecessor" ? "Must finish before" : "Subtask of"}</span> {task.title}</span>
                  </Link>
                );
              })}
            </dd>
          </>}
        </dl>

        {/* documents */}
        <Section title={`Documents${docCount ? ` · ${docCount}` : ""}`} icon={<Link2 className="size-4" />}>
          {docCount > 0 && (
            <ul className="mb-2 divide-y divide-line-soft rounded-xl ring-1 ring-line">
              {trial.doc_url && (
                <DocRow url={trial.doc_url} label="" meta="From the trial form"
                  onRemove={editable ? async () => {
                    if (await confirm({ title: "Remove this link?", text: "Only the link is removed, not the document.", confirm: "Remove", danger: true })) await update({ doc_url: "" }, "Link removed");
                  } : undefined} />
              )}
              {links.map((l) => {
                const by = l.added_by ? store.profileById.get(l.added_by) : undefined;
                return <DocRow key={l.id} url={l.url} label={l.label} meta={`${by?.full_name ?? "Someone"} · ${timeAgo(l.created_at)}`}
                  onRemove={canRemove(l.added_by) ? () => removeLink(l) : undefined} />;
              })}
            </ul>
          )}
          {canAdd ? <LinkBox onAdd={addLink} /> : docCount === 0 && <p className="text-sm text-slate-400">No documents yet.</p>}
        </Section>

        {/* feedback */}
        <Section title={`Feedback${noteCount ? ` · ${noteCount}` : ""}`} icon={<MessageSquare className="size-4" />}>
          <ul className="space-y-3">
            {trial.feedback && (
              <li className="group flex gap-2.5">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-500"><FlaskConical className="size-3.5" /></span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="text-sm font-medium">From the trial form</span>
                    {editable && (
                      <button className="ml-auto text-xs text-slate-400 hover:text-red-600 sm:opacity-0 sm:group-hover:opacity-100"
                        onClick={async () => { if (await confirm({ title: "Delete this feedback?", confirm: "Delete", danger: true })) await update({ feedback: "" }, "Feedback deleted"); }}>Delete</button>
                    )}
                  </div>
                  <p className="text-sm whitespace-pre-wrap text-slate-700">{trial.feedback}</p>
                </div>
              </li>
            )}
            {notes.map((n) => {
              const author = n.author_id ? store.profileById.get(n.author_id) : undefined;
              return (
                <li key={n.id} className="group flex gap-2.5">
                  <Avatar person={author} size={28} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className="text-sm font-medium">{author?.full_name ?? "Former member"}</span>
                      <span className="text-xs text-slate-400" title={new Date(n.created_at).toLocaleString()}>{timeAgo(n.created_at)}</span>
                      {canRemove(n.author_id) && (
                        <button className="ml-auto text-xs text-slate-400 hover:text-red-600 sm:opacity-0 sm:group-hover:opacity-100" onClick={() => removeNote(n)}>Delete</button>
                      )}
                    </div>
                    <p className="text-sm whitespace-pre-wrap text-slate-700">{n.body}</p>
                  </div>
                </li>
              );
            })}
          </ul>
          {canAdd ? <NoteBox onPost={addNote} /> : noteCount === 0 && <p className="text-sm text-slate-400">No feedback yet.</p>}
        </Section>

        <p className="mt-6 text-xs text-slate-400">
          Added {timeAgo(trial.created_at)}{creator ? ` by ${creator.full_name}` : ""}
        </p>
      </div>

      {sheet && <TrialSheet trial={trial} onClose={() => setSheet(false)} onSaved={changed} />}
      {editing && (
        <TrialForm trial={trial} addTrial={editing === "add"} month={month} moulds={moulds} internNames={internNames} onClose={() => setEditing(false)}
          onSaved={async () => {
            setEditing(false);
            // deleted from the form: close the panel too
            const { data } = await supabase.from("trials").select("id").eq("id", trialId).maybeSingle();
            onChanged?.();
            if (!data) onClose(); else await load();
          }} />
      )}
    </Shell>
  );
}

/** The trial's digital form: which one, how much is filled in, and a button to open it. */
function FormCard({ trial, canFill, canEdit, toSign, onOpen, onChoose }: { trial: Trial; canFill: boolean; canEdit: boolean; toSign: string[]; onOpen: () => void; onChoose: () => void }) {
  const kind = trialFormKind(trial);
  if (!kind) {
    if (!canEdit) return null;
    return (
      <button onClick={onChoose} className="mt-4 flex w-full items-center gap-3 rounded-xl border border-dashed border-slate-300 px-4 py-3 text-left hover:border-brand-400">
        <ClipboardList className="size-5 shrink-0 text-slate-400" />
        <span className="min-w-0 flex-1 text-sm"><span className="font-medium text-ink">No trial form yet</span><span className="block text-xs text-slate-500">Choose MPT or a form type (Injection, Blow, Foiling, Screen Printing, General) to fill it in here.</span></span>
      </button>
    );
  }
  const p = formProgress(trial);
  const pct = p && p.total ? Math.round((p.filled / p.total) * 100) : 0;
  return (
    <div className="mt-4 flex items-center gap-3 rounded-xl bg-brand-50/60 px-4 py-3 ring-1 ring-brand-100">
      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-white text-brand-600 ring-1 ring-brand-100"><ClipboardList className="size-5" /></span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-ink">{kind === "mpt" ? "MPT cover sheet" : `Trial form · ${formTitle(trial)}`}</p>
        {p && (
          <div className="mt-1 flex items-center gap-2">
            <span className="h-1.5 w-24 overflow-hidden rounded-full bg-white ring-1 ring-brand-100"><span className="block h-full rounded-full bg-brand-500" style={{ width: `${pct}%` }} /></span>
            <span className="text-xs text-slate-500">{p.filled ? `${p.filled} of ${p.total} filled in` : "Not started"}</span>
          </div>
        )}
        {toSign.length > 0 && <p className="mt-1 text-xs font-semibold text-cta">Waiting for your signature as {toSign.join(", ")}</p>}
      </div>
      <Button size="sm" variant={toSign.length || (canFill && p && p.filled < p.total) ? "primary" : "secondary"} onClick={onOpen}>
        {toSign.length ? "Open to sign" : canFill ? (p?.filled ? "Open form" : "Fill in form") : "View form"}
      </Button>
    </div>
  );
}

function Shell({ children, onClose }: { children: React.ReactNode; onClose: () => void }) {
  return (
    <>
      {/* data-keep-panel: a click here mustn't close a task panel underneath */}
      <div data-keep-panel className="anim-fade fixed inset-0 z-[55] bg-scrim/30" onClick={onClose} />
      <section role="dialog" aria-modal="true" aria-label="Trial details"
        className="anim-slide fixed inset-y-0 right-0 z-[56] flex w-full flex-col bg-white shadow-pop ring-1 ring-line md:w-[560px]">
        {children}
      </section>
    </>
  );
}

function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mt-6">
      <h3 className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-500">{icon}{title}</h3>
      {children}
    </section>
  );
}

function DocRow({ url, label, meta, onRemove }: { url: string; label: string; meta: string; onRemove?: () => void }) {
  return (
    <li className="flex items-center gap-2.5 px-3 py-2">
      <ExternalLink className="size-4 shrink-0 text-brand-600" />
      <a href={url} target="_blank" rel="noopener noreferrer" className="min-w-0 flex-1" title={url}>
        <span className="block truncate text-sm font-medium text-ink hover:text-brand-600 hover:underline">{linkLabel(url, label)}</span>
        <span className="block truncate text-xs text-slate-400">{meta}</span>
      </a>
      {onRemove && <IconButton label="Remove link" className="size-7 hover:text-red-600" onClick={onRemove}><X className="size-3.5" /></IconButton>}
    </li>
  );
}

function LinkBox({ onAdd }: { onAdd: (url: string, label: string) => Promise<boolean> }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState("");
  const [label, setLabel] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const urlRef = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) urlRef.current?.focus(); }, [open]);
  const add = async () => {
    const u = url.trim();
    if (!/^https?:\/\/\S+$/i.test(u)) { setErr("Paste a link that starts with http:// or https://"); return; }
    setBusy(true);
    if (await onAdd(u, label.trim())) { setUrl(""); setLabel(""); setErr(""); setOpen(false); }
    setBusy(false);
  };
  if (!open) {
    return (
      <button onClick={() => setOpen(true)} className="flex items-center gap-1.5 text-sm font-semibold text-cta hover:text-cta-hover">
        <Plus className="size-4" /> Add document link
      </button>
    );
  }
  const onKey = (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); add(); } if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
  return (
    <div className="space-y-2 rounded-xl bg-slate-50 p-3 ring-1 ring-line">
      <Input ref={urlRef} type="url" aria-label="Document link" value={url} onChange={(e) => setUrl(e.target.value)} onKeyDown={onKey}
        placeholder="Paste a SharePoint, OneDrive or Drive link" />
      <Input aria-label="Link name" value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} onKeyDown={onKey}
        placeholder="Name (optional), e.g. Trial report" />
      {err && <p className="text-xs text-red-600">{err}</p>}
      <div className="flex justify-end gap-2">
        <Button size="sm" variant="ghost" onClick={() => { setOpen(false); setErr(""); }}>Cancel</Button>
        <Button size="sm" variant="primary" loading={busy} disabled={!url.trim()} onClick={add}>Add link</Button>
      </div>
    </div>
  );
}

function NoteBox({ onPost }: { onPost: (body: string) => Promise<boolean> }) {
  const [v, setV] = useState("");
  const [busy, setBusy] = useState(false);
  const post = async () => {
    if (!v.trim()) return;
    setBusy(true);
    if (await onPost(v.trim())) setV("");
    setBusy(false);
  };
  return (
    <div className="mt-3">
      <Textarea value={v} onChange={(e) => setV(e.target.value)} placeholder="Add feedback: what happened, issues found, next steps… (Ctrl+Enter to post)" aria-label="New feedback"
        className="field-sizing-content min-h-20" onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); post(); } }} />
      <div className="mt-2 flex justify-end">
        <Button size="sm" variant="primary" loading={busy} disabled={!v.trim()} onClick={post}>Add feedback</Button>
      </div>
    </div>
  );
}
