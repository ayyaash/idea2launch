import { ThemeToggle } from "../components/ThemeToggle";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { format } from "date-fns";
import { CheckCircle2, FileText, Image as ImageIcon, Lock, PenLine, Trash2, Upload } from "lucide-react";
import { visitorClient, errorText } from "../lib/supabase";
import { formTitle, isImageFile, safeFileName, type FormFile, type TrialBundle } from "../lib/trialForms";
import { PrintButton, SheetCtx, SheetFrame, TrialPaper, formWithDefaults } from "../components/TrialSheet";
import { FormFiles, PrintFiles, fileSize, useSignedUrls } from "../components/FormFiles";
import { SignaturePad } from "../components/SignaturePad";
import { Button, Input, Spinner, Textarea, cx, useConfirm } from "../components/ui";
import { useToast } from "../components/Toast";

type SignBundle = TrialBundle & {
  me: { id: string; slot: string; slot_label: string; final: boolean; requested_name: string; signed_at: string | null };
  waiting_for: string[];
};

/** The page a department's sign link opens (no login): the form, read only, and that department's part to fill in and sign. */
export default function SignTrial({ token }: { token: string }) {
  const db = visitorClient();
  const [b, setB] = useState<SignBundle | null | false>(null);
  const load = useCallback(async () => {
    const { data, error } = await db.rpc("esign_open", { p_token: token });
    setB(error || !data ? false : (data as SignBundle));
  }, [db, token]);
  useEffect(() => { load(); }, [load]);

  if (b === null) return <Spinner label="Opening the form" />;
  if (b === false) return <Gone />;
  return <SignView b={b} token={token} reload={load} />;
}

function Gone() {
  return (
    <div className="grid min-h-dvh place-items-center bg-canvas p-6">
      <ThemeToggle className="fixed top-3 right-3" />
      <div className="max-w-sm rounded-xl bg-white p-6 text-center ring-1 ring-line">
        <Lock className="mx-auto mb-2 size-6 text-slate-400" />
        <h1 className="text-base font-semibold text-ink">This sign link doesn't work</h1>
        <p className="mt-1 text-sm text-slate-600">It may have been cancelled, or a new link was sent. Ask the person who sent it for a new one.</p>
      </div>
    </div>
  );
}

function SignView({ b, token, reload }: { b: SignBundle; token: string; reload: () => Promise<void> }) {
  const db = visitorClient();
  const d = useMemo(() => formWithDefaults(b.trial, b.owner_name, b.project, b.plant), [b]);
  const urls = useSignedUrls(db, [...(d.photos ?? []).map((p) => p.path), ...b.files.map((f) => f.path)]);
  const signed = b.signoffs.find((s) => s.id === b.me.id);
  const part = useRef<HTMLDivElement>(null);
  const noop = () => {};
  const photoProps = { photos: d.photos ?? [], urls, editable: false, onAdd: noop, onRemove: noop };

  return (
    <SheetFrame
      title={`Sign as ${b.me.slot_label}`}
      subtitle={`${b.trial.trial_no} · ${formTitle(b.trial)} · ${b.trial.mould || "Untitled trial"}`}
      actions={<><PrintButton files={b.files} urls={urls} /><ThemeToggle /></>}>
      <SheetCtx.Provider value={{ headers: b.headers, signoffs: b.signoffs }}>
        <div className="no-print mx-auto mb-4 max-w-4xl rounded-xl bg-white p-4 ring-1 ring-line sm:px-6">
          {b.me.signed_at ? (
            <p className="flex items-start gap-2 text-sm text-ink">
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" />
              <span><b>{b.me.slot_label}</b> signed this form{signed ? ` (${signed.signer_name}, ${format(new Date(signed.signed_at!), "d MMM yyyy, HH:mm")})` : ""}. Thank you. You can keep this page to see the form, or print it.</span>
            </p>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <PenLine className="size-5 shrink-0 text-cta" />
              <p className="min-w-0 flex-1 text-sm text-ink">
                You've been asked to sign this trial form as <b>{b.me.slot_label}</b>{b.me.requested_name ? <> ({b.me.requested_name})</> : null}.
                Read the form, then add your remarks and signature at the bottom.
              </p>
              <Button size="sm" variant="primary" onClick={() => part.current?.scrollIntoView({ behavior: "smooth", block: "start" })}>Go to my part</Button>
            </div>
          )}
        </div>
        <TrialPaper trial={b.trial} d={d} editable={false} change={noop} photoProps={photoProps} />
        <FormFiles files={b.files} urls={urls} />
        {!b.me.signed_at && <div ref={part}><MyPart b={b} token={token} reload={reload} /></div>}
        <PrintFiles files={b.files} urls={urls} />
      </SheetCtx.Provider>
    </SheetFrame>
  );
}

function MyPart({ b, token, reload }: { b: SignBundle; token: string; reload: () => Promise<void> }) {
  const db = visitorClient();
  const toast = useToast();
  const confirm = useConfirm();
  const fileInput = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(b.me.requested_name);
  const [result, setResult] = useState<"" | "ok" | "failed">("");
  const [remarks, setRemarks] = useState("");
  const [sig, setSig] = useState("");
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const mine = b.files.filter((f) => f.signoff_id === b.me.id);
  const blocked = b.me.final && b.waiting_for.length > 0;

  async function addFiles(list: FileList) {
    if (!name.trim()) { toast.error("Type your name first, so the files show who added them."); return; }
    setUploading(true);
    let n = 0;
    for (const file of Array.from(list)) {
      const path = `trials/${b.trial.id}/esign/${crypto.randomUUID().slice(0, 8)}-${safeFileName(file.name)}`;
      const up = await db.storage.from("attachments").upload(path, file, { contentType: file.type || undefined });
      if (up.error) { toast.error(`${file.name}: ${errorText(up.error)}`); continue; }
      const { error } = await db.rpc("esign_add_file", { p_token: token, p_path: path, p_name: file.name, p_mime: file.type, p_size: file.size, p_uploader: name.trim() });
      if (error) { toast.error(errorText(error)); await db.storage.from("attachments").remove([path]); continue; }
      n++;
    }
    setUploading(false);
    if (n) { toast.success(n > 1 ? `${n} files added` : "File added"); await reload(); }
  }
  async function removeFile(f: FormFile) {
    if (!(await confirm({ title: `Remove ${f.name}?`, confirm: "Remove", danger: true }))) return;
    const { data: path, error } = await db.rpc("esign_remove_file", { p_token: token, p_file: f.id });
    if (error) { toast.error(errorText(error)); return; }
    // once the form no longer lists it, the file itself can be deleted too
    if (path) await db.storage.from("attachments").remove([path as string]);
    await reload();
  }
  async function submit() {
    if (!name.trim()) { toast.error("Type your name."); return; }
    if (!result) { toast.error("Choose OK or Failed."); return; }
    if (result === "failed" && !remarks.trim()) { toast.error("Write why the trial failed in the remarks."); return; }
    if (!sig) { toast.error("Add your signature."); return; }
    const ok = await confirm({
      title: "Sign the form?",
      text: `You're signing as ${b.me.slot_label}${result === "failed" ? " and marking the trial Failed" : ""}. You can't change it after signing.`,
      confirm: "Sign", danger: result === "failed",
    });
    if (!ok) return;
    setBusy(true);
    const { error } = await db.rpc("esign_submit", { p_token: token, p_name: name.trim(), p_result: result, p_remarks: remarks.trim(), p_signature: sig });
    setBusy(false);
    if (error) { toast.error(errorText(error)); return; }
    toast.success("Signed. Thank you.");
    await reload();
    window.scrollTo({ top: 0 });
    document.querySelector(".trial-sheet-scroll")?.scrollTo({ top: 0 });
  }

  return (
    <section className="no-print mx-auto mt-4 max-w-4xl scroll-mt-20 rounded-xl bg-white p-4 ring-2 ring-cta/40 sm:p-6" aria-label="Your part of the form">
      <h2 className="text-base font-semibold text-ink">Your part: {b.me.slot_label}</h2>
      {blocked && (
        <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
          {b.me.slot_label} signs after the departments. Still waiting for: {b.waiting_for.join(", ")}. Open this link again once they have signed.
        </p>
      )}
      <div className="mt-4 grid gap-4">
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-ink">Your name</span>
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" className="max-w-sm" />
        </label>

        <div>
          <span className="mb-1 block text-sm font-medium text-ink">{b.me.final ? `${b.me.slot_label}: is the trial OK?` : `Is the trial OK for ${b.me.slot_label}?`}</span>
          <div role="radiogroup" className="flex flex-wrap gap-2">
            {([["ok", "OK"], ["failed", "Failed"]] as const).map(([v, label]) => (
              <button key={v} type="button" role="radio" aria-checked={result === v} onClick={() => setResult(v)}
                className={cx("rounded-lg px-4 py-2 text-sm font-semibold ring-1",
                  result === v ? (v === "ok" ? "bg-emerald-600 text-white ring-emerald-600" : "bg-red-600 text-white ring-red-600") : "bg-white text-slate-600 ring-slate-300 hover:text-ink")}>
                {label}
              </button>
            ))}
          </div>
        </div>

        <label className="block">
          <span className="mb-1 block text-sm font-medium text-ink">Remarks{result === "failed" ? " (say why it failed)" : ""}</span>
          <Textarea rows={3} value={remarks} onChange={(e) => setRemarks(e.target.value)} placeholder="Comments on the trial" />
        </label>

        <div>
          <div className="mb-1 flex items-center gap-2">
            <span className="flex-1 text-sm font-medium text-ink">Pictures or documents (optional)</span>
            <button type="button" disabled={uploading} onClick={() => fileInput.current?.click()}
              className="flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold text-cta ring-1 ring-slate-300 hover:bg-slate-50 disabled:opacity-50">
              <Upload className="size-3.5" /> {uploading ? "Uploading…" : "Add files"}
            </button>
            <input ref={fileInput} type="file" multiple className="hidden" onChange={(e) => { if (e.target.files?.length) addFiles(e.target.files); e.target.value = ""; }} />
          </div>
          <p className="text-xs text-slate-500">They're attached to the form and printed after it, with your name.</p>
          {mine.length > 0 && (
            <ul className="mt-2 grid gap-1.5">
              {mine.map((f) => (
                <li key={f.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm ring-1 ring-line-soft">
                  {isImageFile(f) ? <ImageIcon className="size-4 text-slate-400" /> : <FileText className="size-4 text-slate-400" />}
                  <span className="min-w-0 flex-1 truncate">{f.name}</span>
                  <span className="text-xs text-slate-500">{fileSize(f.size)}</span>
                  <button type="button" onClick={() => removeFile(f)} aria-label={`Remove ${f.name}`} className="text-slate-400 hover:text-red-600"><Trash2 className="size-4" /></button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <span className="mb-1 block text-sm font-medium text-ink">Signature</span>
          <div className="max-w-md"><SignaturePad onChange={setSig} disabled={blocked} /></div>
        </div>

        <div className="flex justify-end border-t border-line-soft pt-4">
          <Button variant="primary" loading={busy} disabled={blocked} onClick={submit}>Sign the form</Button>
        </div>
      </div>
    </section>
  );
}
