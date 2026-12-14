import { DateInput } from "./DatePicker";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { format } from "date-fns";
import { ImagePlus, Lock, Plus, Printer, Trash2, X } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import { canApprove } from "../lib/perms";
import {
  FORM_TEMPLATES, MPT_OUTCOMES, PRI_BLOCK_KIND_LABEL, PRI_CHECKLIST, PRI_FORMS, SIGNOFF_COLUMNS, checklistKey, headerKey, isPriForm, priBlocks, orderSignoffs, signoffName, formTitle, headerDefaults, trialFormKind,
  type FormData, type FormFile, type PriBlock, type PriCriterion, type FormPhoto, type FormSection, type FormTemplate, type Signoff, type TrialBundle, type ValueCell,
} from "../lib/trialForms";
import type { Profile, Trial, TrialCollaborator } from "../lib/types";
import { Button, IconButton, cx, useConfirm } from "./ui";
import { useToast } from "./Toast";
import { EsignPanel } from "./EsignPanel";
import { FormFiles, PrintFiles, usePrintFiles, useSignedUrls } from "./FormFiles";

/** Who can fill in a trial's form: whoever added it, the person responsible, a collaborator (interns too),
 *  and Network Planners, Managers and Admins. */
export function canFillTrialForm(me: Profile | null, t: Trial, collabs: TrialCollaborator[]) {
  return !!me && me.role !== "viewer" && (t.created_by === me.id || t.owner_id === me.id || canApprove(me)
    || collabs.some((c) => c.trial_id === t.id && c.user_id === me.id));
}

/** What the paper shows besides the form values: the header numbers and the signatures. */
export const SheetCtx = createContext<{ headers: TrialBundle["headers"]; signoffs: Signoff[] }>({ headers: {}, signoffs: [] });

/** The saved form, with the header filled from the trial where it is still empty. */
export function formWithDefaults(trial: Trial, ownerName: string, project?: { code: string; name: string } | null, plant?: string): FormData {
  const saved = (trial.form_data ?? {}) as FormData;
  const defaults = headerDefaults(trial, ownerName);
  if (trial.is_mpt && project) defaults.project_name = `${project.code} · ${project.name}`;
  if (trial.is_mpt && plant) defaults.plant = plant;
  const blocks = isPriForm(trial.form_type) && !trial.is_mpt && !saved.blocks ? { blocks: priBlocks(trial.form_type) } : {};
  return { ...saved, ...blocks, header: { ...defaults, ...(saved.header ?? {}) } };
}

/** The full-screen frame a form opens in (in the app, and on the sign and share pages). Only the paper prints. */
export function SheetFrame({ title, subtitle, actions, children, inline }: { title: string; subtitle?: string; actions: ReactNode; children: ReactNode; inline?: boolean }) {
  const body = (
    <div className={cx("trial-sheet flex flex-col bg-canvas", inline ? "min-h-dvh" : "fixed inset-0 z-[70]")} role="dialog" aria-modal={inline ? undefined : true} aria-label={title}>
      <div className="no-print sticky top-0 z-10 flex h-14 shrink-0 items-center gap-2 border-b border-line bg-white px-3 sm:px-5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink">{title}</p>
          {subtitle && <p className="truncate text-xs text-slate-500">{subtitle}</p>}
        </div>
        {actions}
      </div>
      <div className={cx("trial-sheet-scroll flex-1 px-2 py-4 scroll-thin sm:px-6 sm:py-6", !inline && "overflow-y-auto")}>{children}</div>
    </div>
  );
  return createPortal(body, document.body);
}

/** The Print button: gets attached PDFs ready as pages first, then opens the print dialog. */
export function PrintButton({ files, urls }: { files: FormFile[]; urls: Record<string, string> }) {
  const { prepare, preparing } = usePrintFiles();
  return (
    <Button size="sm" variant="secondary" icon={<Printer className="size-4" />} loading={preparing} title="Print, or save as PDF"
      onClick={async () => { await prepare(files, urls); window.print(); }}>Print</Button>
  );
}

/**
 * A trial's digital form, laid out like the paper form. Opens full screen over the trial panel.
 * Values save to the trial by themselves a moment after each change; Print gives a paper or PDF copy, with attached files after the form.
 */
export function TrialSheet({ trial, onClose, onSaved }: { trial: Trial; onClose: () => void; onSaved: () => void }) {
  const store = useStore();
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const kind = trialFormKind(trial);
  const canFill = canFillTrialForm(me, trial, store.trialCollaborators);
  const owner = trial.owner_id ? store.profileById.get(trial.owner_id) : undefined;
  const project = trial.project_id ? store.projectById.get(trial.project_id) : undefined;

  // sign-offs and attached files
  const [signoffs, setSignoffs] = useState<Signoff[]>([]);
  const [files, setFiles] = useState<FormFile[]>([]);
  const loadExtras = useCallback(async () => {
    const [s, f] = await Promise.all([
      supabase.from("trial_signoffs").select(SIGNOFF_COLUMNS).eq("trial_id", trial.id).order("created_at"),
      supabase.from("trial_form_files").select("*").eq("trial_id", trial.id).order("created_at"),
    ]);
    if (s.error) toast.error(errorText(s.error)); else setSignoffs((s.data ?? []) as Signoff[]);
    if (!f.error) setFiles((f.data ?? []) as FormFile[]);
  }, [trial.id, toast]);
  useEffect(() => { loadExtras(); }, [loadExtras]);
  const signed = signoffs.some((s) => s.signed_at);
  const editable = canFill && !signed;

  const initial = useMemo<FormData>(
    () => formWithDefaults(trial, trial.intern_name || owner?.full_name || "", project, trial.plant_id ? store.plantById.get(trial.plant_id)?.name : undefined),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [trial.id],
  );
  const [d, setD] = useState<FormData>(initial);
  // Autosave: every change is saved by itself shortly after typing stops. "rev" counts edits,
  // "savedRev" the last edit stored, so typing during a save keeps the form marked unsaved.
  const [rev, setRev] = useState(0);
  const [savedRev, setSavedRev] = useState(0);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);
  const dirty = rev !== savedRev;
  const latest = useRef({ d, rev });
  latest.current = { d, rev };
  const savedAny = useRef(false);
  const inFlight = useRef<Promise<boolean> | null>(null);
  const change = useCallback((fn: (o: FormData) => FormData) => { setD(fn); setRev((r) => r + 1); }, []);

  /** Stores the latest values; waits for a save already running first. */
  const save = useCallback(async (): Promise<boolean> => {
    if (inFlight.current) await inFlight.current;
    const { d: data, rev: at } = latest.current;
    const run = (async () => {
      setSaving(true);
      const { error } = await supabase.rpc("save_trial_form", { p_trial: trial.id, p_data: { ...data, version: 1 } });
      setSaving(false);
      if (error) { setFailed(true); toast.error(`Form not saved: ${errorText(error)}`); return false; }
      setFailed(false);
      setSavedRev((s) => Math.max(s, at));
      savedAny.current = true;
      return true;
    })();
    inFlight.current = run;
    const ok = await run;
    if (inFlight.current === run) inFlight.current = null;
    return ok;
  }, [trial.id, toast]);

  // save 1.2 s after the last change (not again after a failure until the next change)
  useEffect(() => {
    if (!dirty || !editable) return;
    const t = window.setTimeout(() => { save(); }, 1200);
    return () => window.clearTimeout(t);
  }, [rev, dirty, editable, save]);

  // warn before the browser tab closes with changes not yet stored
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const close = useCallback(async () => {
    if (dirty && editable && !(await save())) {
      const ok = await confirm({ title: "Close without saving?", text: "The latest changes could not be saved and will be lost.", confirm: "Close without saving", danger: true });
      if (!ok) return;
    }
    if (savedAny.current) onSaved();
    onClose();
  }, [dirty, editable, save, confirm, onClose, onSaved]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && document.querySelectorAll("[role=dialog][aria-modal=true]").length <= 2) { e.stopPropagation(); close(); }
      if (e.key === "s" && (e.ctrlKey || e.metaKey) && editable) { e.preventDefault(); if (dirty) save(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [close, save, editable, dirty]);

  const urls = useSignedUrls(supabase, [...(d.photos ?? []).map((p) => p.path), ...files.map((f) => f.path)]);

  async function addPhotos(section: string, list: FileList) {
    const added: FormPhoto[] = [];
    for (const file of Array.from(list)) {
      if (!file.type.startsWith("image/")) { toast.error(`${file.name} is not a picture.`); continue; }
      const path = `trials/${trial.id}/${crypto.randomUUID().slice(0, 8)}-${file.name.replace(/[^\w.-]+/g, "_")}`;
      const { error } = await supabase.storage.from("attachments").upload(path, file, { contentType: file.type });
      if (error) { toast.error(errorText(error)); continue; }
      added.push({ path, name: file.name, section });
    }
    if (!added.length) return;
    // build on the latest values (typing may have gone on during the upload) and wait for any autosave
    if (inFlight.current) await inFlight.current;
    const cur = latest.current.d;
    const next = { ...cur, photos: [...(cur.photos ?? []), ...added] };
    setD(next);
    latest.current = { d: next, rev: latest.current.rev };
    // keep the form in step with the stored photos straight away
    const { error } = await supabase.rpc("save_trial_form", { p_trial: trial.id, p_data: { ...next, version: 1 } });
    if (error) toast.error(errorText(error)); else { toast.success(added.length > 1 ? `${added.length} photos added` : "Photo added"); onSaved(); }
  }
  async function removePhoto(p: FormPhoto) {
    if (!(await confirm({ title: "Remove this photo?", confirm: "Remove", danger: true }))) return;
    if (inFlight.current) await inFlight.current;
    const cur = latest.current.d;
    const next = { ...cur, photos: (cur.photos ?? []).filter((x) => x.path !== p.path) };
    const { error } = await supabase.rpc("save_trial_form", { p_trial: trial.id, p_data: { ...next, version: 1 } });
    if (error) { toast.error(errorText(error)); return; }
    setD(next);
    latest.current = { d: next, rev: latest.current.rev };
    await supabase.storage.from("attachments").remove([p.path]);
    onSaved();
  }

  async function addFiles(list: FileList) {
    let n = 0;
    for (const file of Array.from(list)) {
      const path = `trials/${trial.id}/files/${crypto.randomUUID().slice(0, 8)}-${file.name.replace(/[^\w.-]+/g, "_").slice(-80)}`;
      const up = await supabase.storage.from("attachments").upload(path, file, { contentType: file.type || undefined });
      if (up.error) { toast.error(`${file.name}: ${errorText(up.error)}`); continue; }
      const { error } = await supabase.from("trial_form_files").insert({
        trial_id: trial.id, path, name: file.name, mime: file.type, size: file.size, uploaded_by: me?.id, uploaded_by_name: me?.full_name || me?.username || "",
      });
      if (error) { toast.error(errorText(error)); await supabase.storage.from("attachments").remove([path]); continue; }
      n++;
    }
    if (n) { toast.success(n > 1 ? `${n} files attached` : "File attached"); loadExtras(); }
  }
  async function removeFile(f: FormFile) {
    if (!(await confirm({ title: `Remove ${f.name}?`, text: "It is taken off the form and deleted.", confirm: "Remove", danger: true }))) return;
    const { error } = await supabase.from("trial_form_files").delete().eq("id", f.id);
    if (error) { toast.error(errorText(error)); return; }
    await supabase.storage.from("attachments").remove([f.path]);
    loadExtras();
  }

  if (!kind) return null;
  const photoProps = { photos: d.photos ?? [], urls, editable, onAdd: addPhotos, onRemove: removePhoto };
  const canRemoveFile = (f: FormFile) => !!me && (f.uploaded_by === me.id || me.role === "admin" || me.role === "manager");

  return (
    <SheetFrame
      title={`Trial form · ${formTitle(trial)}`}
      subtitle={`${trial.mould || "Untitled trial"}${!editable ? "" : saving ? " · Saving…" : failed && dirty ? " · Not saved" : dirty ? " · Editing…" : savedAny.current ? " · All changes saved" : ""}`}
      actions={<>
        <PrintButton files={files} urls={urls} />
        {editable && failed && dirty && <Button size="sm" variant="primary" loading={saving} onClick={() => save()}>Retry save</Button>}
        <IconButton label="Close form" onClick={close}><X className="size-5" /></IconButton>
      </>}>
      <SheetCtx.Provider value={{ headers: store.settings.trial_form_headers ?? {}, signoffs }}>
        {!canFill && <p className="no-print mx-auto mb-3 max-w-4xl rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">Read only. Whoever added this trial, the person responsible, and Network Planners, Managers and Admins can fill in the form.</p>}
        {canFill && signed && (
          <p className="no-print mx-auto mb-3 flex max-w-4xl items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">
            <Lock className="size-3.5 shrink-0" /> This form has been signed, so its values can't be changed. A Manager or Admin can remove the signatures to change it.
          </p>
        )}
        <EsignPanel trial={trial} signoffs={signoffs} canAsk={canFill} onChanged={loadExtras} />
        <TrialPaper trial={trial} d={d} editable={editable} change={change} photoProps={photoProps} />
        <FormFiles files={files} urls={urls} canAdd={canFill} onAdd={addFiles} canRemove={canRemoveFile} onRemove={removeFile} />
        <PrintFiles files={files} urls={urls} />
      </SheetCtx.Provider>
    </SheetFrame>
  );
}

/** The paper itself. Read only when `editable` is false (sign page, share page, signed forms). */
export function TrialPaper({ trial, d, editable, change, photoProps }: {
  trial: Pick<Trial, "is_mpt" | "form_type" | "trial_no">; d: FormData; editable: boolean;
  change: (fn: (o: FormData) => FormData) => void; photoProps: PhotoProps;
}) {
  const kind = trialFormKind(trial);
  const setHeader = (k: string, v: string) => change((o) => ({ ...o, header: { ...(o.header ?? {}), [k]: v } }));
  const setCell = (id: string, k: keyof ValueCell, v: string) =>
    change((o) => ({ ...o, values: { ...(o.values ?? {}), [id]: { ...(o.values?.[id] ?? {}), [k]: v } } }));
  const h = d.header ?? {};
  const v = d.values ?? {};
  if (!kind) return null;
  return (
    <fieldset disabled={!editable} className="paper mx-auto block max-w-4xl min-w-0 rounded-xl bg-white p-4 text-[13px] text-ink shadow-sm ring-1 ring-line sm:p-8">
      {kind === "mpt" ? (
        <MptSheet trialNo={trial.trial_no} d={d} h={h} v={v} setHeader={setHeader} setCell={setCell} change={change} photoProps={{ ...photoProps, editable }} />
      ) : isPriForm(kind) ? (
        <PriSheet trialNo={trial.trial_no} type={kind} d={d} h={h} v={v} setHeader={setHeader} setCell={setCell} change={change} editable={editable} />
      ) : kind === "general" ? (
        <GeneralSheet trialNo={trial.trial_no} d={d} h={h} setHeader={setHeader} change={change} editable={editable} />
      ) : (
        <ProcessSheet trialNo={trial.trial_no} tpl={FORM_TEMPLATES[kind]} h={h} v={v} setHeader={setHeader} setCell={setCell} photoProps={{ ...photoProps, editable }} />
      )}
    </fieldset>
  );
}

/* ---------- signatures on the paper ---------- */

const signedWhen = (s: Signoff) => (s.signed_at ? format(new Date(s.signed_at), "d MMM yyyy, HH:mm") : "");

function ResultChip({ s }: { s: Signoff }) {
  if (!s.result) return null;
  return s.result === "failed"
    ? <span className="inline-block rounded bg-red-50 px-1.5 text-[10px] font-semibold text-red-700 ring-1 ring-red-200 print:ring-red-400">FAILED</span>
    : <span className="inline-block rounded bg-emerald-50 px-1.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200 print:ring-emerald-400">OK</span>;
}

/** A signature box: the signature, name, date and OK / Failed once signed; who it waits for before. */
function SigCell({ s }: { s: Signoff }) {
  if (!s.signed_at) {
    return (
      <td className="h-12 border border-line bg-slate-50/50 px-2 align-middle print:h-[26mm] print:py-1.5 print:align-top">
        <span className="text-[11px] text-slate-500 print:font-semibold print:text-ink">{s.requested_name || ""}</span>
        <span className="no-print block text-[11px] text-slate-400">Waiting for the signature</span>
        {/* on paper: room to sign by hand */}
        <span className="hidden print:mt-[11mm] print:flex print:gap-3 print:text-[9px] print:text-slate-500">
          <span className="flex-[3] border-t border-slate-400 pt-0.5">Signature</span>
          <span className="flex-[2] border-t border-slate-400 pt-0.5">Date</span>
        </span>
      </td>
    );
  }
  return (
    <td className="border border-line px-2 py-1.5 align-top">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <img src={s.signature} alt={`Signature of ${s.signer_name}`} className="h-11 max-w-[150px] rounded bg-[#fff] object-contain" />
        <div className="min-w-0 text-[11px] leading-snug">
          <p className="font-semibold text-ink">{s.signer_name}</p>
          <p className="text-slate-500">{signedWhen(s)}</p>
          <ResultChip s={s} />
        </div>
      </div>
    </td>
  );
}

/**
 * The sign-off table on every form: only the people asked for signatures (Ask for signatures),
 * one row each, with the department's full name, their remarks and signature.
 */
function SignTable({ kind, title }: { kind: "mpt" | Trial["form_type"]; title: string }) {
  const all = useContext(SheetCtx).signoffs;
  const k = (kind || "mpt") as Parameters<typeof orderSignoffs>[0];
  const list = orderSignoffs(k, all);
  return (
    <div className="mt-8 break-inside-avoid">
      <p className="mb-2 text-center text-sm font-semibold">{title}</p>
      <table className="w-full border-collapse">
        <colgroup><col className="w-[24%]" /><col className="w-[46%]" /><col className="w-[30%]" /></colgroup>
        <thead><tr><th className={th}>Department</th><th className={th}>Remarks</th><th className={th}>Signature</th></tr></thead>
        <tbody>
          {list.map((s) => (
            <tr key={s.id} className="break-inside-avoid">
              <td className={cx("border border-line px-2 py-3", s.final ? "font-semibold" : "font-medium")}>{signoffName(k, s)}</td>
              <td className="border border-line px-2 py-1.5 align-top text-[12px]">
                {!s.signed_at && (
                  <span className="hidden text-[11px] text-slate-600 print:flex print:gap-4">
                    <span>&#9744; OK</span><span>&#9744; Failed</span>
                  </span>
                )}
                {s.signed_at && (s.remarks || s.result === "failed") && (
                  <p className={cx("whitespace-pre-wrap", s.result === "failed" ? "text-red-700" : "text-slate-700")}>
                    {s.result === "failed" && <span className="font-semibold">Failed. </span>}{s.remarks}
                  </p>
                )}
              </td>
              <SigCell s={s} />
            </tr>
          ))}
          {!list.length && (
            <tr><td colSpan={3} className="border border-line px-2 py-4 text-center text-xs text-slate-400">No one has been asked to sign yet. Use Ask for signatures to add the departments that sign.</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );
}

/* ---------- pieces ---------- */

const cellInput = "w-full min-w-0 bg-transparent px-2 py-1.5 text-[13px] text-ink outline-none placeholder:text-slate-300 focus:bg-brand-50/60 disabled:cursor-default";
const th = "border border-line bg-slate-50 px-2 py-1.5 text-left text-xs font-semibold text-slate-600";
const td = "border border-line p-0 align-top";

/** The company document header, as on the controlled paper forms: logo, form title, and the document control box. */
function Title({ main, sub, form }: { main: string; sub?: string; form: string }) {
  const ctlNumbers = useContext(SheetCtx).headers?.[headerKey(form)] ?? {};
  const ctl = (label: string, value?: string) => (
    <p className="flex items-baseline gap-1.5">
      <span className="shrink-0 text-slate-600">{label}:</span>
      <span className="min-w-0 text-ink print:whitespace-nowrap">{value}</span>
    </p>
  );
  return (
    <div className="mb-5 grid grid-cols-1 border border-line sm:grid-cols-[1fr_1.35fr_1fr] print:grid-cols-[1fr_1.35fr_1fr]">
      <div className="flex items-center justify-center border-b border-line bg-white p-3 sm:border-r sm:border-b-0 print:border-r print:border-b-0">
        <img src="/atlas-axillia.png" alt="Atlas Axillia" className="h-11 w-auto" />
      </div>
      <div className="flex flex-col items-center justify-center border-b border-line p-3 text-center font-serif text-lg leading-snug font-semibold tracking-wide uppercase sm:border-r sm:border-b-0 print:border-r print:border-b-0">
        <span>{main}</span>
        {sub && <span>{sub}</span>}
      </div>
      <div className="flex flex-col justify-center gap-0.5 p-3 text-[13px] print:px-2 print:text-[11px]">
        {ctl("Document Number", ctlNumbers.doc_number)}
        {ctl("Version Number", ctlNumbers.version_number)}
        <p className="flex items-baseline gap-1.5"><span className="text-slate-600">Page Number:</span><span className="font-semibold">1</span></p>
      </div>
    </div>
  );
}

function Text({ value, onChange, type = "text", placeholder, label }: { value?: string; onChange: (v: string) => void; type?: string; placeholder?: string; label: string }) {
  return <input aria-label={label} type={type} className={cellInput} value={value ?? ""} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}
function DateText({ value, onChange, label }: { value?: string; onChange: (v: string) => void; label: string }) {
  return <DateInput variant="bare" aria-label={label} placeholder="" className={cx(cellInput, "min-h-8")} value={value ?? ""} onChange={(e) => onChange(e.target.value)} />;
}
function Area({ value, onChange, placeholder, label, rows = 2 }: { value?: string; onChange: (v: string) => void; placeholder?: string; label: string; rows?: number }) {
  return <textarea aria-label={label} rows={rows} className={cx(cellInput, "field-sizing-content resize-none")} value={value ?? ""} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />;
}
function YesNo({ value, onChange, label }: { value?: string; onChange: (v: string) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex gap-1 px-2 py-1">
      {(["yes", "no"] as const).map((x) => (
        <button key={x} type="button" role="radio" aria-checked={value === x} onClick={() => onChange(value === x ? "" : x)}
          className={cx("rounded-md px-2.5 py-0.5 text-xs font-semibold ring-1 disabled:cursor-default",
            value === x ? (x === "yes" ? "bg-brand-600 text-white ring-brand-600" : "bg-slate-700 text-white ring-slate-700") : "bg-white text-slate-500 ring-line hover:text-ink")}>
          {x === "yes" ? "YES" : "NO"}
        </button>
      ))}
    </div>
  );
}

/** A labelled header box, like the paper form's top table. */
function Box({ label, children, className }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cx("flex min-w-0 items-start border border-line", className)}>
      <span className="shrink-0 px-2 py-1.5 text-xs font-semibold text-slate-600">{label}:</span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  );
}

interface PhotoProps {
  photos: FormPhoto[]; urls: Record<string, string>; editable: boolean;
  onAdd: (section: string, files: FileList) => void; onRemove: (p: FormPhoto) => void;
}
function Photos({ section, label, p }: { section: string; label: string; p: PhotoProps }) {
  const ref = useRef<HTMLInputElement>(null);
  const mine = p.photos.filter((x) => x.section === section);
  if (!p.editable && !mine.length) return null;
  return (
    <div className="flex flex-wrap items-start gap-2 px-2 py-2">
      {mine.map((x) => (
        <figure key={x.path} className="group relative">
          <a href={p.urls[x.path]} target="_blank" rel="noopener noreferrer" title={x.name}>
            {p.urls[x.path]
              ? <img src={p.urls[x.path]} alt={x.name} className="h-28 max-w-56 rounded-md object-cover ring-1 ring-line print:h-48" />
              : <span className="grid h-28 w-36 place-items-center rounded-md bg-slate-100 text-xs text-slate-400">Loading…</span>}
          </a>
          {p.editable && (
            <button type="button" onClick={() => p.onRemove(x)} aria-label={`Remove ${x.name}`}
              className="no-print absolute top-1 right-1 grid size-6 place-items-center rounded-full bg-white/90 text-slate-600 shadow ring-1 ring-line hover:text-red-600 sm:opacity-0 sm:group-hover:opacity-100">
              <Trash2 className="size-3.5" />
            </button>
          )}
        </figure>
      ))}
      {p.editable && (
        <>
          <button type="button" onClick={() => ref.current?.click()}
            className="no-print flex h-28 w-36 flex-col items-center justify-center gap-1 rounded-md border border-dashed border-slate-300 text-xs font-medium text-slate-500 hover:border-brand-400 hover:text-brand-600">
            <ImagePlus className="size-5" /> {label}
          </button>
          <input ref={ref} type="file" accept="image/*" multiple capture="environment" className="hidden"
            onChange={(e) => { if (e.target.files?.length) p.onAdd(section, e.target.files); e.target.value = ""; }} />
        </>
      )}
    </div>
  );
}



/* ---------- Injection, Blow, Foiling, Screen Printing ---------- */

function ProcessSheet({ trialNo, tpl, h, v, setHeader, setCell, photoProps }: {
  trialNo: string;
  tpl: FormTemplate; h: Record<string, string>; v: Record<string, ValueCell>;
  setHeader: (k: string, v: string) => void; setCell: (id: string, k: keyof ValueCell, v: string) => void; photoProps: PhotoProps;
}) {
  return (
    <>
      <Title main="Trial Form" sub={tpl.title} form={tpl.type} />
      <div className="grid grid-cols-1 sm:grid-cols-3 [&>*]:-mt-px [&>*]:-ml-px">
        <Box label="Date"><DateText label="Date" value={h.date} onChange={(x) => setHeader("date", x)} /></Box>
        <Box label="Item"><Text label="Item" value={h.item} onChange={(x) => setHeader("item", x)} /></Box>
        <Box label="Trial No"><p className="px-2 py-1.5 text-[13px] text-ink">{trialNo}</p></Box>
        <Box label="Start time"><Text label="Start time" type="time" value={h.start_time} onChange={(x) => setHeader("start_time", x)} /></Box>
        <Box label="Finish time" className="sm:col-span-2"><Text label="Finish time" type="time" value={h.finish_time} onChange={(x) => setHeader("finish_time", x)} /></Box>
        <Box label="Purpose" className="sm:col-span-3"><Area label="Purpose" value={h.purpose} onChange={(x) => setHeader("purpose", x)} rows={1} /></Box>
        <Box label="Quantity (number of produced products)" className="sm:col-span-3"><Text label="Quantity" value={h.quantity} onChange={(x) => setHeader("quantity", x)} /></Box>
        <Box label="Prepared by" className="sm:col-span-3"><Text label="Prepared by" value={h.prepared_by} onChange={(x) => setHeader("prepared_by", x)} /></Box>
        <Box label="Effective date" className="sm:col-span-3"><DateText label="Effective date" value={h.effective_date} onChange={(x) => setHeader("effective_date", x)} /></Box>
      </div>

      <div className="mt-6 overflow-x-auto">
        <table className="w-full min-w-[560px] border-collapse">
          <colgroup><col className="w-[38%]" /><col className="w-[31%]" /><col className="w-[31%]" /></colgroup>
          <thead><tr><th className={th}>Check point</th><th className={th}>{tpl.valueLabel}</th><th className={th}>Remarks</th></tr></thead>
          <tbody>{tpl.sections.map((s) => <SectionRows key={s.id} s={s} v={v} setCell={setCell} photoProps={photoProps} />)}</tbody>
        </table>
      </div>

      <SignTable kind={tpl.type} title="Remarks" />
    </>
  );
}

function SectionRows({ s, v, setCell, photoProps }: {
  s: FormSection; v: Record<string, ValueCell>; setCell: (id: string, k: keyof ValueCell, v: string) => void; photoProps: PhotoProps;
}) {
  return (
    <>
      <tr className="break-inside-avoid">
        <td className="border border-line bg-slate-50 px-2 py-1.5" colSpan={s.yesno ? 1 : 3}>
          <span className="text-xs font-semibold text-ink uppercase">{s.title}{s.yesno ? " (YES/NO)" : ""}</span>
          {s.note && <span className="block text-xs text-slate-500">{s.note}</span>}
        </td>
        {s.yesno && <>
          <td className={td}><YesNo label={s.title} value={v[s.id]?.value} onChange={(x) => setCell(s.id, "value", x)} /></td>
          <td className={td}><Text label={`${s.title} remarks`} value={v[s.id]?.remarks} onChange={(x) => setCell(s.id, "remarks", x)} /></td>
        </>}
      </tr>
      {s.rows.map((r) => {
        if (r.showIf && v[r.showIf]?.value !== "yes") return null;
        return (
          <tr key={r.id} className="break-inside-avoid">
            <td className="border border-line px-2 py-1.5 text-slate-700">{r.label}</td>
            <td className={td}>
              {r.kind === "yesno"
                ? <YesNo label={r.label} value={v[r.id]?.value} onChange={(x) => setCell(r.id, "value", x)} />
                : <Area label={r.label} value={v[r.id]?.value} onChange={(x) => setCell(r.id, "value", x)} rows={1} />}
            </td>
            <td className={td}><Area label={`${r.label} remarks`} value={v[r.id]?.remarks} onChange={(x) => setCell(r.id, "remarks", x)} rows={1} /></td>
          </tr>
        );
      })}
      {s.photos && (
        <tr className="break-inside-avoid">
          <td className="border border-line px-2 py-1.5 text-xs text-slate-500">Setting pictures</td>
          <td className={td} colSpan={2}><Photos section={s.id} label="Add picture" p={photoProps} /></td>
        </tr>
      )}
    </>
  );
}

/* ---------- General (Trial Requisition) ---------- */

function GeneralSheet({ trialNo, d, h, setHeader, change, editable }: {
  trialNo: string; d: FormData; h: Record<string, string>; setHeader: (k: string, v: string) => void;
  change: (fn: (o: FormData) => FormData) => void; editable: boolean;
}) {
  const blank = { point: "", value: "", remarks: "" };
  const checks = d.checks?.length ? d.checks : editable ? [blank] : [];
  const setCheck = (i: number, k: keyof typeof blank, v: string) =>
    change((o) => { const rows = [...(o.checks?.length ? o.checks : [blank])]; rows[i] = { ...rows[i], [k]: v }; return { ...o, checks: rows }; });
  return (
    <>
      <Title main="Trial Requisition" form="general" />
      <div className="grid grid-cols-1 sm:grid-cols-4 [&>*]:-mt-px [&>*]:-ml-px">
        <Box label="Date"><DateText label="Date" value={h.date} onChange={(x) => setHeader("date", x)} /></Box>
        <Box label="Trial No"><p className="px-2 py-1.5 text-[13px] text-ink">{trialNo}</p></Box>
        <Box label="Item"><Text label="Item" value={h.item} onChange={(x) => setHeader("item", x)} /></Box>
        <Box label="Department"><Text label="Department" value={h.department} onChange={(x) => setHeader("department", x)} /></Box>
        <div className="border border-line sm:col-span-4">
          <p className="px-2 pt-1.5 text-xs font-semibold text-slate-600">Trial description:</p>
          <Area label="Trial description" value={h.description} onChange={(x) => setHeader("description", x)} rows={5} placeholder="What is the trial, and what is needed for it?" />
        </div>
        <Box label="Trial approved by (please mention qty.)" className="sm:col-span-4"><Text label="Trial approved by, quantity" value={h.approved_qty} onChange={(x) => setHeader("approved_qty", x)} /></Box>
      </div>

      {checks.length > 0 && (
        <div className="mt-6 overflow-x-auto">
          <table className="w-full min-w-[560px] border-collapse">
            <colgroup><col className="w-[38%]" /><col className="w-[30%]" /><col /></colgroup>
            <thead><tr><th className={th}>Check point</th><th className={th}>Value</th><th className={th}>Remarks</th>{editable && <th className={cx(th, "no-print w-8")} />}</tr></thead>
            <tbody>{checks.map((r, i) => (
              <tr key={i} className="break-inside-avoid">
                <td className={td}><Area label="Check point" value={r.point} onChange={(x) => setCheck(i, "point", x)} rows={1} placeholder="e.g. Cavity pressure" /></td>
                <td className={td}><Area label="Value" value={r.value} onChange={(x) => setCheck(i, "value", x)} rows={1} /></td>
                <td className={td}><Area label="Remarks" value={r.remarks} onChange={(x) => setCheck(i, "remarks", x)} rows={1} /></td>
                {editable && <td className="no-print w-8 border border-line text-center">
                  <button type="button" aria-label="Remove check point" onClick={() => change((o) => ({ ...o, checks: checks.filter((_, j) => j !== i) }))} className="text-slate-400 hover:text-red-600"><Trash2 className="mx-auto size-3.5" /></button>
                </td>}
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {editable && (
        <button type="button" onClick={() => change((o) => ({ ...o, checks: [...checks, blank] }))} className="no-print mt-1.5 flex items-center gap-1 text-xs font-semibold text-cta hover:text-cta-hover">
          <Plus className="size-3.5" /> Add check point
        </button>
      )}

      <SignTable kind="general" title="Results" />
    </>
  );
}

/* ---------- PRI plant: Material / Machine / Trial Run Validation Form ---------- */

/** Acceptance / Rejection (Operator and QA columns), or OK / N/OK on the checklist. Click again to clear. */
function Pick2({ value, onChange, label, options }: { value?: string; onChange: (v: string) => void; label: string; options: [string, string][] }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex justify-center gap-1 px-1 py-1">
      {options.map(([x, text], i) => (
        <button key={x} type="button" role="radio" aria-checked={value === x} onClick={() => onChange(value === x ? "" : x)}
          className={cx("rounded-md px-2 py-0.5 text-[11px] font-semibold ring-1 disabled:cursor-default print:px-1",
            value === x ? (i === 0 ? "bg-emerald-600 text-white ring-emerald-600" : "bg-red-600 text-white ring-red-600") : "bg-white text-slate-500 ring-line hover:text-ink print:hidden")}>
          {text}
        </button>
      ))}
    </div>
  );
}
const ACCEPT: [string, string][] = [["accept", "Accept"], ["reject", "Reject"]];
const OKNOK: [string, string][] = [["ok", "OK"], ["nok", "N/OK"]];

function PriSheet({ trialNo, type, d, h, v, setHeader, setCell, change, editable }: {
  trialNo: string; type: keyof typeof PRI_FORMS;
  d: FormData; h: Record<string, string>; v: Record<string, ValueCell>;
  setHeader: (k: string, v: string) => void; setCell: (id: string, k: keyof ValueCell, v: string) => void;
  change: (fn: (o: FormData) => FormData) => void; editable: boolean;
}) {
  const tpl = PRI_FORMS[type];
  const blocks = d.blocks ?? tpl.blocks;
  const setBlocks = (fn: (bs: PriBlock[]) => PriBlock[]) => change((o) => ({ ...o, blocks: fn(structuredClone(o.blocks ?? tpl.blocks)) }));
  const setBlock = (i: number, patch: Partial<PriBlock>) => setBlocks((bs) => { bs[i] = { ...bs[i], ...patch }; return bs; });
  const setRow = (i: number, j: number, k: keyof PriCriterion, x: string) => setBlocks((bs) => { bs[i].rows[j] = { ...bs[i].rows[j], [k]: x }; return bs; });
  // on a read-only copy, leave out the blocks nobody filled in
  const shown = blocks.map((b, i) => [b, i] as const).filter(([b]) => editable || b.process.trim() || b.rows.some((r) => r.criterion.trim()));
  return (
    <>
      <Title main="Material / Machine / Trial Run" sub="Validation Form" form={type} />
      <div className="grid grid-cols-1 sm:grid-cols-3 [&>*]:-mt-px [&>*]:-ml-px">
        <Box label="Trial date"><DateText label="Trial date" value={h.date} onChange={(x) => setHeader("date", x)} /></Box>
        <Box label="Item"><Text label="Item" value={h.item} onChange={(x) => setHeader("item", x)} /></Box>
        <Box label="Trial No"><p className="px-2 py-1.5 text-[13px] text-ink">{trialNo}</p></Box>
        <Box label="Start time"><Text label="Start time" type="time" value={h.start_time} onChange={(x) => setHeader("start_time", x)} /></Box>
        <Box label="Finish time" className="sm:col-span-2"><Text label="Finish time" type="time" value={h.finish_time} onChange={(x) => setHeader("finish_time", x)} /></Box>
        <Box label="Item description" className="sm:col-span-3"><Text label="Item description" value={h.item_description} onChange={(x) => setHeader("item_description", x)} placeholder="e.g. Ivory board, high bulk" /></Box>
        <Box label="Trialed item" className="sm:col-span-2"><Text label="Trialed item" value={h.trialed_item} onChange={(x) => setHeader("trialed_item", x)} placeholder={`${tpl.material}: name, grade, code`} /></Box>
        <Box label="Binding"><Text label="Binding" value={h.binding} onChange={(x) => setHeader("binding", x)} /></Box>
        <Box label="Reason for trial" className="sm:col-span-3"><Area label="Reason for trial" value={h.purpose} onChange={(x) => setHeader("purpose", x)} rows={1} placeholder="e.g. Alternative supplier, new Pantone colour" /></Box>
        <Box label="Name of supplier & origin" className="sm:col-span-3"><Text label="Name of supplier and origin" value={h.supplier} onChange={(x) => setHeader("supplier", x)} /></Box>
        <Box label="Quantity" className="sm:col-span-3"><Text label="Quantity" value={h.quantity} onChange={(x) => setHeader("quantity", x)} /></Box>
        <Box label="Prepared by" className="sm:col-span-3"><Text label="Prepared by" value={h.prepared_by} onChange={(x) => setHeader("prepared_by", x)} /></Box>
        <Box label="Effective date" className="sm:col-span-3"><DateText label="Effective date" value={h.effective_date} onChange={(x) => setHeader("effective_date", x)} /></Box>
      </div>

      {shown.map(([b, i], n) => (
        <div key={i} className="mt-6 break-inside-avoid">
          <div className="grid grid-cols-1 border border-line bg-slate-50 sm:grid-cols-[auto_1fr_1fr_1fr] print:grid-cols-[auto_1fr_1fr_1fr] [&>*]:border-line sm:[&>*]:border-l print:[&>*]:border-l">
            <span className="!border-l-0 px-2 py-1.5 text-xs font-semibold text-ink uppercase">{n + 1}. {PRI_BLOCK_KIND_LABEL[b.kind]}</span>
            <Box label="Date" className="border-0 border-t sm:border-t-0"><DateText label={`Block ${n + 1} date`} value={b.date} onChange={(x) => setBlock(i, { date: x })} /></Box>
            <Box label="Process" className="border-0 border-t sm:border-t-0"><Text label={`Block ${n + 1} process`} value={b.process} onChange={(x) => setBlock(i, { process: x })} /></Box>
            <Box label="Machine" className="border-0 border-t sm:border-t-0"><Text label={`Block ${n + 1} machine`} value={b.machine} onChange={(x) => setBlock(i, { machine: x })} /></Box>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[600px] border-collapse">
              <colgroup><col className="w-[34%]" /><col className="w-[17%]" /><col className="w-[17%]" /><col />{editable && <col className="w-8" />}</colgroup>
              <thead>
                <tr><th className={th} rowSpan={2}>Inspection criteria</th><th className={cx(th, "text-center")} colSpan={2}>Acceptance / Rejection</th><th className={th} rowSpan={2}>Remarks</th>{editable && <th className={cx(th, "no-print")} rowSpan={2} />}</tr>
                <tr><th className={cx(th, "text-center")}>Operator</th><th className={cx(th, "text-center")}>QA</th></tr>
              </thead>
              <tbody>
                {b.rows.map((r, j) => (
                  <tr key={j} className="break-inside-avoid">
                    <td className={td}><Area label="Inspection criterion" value={r.criterion} onChange={(x) => setRow(i, j, "criterion", x)} rows={1} placeholder="Criterion" /></td>
                    <td className={td}><Pick2 label={`${r.criterion} operator`} value={r.operator} onChange={(x) => setRow(i, j, "operator", x)} options={ACCEPT} /></td>
                    <td className={td}><Pick2 label={`${r.criterion} QA`} value={r.qa} onChange={(x) => setRow(i, j, "qa", x)} options={ACCEPT} /></td>
                    <td className={td}><Area label={`${r.criterion} remarks`} value={r.remarks} onChange={(x) => setRow(i, j, "remarks", x)} rows={1} /></td>
                    {editable && <td className="no-print border border-line text-center">
                      <button type="button" aria-label="Remove criterion" onClick={() => setBlocks((bs) => { bs[i].rows.splice(j, 1); return bs; })} className="text-slate-400 hover:text-red-600"><Trash2 className="mx-auto size-3.5" /></button>
                    </td>}
                  </tr>
                ))}
                {!b.rows.length && !editable && <tr><td colSpan={4} className="border border-line px-2 py-3" /></tr>}
              </tbody>
            </table>
          </div>
          {editable && (
            <div className="no-print mt-1.5 flex flex-wrap gap-x-4">
              <button type="button" onClick={() => setBlocks((bs) => { bs[i].rows.push({ criterion: "" }); return bs; })} className="flex items-center gap-1 text-xs font-semibold text-cta hover:text-cta-hover">
                <Plus className="size-3.5" /> Add criterion
              </button>
              {blocks.length > 1 && (
                <button type="button" onClick={() => setBlocks((bs) => { bs.splice(i, 1); return bs; })} className="flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-red-600">
                  <Trash2 className="size-3.5" /> Remove this process
                </button>
              )}
            </div>
          )}
        </div>
      ))}
      {editable && (
        <button type="button" onClick={() => setBlocks((bs) => [...bs, { kind: "other", process: "", machine: "", rows: [{ criterion: "" }] }])}
          className="no-print mt-3 flex items-center gap-1 text-xs font-semibold text-cta hover:text-cta-hover">
          <Plus className="size-3.5" /> Add process
        </button>
      )}

      <div className="mt-8 break-inside-avoid">
        <p className="mb-2 text-sm font-semibold uppercase">Potential defects that can originate from machine</p>
        <div className="grid grid-cols-1 sm:grid-cols-2 [&>*]:-mt-px [&>*]:-ml-px">
          <Box label="Date"><DateText label="Checklist date" value={h.cl_date} onChange={(x) => setHeader("cl_date", x)} /></Box>
          <Box label="Machine"><Text label="Checklist machine" value={h.cl_machine} onChange={(x) => setHeader("cl_machine", x)} /></Box>
        </div>
        <table className="mt-2 w-full border-collapse">
          <colgroup><col className="w-[28%]" /><col /><col className="w-[26%]" /></colgroup>
          <thead><tr><th className={th} colSpan={2}>Inspection criterion</th><th className={cx(th, "text-center")}>Status</th></tr></thead>
          <tbody>
            {PRI_CHECKLIST.flatMap((g) => g.items.map((x, j) => (
              <tr key={x.id} className="break-inside-avoid">
                {g.group && j === 0 && <td rowSpan={g.items.length} className="border border-line px-2 py-1.5 align-top font-medium text-ink">{g.group}</td>}
                <td colSpan={g.group ? 1 : 2} className={cx("border border-line px-2 py-1.5", g.group ? "text-slate-700" : "font-medium text-ink")}>{x.label}</td>
                <td className={td}><Pick2 label={`${g.group} ${x.label}`.trim()} value={v[checklistKey(x.id)]?.value} onChange={(val) => setCell(checklistKey(x.id), "value", val)} options={OKNOK} /></td>
              </tr>
            )))}
          </tbody>
        </table>
        <div className="mt-2 border border-line">
          <p className="px-2 pt-1.5 text-xs font-semibold text-slate-600">Remarks:</p>
          <Area label="Checklist remarks" value={h.cl_remarks} onChange={(x) => setHeader("cl_remarks", x)} rows={3} />
        </div>
      </div>

      <SignTable kind={type} title="Sign-off" />
    </>
  );
}

/* ---------- MPT cover sheet ---------- */

function MptSheet({ trialNo, d, h, v, setHeader, setCell, change, photoProps }: {
  trialNo: string;
  d: FormData; h: Record<string, string>; v: Record<string, ValueCell>;
  setHeader: (k: string, v: string) => void; setCell: (id: string, k: keyof ValueCell, v: string) => void;
  change: (fn: (o: FormData) => FormData) => void; photoProps: PhotoProps;
}) {
  type ListKey = "processes" | "observations" | "actions";
  const blank = { processes: { process: "", start: "", end: "" }, observations: { process: "", notes: "" }, actions: { action: "", person: "", timeline: "" } };
  const list = <K extends ListKey>(k: K) => ((d[k]?.length ? d[k] : [blank[k]]) as NonNullable<FormData[K]>);
  const setRow = <K extends ListKey>(k: K, i: number, field: string, val: string) =>
    change((o) => { const rows = [...list(k)] as Record<string, string>[]; rows[i] = { ...rows[i], [field]: val }; return { ...o, [k]: rows }; });
  const addRow = (k: ListKey) => change((o) => ({ ...o, [k]: [...list(k), blank[k]] }));
  const delRow = (k: ListKey, i: number) => change((o) => ({ ...o, [k]: list(k).filter((_, j) => j !== i) }));
  const editable = photoProps.editable;

  const RowTools = ({ k, i }: { k: ListKey; i: number }) => editable && list(k).length > 1
    ? <td className="no-print w-8 border border-line text-center"><button type="button" aria-label="Remove row" onClick={() => delRow(k, i)} className="text-slate-400 hover:text-red-600"><Trash2 className="mx-auto size-3.5" /></button></td>
    : editable ? <td className="no-print w-8 border border-line" /> : null;
  const AddRow = ({ k, text }: { k: ListKey; text: string }) => editable
    ? <button type="button" onClick={() => addRow(k)} className="no-print mt-1.5 flex items-center gap-1 text-xs font-semibold text-cta hover:text-cta-hover"><Plus className="size-3.5" /> {text}</button>
    : null;
  const H = ({ children }: { children: React.ReactNode }) => <p className="mt-7 mb-2 text-sm font-semibold uppercase">{children}</p>;

  return (
    <>
      <Title main="Main Plant Trial" form="mpt" />
      <div className="grid grid-cols-1 sm:grid-cols-2 [&>*]:-mt-px [&>*]:-ml-px">
        <Box label="Trial date"><DateText label="Trial date" value={h.trial_date} onChange={(x) => setHeader("trial_date", x)} /></Box>
        <Box label="Trial No"><p className="px-2 py-1.5 text-[13px] text-ink">{trialNo}</p></Box>
        <Box label="Project name" className="sm:col-span-2"><Text label="Project name" value={h.project_name} onChange={(x) => setHeader("project_name", x)} /></Box>
        <Box label="Plant" className="sm:col-span-2"><Text label="Plant" value={h.plant} onChange={(x) => setHeader("plant", x)} /></Box>
        <Box label="Trial objective" className="sm:col-span-2"><Area label="Trial objective" value={h.objective} onChange={(x) => setHeader("objective", x)} /></Box>
        <div className="border border-line sm:col-span-2">
          <p className="px-2 pt-1.5 text-xs font-semibold text-slate-600">Trial requirements:</p>
          <div className="grid grid-cols-2 sm:grid-cols-4">
            {([["hours_planned", "Hours planned"], ["hours_actual", "Hours actual"], ["qty_planned", "Qty planned"], ["qty_actual", "Qty actual"]] as const).map(([k, label]) => (
              <label key={k} className="block px-1 pb-1"><span className="block px-1 text-[11px] text-slate-500">{label}</span>
                <input aria-label={label} className={cx(cellInput, "rounded border border-line-soft")} value={h[k] ?? ""} onChange={(e) => setHeader(k, e.target.value)} />
              </label>
            ))}
          </div>
        </div>
      </div>

      <table className="mt-4 w-full border-collapse">
        <colgroup><col className="w-[42%]" /><col className="w-[18%]" /><col className="w-[40%]" /></colgroup>
        <tbody>
          <tr><td className="border border-line px-2 py-1.5">Does this trial affect another product?</td>
            <td className={td}><YesNo label="Affects another product" value={v.affects?.value} onChange={(x) => setCell("affects", "value", x)} /></td>
            <td className={td}><Text label="Which product" placeholder={v.affects?.value === "yes" ? "If yes, which product?" : ""} value={v.affects?.remarks} onChange={(x) => setCell("affects", "remarks", x)} /></td></tr>
          <tr><td className="border border-line px-2 py-1.5">Is this trial repetitive?</td>
            <td className={td}><YesNo label="Repetitive" value={v.repetitive?.value} onChange={(x) => setCell("repetitive", "value", x)} /></td>
            <td className={td}><Text label="How many times" placeholder={v.repetitive?.value === "yes" ? "If yes, how many times?" : ""} value={v.repetitive?.remarks} onChange={(x) => setCell("repetitive", "remarks", x)} /></td></tr>
        </tbody>
      </table>

      <H>Processing information</H>
      <div className="border border-line">
        <p className="border-b border-line bg-slate-50 px-2 py-1.5 text-xs font-semibold text-slate-600">Process flow diagram and agreed sample sizes in each step</p>
        <Area label="Process flow and sample sizes" value={h.process_flow} onChange={(x) => setHeader("process_flow", x)} rows={3} placeholder="e.g. Injection (preform, 200 pcs) → Blow moulding (150 pcs) → Screen printing (100 pcs)" />
        <Photos section="flow" label="Add diagram" p={photoProps} />
      </div>
      <table className="mt-3 w-full border-collapse">
        <thead><tr><th className={th}>Process</th><th className={cx(th, "w-[26%]")}>Start date &amp; time</th><th className={cx(th, "w-[26%]")}>End date &amp; time</th>{editable && <th className={cx(th, "no-print w-8")} />}</tr></thead>
        <tbody>{list("processes").map((r, i) => (
          <tr key={i}><td className={td}><Text label="Process" value={r.process} onChange={(x) => setRow("processes", i, "process", x)} /></td>
            <td className={td}><Text label="Start" type="datetime-local" value={r.start} onChange={(x) => setRow("processes", i, "start", x)} /></td>
            <td className={td}><Text label="End" type="datetime-local" value={r.end} onChange={(x) => setRow("processes", i, "end", x)} /></td><RowTools k="processes" i={i} /></tr>
        ))}</tbody>
      </table>
      <AddRow k="processes" text="Add process" />

      <H>Summary of trial observations</H>
      <table className="w-full border-collapse">
        <thead><tr><th className={cx(th, "w-[30%]")}>Process</th><th className={th}>Trial observations &amp; key learnings</th>{editable && <th className={cx(th, "no-print w-8")} />}</tr></thead>
        <tbody>{list("observations").map((r, i) => (
          <tr key={i}><td className={td}><Text label="Process" value={r.process} onChange={(x) => setRow("observations", i, "process", x)} /></td>
            <td className={td}><Area label="Observations" value={r.notes} onChange={(x) => setRow("observations", i, "notes", x)} /></td><RowTools k="observations" i={i} /></tr>
        ))}</tbody>
      </table>
      <AddRow k="observations" text="Add observation" />

      <H>Further actions required</H>
      <table className="w-full border-collapse">
        <thead><tr><th className={th}>Actions required</th><th className={cx(th, "w-[28%]")}>Person responsible</th><th className={cx(th, "w-[20%]")}>Timeline</th>{editable && <th className={cx(th, "no-print w-8")} />}</tr></thead>
        <tbody>{list("actions").map((r, i) => (
          <tr key={i}><td className={td}><Area label="Action" value={r.action} onChange={(x) => setRow("actions", i, "action", x)} rows={1} /></td>
            <td className={td}><Text label="Person responsible" value={r.person} onChange={(x) => setRow("actions", i, "person", x)} /></td>
            <td className={td}><DateText label="Timeline" value={r.timeline} onChange={(x) => setRow("actions", i, "timeline", x)} /></td><RowTools k="actions" i={i} /></tr>
        ))}</tbody>
      </table>
      <AddRow k="actions" text="Add action" />

      <div className="break-inside-avoid">
        <H>Product approval to progress to launch</H>
        <p className="mb-2 text-xs text-slate-500">Formally note if the product is approved to progress to launch, requires actions and re-trialling, or should be abandoned.</p>
        <div role="radiogroup" aria-label="Trial outcome" className="grid gap-px border border-line bg-line sm:grid-cols-2">
          {MPT_OUTCOMES.map((o) => (
            <button key={o.id} type="button" role="radio" aria-checked={d.outcome === o.id}
              onClick={() => change((x) => ({ ...x, outcome: x.outcome === o.id ? "" : o.id }))}
              className={cx("flex items-start gap-2 bg-white px-3 py-2.5 text-left text-[13px] disabled:cursor-default", d.outcome === o.id && "bg-brand-50")}>
              <span className={cx("mt-0.5 grid size-4 shrink-0 place-items-center rounded border", d.outcome === o.id ? "border-brand-600 bg-brand-600 text-white" : "border-slate-300")}>
                {d.outcome === o.id && <svg viewBox="0 0 12 12" className="size-3"><path d="M2.5 6.5l2.2 2.2L9.5 3.8" fill="none" stroke="currentColor" strokeWidth="1.8" /></svg>}
              </span>
              {o.label}
            </button>
          ))}
        </div>
        <div className="mt-3 border border-line">
          <p className="px-2 pt-1.5 text-xs font-semibold text-slate-600">Specify the way forward (if option 2 or 3 is selected):</p>
          <Area label="Way forward" value={h.way_forward} onChange={(x) => setHeader("way_forward", x)} rows={2} />
        </div>
      </div>

      <SignTable kind="mpt" title="Sign-off" />
    </>
  );
}
