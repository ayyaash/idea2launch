import { useEffect, useState } from "react";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import type { Signoff } from "../lib/trialForms";
import type { Trial } from "../lib/types";
import { SignaturePad } from "./SignaturePad";
import { Button, Modal, Textarea, cx, useConfirm } from "./ui";
import { useToast } from "./Toast";

/**
 * Sign an R&D part of a trial form inside the app: OK / Failed, remarks and a signature.
 * The name comes from the account. A signature can be saved and reused next time.
 */
export function InAppSignModal({ trial, signoff, waitingFor, onClose, onDone }: {
  trial: Trial; signoff: Signoff; waitingFor: string[]; onClose: () => void; onDone: () => void;
}) {
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const [result, setResult] = useState<"" | "ok" | "failed">("");
  const [remarks, setRemarks] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [useSaved, setUseSaved] = useState(false);
  const [drawn, setDrawn] = useState("");
  const [keep, setKeep] = useState(true);
  const [busy, setBusy] = useState(false);
  const blocked = signoff.final && waitingFor.length > 0;
  const label = signoff.slot_label;

  useEffect(() => {
    if (!me) return;
    supabase.from("saved_signatures").select("signature").eq("user_id", me.id).maybeSingle().then(({ data }) => {
      if (data?.signature) { setSaved(data.signature); setUseSaved(true); }
    });
  }, [me]);

  const sig = useSaved && saved ? saved : drawn;

  async function submit() {
    if (!result) { toast.error("Choose OK or Failed."); return; }
    if (result === "failed" && !remarks.trim()) { toast.error("Write why the trial failed in the remarks."); return; }
    if (!sig) { toast.error("Add your signature."); return; }
    const ok = await confirm({
      title: "Sign the form?",
      text: `You're signing as ${label}${result === "failed" ? " and marking the trial Failed" : ""}, as ${me?.full_name}. You can't change it after signing.`,
      confirm: "Sign", danger: result === "failed",
    });
    if (!ok) return;
    setBusy(true);
    const { error } = await supabase.rpc("sign_trial_in_app", { p_signoff: signoff.id, p_result: result, p_remarks: remarks.trim(), p_signature: sig });
    if (!error && keep && !useSaved && drawn && me) {
      await supabase.from("saved_signatures").upsert({ user_id: me.id, signature: drawn, updated_at: new Date().toISOString() });
    }
    setBusy(false);
    if (error) { toast.error(errorText(error)); return; }
    toast.success(`Signed as ${label}`);
    onDone();
  }

  return (
    <Modal open top onClose={onClose} title={`Sign as ${label}`}
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={blocked} onClick={submit}>Sign the form</Button>
      </>}>
      <p className="text-sm text-slate-600">
        Signing <b className="font-semibold text-ink">{trial.trial_no ? `${trial.trial_no} · ` : ""}{trial.mould || "this trial"}</b> as <b className="font-semibold text-ink">{me?.full_name}</b>. Read the form first.
      </p>
      {blocked && (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 ring-1 ring-amber-200">
          {label} signs after the departments. Still waiting for: {waitingFor.join(", ")}.
        </p>
      )}
      <div className="mt-4 grid gap-4">
        <div>
          <span className="mb-1 block text-sm font-medium text-ink">Is the trial OK for {label}?</span>
          <div role="radiogroup" className="flex flex-wrap gap-2">
            {([["ok", "OK"], ["failed", "Failed"]] as const).map(([v, t]) => (
              <button key={v} type="button" role="radio" aria-checked={result === v} disabled={blocked} onClick={() => setResult(v)}
                className={cx("rounded-lg px-4 py-2 text-sm font-semibold ring-1 disabled:opacity-50",
                  result === v ? (v === "ok" ? "bg-emerald-600 text-on-accent ring-emerald-600" : "bg-red-600 text-on-accent ring-red-600") : "bg-white text-slate-600 ring-slate-300 hover:text-ink")}>
                {t}
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="mb-1 block text-sm font-medium text-ink">Remarks{result === "failed" ? " (say why it failed)" : ""}</span>
          <Textarea rows={3} value={remarks} disabled={blocked} onChange={(e) => setRemarks(e.target.value)} placeholder="Comments on the trial" />
        </label>
        <div>
          <div className="mb-1 flex items-center gap-2">
            <span className="flex-1 text-sm font-medium text-ink">Signature</span>
            {saved && (
              <button type="button" className="text-xs font-semibold text-cta hover:text-cta-hover" onClick={() => setUseSaved((u) => !u)}>
                {useSaved ? "Draw a new one" : "Use my saved signature"}
              </button>
            )}
          </div>
          {useSaved && saved ? (
            <div className="rounded-lg bg-[#fff] p-2 ring-1 ring-slate-300">
              <img src={saved} alt="Your saved signature" className="mx-auto block aspect-[3/1] w-full max-w-sm object-contain" />
            </div>
          ) : (
            <>
              <SignaturePad onChange={setDrawn} disabled={blocked} />
              <label className="mt-2 flex items-center gap-2 text-xs text-slate-600">
                <input type="checkbox" className="size-4 accent-[var(--color-cta)]" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
                Save this signature for next time
              </label>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
