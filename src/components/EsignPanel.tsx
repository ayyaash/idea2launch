import { useCallback, useEffect, useState } from "react";
import { Check, Copy, ExternalLink, PenLine, Send, Trash2 } from "lucide-react";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import { signSlots, trialFormKind, type Signoff } from "../lib/trialForms";
import type { Trial } from "../lib/types";
import { Button, Input, Modal, cx, useConfirm } from "./ui";
import { useToast } from "./Toast";

export const signLink = (token: string) => `${window.location.origin}/sign/${token}`;

/**
 * E-sign on a trial form: ask departments to sign (one unique link each), see who has signed,
 * copy or cancel links. Not printed.
 */
export function EsignPanel({ trial, signoffs, canAsk, onChanged }: { trial: Trial; signoffs: Signoff[]; canAsk: boolean; onChanged: () => void }) {
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const kind = trialFormKind(trial);
  const [tokens, setTokens] = useState<Record<string, string>>({});
  const [asking, setAsking] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const loadTokens = useCallback(async () => {
    if (!canAsk) return;
    const { data } = await supabase.rpc("trial_signoff_links", { p_trial: trial.id });
    setTokens(Object.fromEntries(((data ?? []) as { id: string; token: string }[]).map((x) => [x.id, x.token])));
  }, [canAsk, trial.id]);
  useEffect(() => { loadTokens(); }, [loadTokens, signoffs.length]);

  if (!kind) return null;
  const slots = signSlots(kind);
  const ordered = [...signoffs].sort((a, b) => slots.findIndex((x) => x.slot === a.slot) - slots.findIndex((x) => x.slot === b.slot));
  const done = signoffs.filter((s) => s.signed_at).length;
  const failed = signoffs.filter((s) => s.result === "failed").length;
  const isManager = me?.role === "admin" || me?.role === "manager";

  async function copy(s: Signoff) {
    const t = tokens[s.id];
    if (!t) return;
    await navigator.clipboard.writeText(signLink(t)).catch(() => {});
    setCopied(s.id);
    toast.success(`Link for ${s.slot_label} copied`);
    setTimeout(() => setCopied((c) => (c === s.id ? null : c)), 2000);
  }
  async function remove(s: Signoff) {
    const ok = await confirm(s.signed_at
      ? { title: `Remove ${s.signer_name}'s signature?`, text: `The ${s.slot_label} signature, OK / Failed and remarks are deleted. Their uploaded files stay on the form. You can ask them to sign again with a new link.`, confirm: "Remove signature", danger: true }
      : { title: `Cancel the link for ${s.slot_label}?`, text: "The link stops working. You can create a new one later.", confirm: "Cancel link", danger: true });
    if (!ok) return;
    const { error } = await supabase.rpc("remove_trial_signoff", { p_id: s.id });
    if (error) { toast.error(errorText(error)); return; }
    onChanged();
  }

  if (!signoffs.length && !canAsk) return null;
  return (
    <section className="no-print mx-auto mb-4 max-w-4xl rounded-xl bg-white p-4 ring-1 ring-line sm:px-6">
      <div className="flex flex-wrap items-center gap-2">
        <PenLine className="size-4 text-slate-500" />
        <h3 className="flex-1 text-sm font-semibold text-ink">
          Signatures
          {signoffs.length > 0 && <span className="ml-2 font-normal text-slate-500">{done} of {signoffs.length} signed{failed ? ` · ${failed} marked Failed` : ""}</span>}
        </h3>
        {canAsk && <Button size="sm" variant={signoffs.length ? "secondary" : "primary"} icon={<Send className="size-4" />} onClick={() => setAsking(true)}>Ask for signatures</Button>}
      </div>
      {!signoffs.length && (
        <p className="mt-1 text-xs text-slate-500">Pick the departments that should sign. Each gets its own link. Whoever opens it can fill in only that department's remarks and signature, with no login. Approved by signs after the departments.</p>
      )}
      {ordered.length > 0 && (
        <ul className="mt-3 divide-y divide-line-soft rounded-lg ring-1 ring-line-soft">
          {ordered.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{s.slot_label}</p>
                <p className="text-xs text-slate-500">
                  {s.signed_at
                    ? <>Signed by {s.signer_name} · <span className={s.result === "failed" ? "font-semibold text-red-600" : "font-semibold text-emerald-600"}>{s.result === "failed" ? "Failed" : "OK"}</span></>
                    : <>Waiting{s.requested_name ? ` for ${s.requested_name}` : " (anyone with the link)"}</>}
                </p>
              </div>
              {!s.signed_at && tokens[s.id] && (
                <>
                  <Button size="sm" variant="secondary" icon={copied === s.id ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={() => copy(s)}>{copied === s.id ? "Copied" : "Copy link"}</Button>
                  <a href={signLink(tokens[s.id])} target="_blank" rel="noopener noreferrer" title="Open the link" aria-label={`Open the link for ${s.slot_label}`}
                    className="grid size-8 place-items-center rounded-lg text-slate-500 ring-1 ring-slate-300 hover:bg-slate-50 hover:text-ink"><ExternalLink className="size-4" /></a>
                </>
              )}
              {((!s.signed_at && canAsk) || (s.signed_at && isManager)) && (
                <button type="button" onClick={() => remove(s)} title={s.signed_at ? "Remove signature" : "Cancel link"} aria-label={s.signed_at ? `Remove ${s.slot_label} signature` : `Cancel ${s.slot_label} link`}
                  className="grid size-8 place-items-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-red-600"><Trash2 className="size-4" /></button>
              )}
            </li>
          ))}
        </ul>
      )}
      {asking && <AskModal trial={trial} signoffs={signoffs} onClose={() => setAsking(false)} onDone={() => { setAsking(false); onChanged(); }} />}
    </section>
  );
}

function AskModal({ trial, signoffs, onClose, onDone }: { trial: Trial; signoffs: Signoff[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const kind = trialFormKind(trial)!;
  const slots = signSlots(kind);
  const existing = new Map(signoffs.map((s) => [s.slot, s]));
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [names, setNames] = useState<Record<string, string>>(() => Object.fromEntries(signoffs.map((s) => [s.slot, s.requested_name])));
  const [busy, setBusy] = useState(false);
  const free = slots.filter((s) => !existing.get(s.slot)?.signed_at);
  const count = free.filter((s) => picked[s.slot]).length;
  // departments with two signers (General, MPT) show as one row with a tick per signer
  const groups: [string | undefined, typeof slots][] = [];
  for (const s of slots) {
    const last = groups[groups.length - 1];
    if (s.group && last?.[0] === s.group) last[1].push(s); else groups.push([s.group, [s]]);
  }

  async function submit() {
    const list = free.filter((s) => picked[s.slot]).map((s) => ({ slot: s.slot, label: s.label, final: s.final, name: (names[s.slot] ?? "").trim() }));
    if (!list.length) { toast.error("Pick at least one department."); return; }
    setBusy(true);
    const { error } = await supabase.rpc("request_trial_esign", { p_trial: trial.id, p_slots: list });
    setBusy(false);
    if (error) { toast.error(errorText(error)); return; }
    toast.success(list.length > 1 ? `${list.length} sign links ready. Copy each one and send it to that department.` : "Sign link ready. Copy it and send it to the department.");
    onDone();
  }

  return (
    <Modal open top wide onClose={onClose} title="Ask for signatures"
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={!count} onClick={submit}>{count > 1 ? `Create ${count} links` : "Create link"}</Button>
      </>}>
      <p className="mb-3 text-sm text-slate-600">Tick the departments that should sign. Each gets a unique link that only fills in its own area. Type a name to say who should sign, or leave it empty for anyone in that department.</p>
      <div className="mb-2 flex gap-3 text-xs font-semibold">
        <button type="button" className="text-cta hover:text-cta-hover" onClick={() => setPicked(Object.fromEntries(free.map((s) => [s.slot, true])))}>Select all</button>
        <button type="button" className="text-slate-500 hover:text-ink" onClick={() => setPicked({})}>Clear</button>
      </div>
      <ul className="divide-y divide-line-soft rounded-lg ring-1 ring-line-soft">
        {groups.map(([group, items]) => (
          <li key={group ?? items[0].slot} className="px-3 py-2">
            {group && <p className="mb-1 text-sm font-semibold text-ink">{group}</p>}
            <div className="space-y-1.5">{items.map((s) => {
              const ex = existing.get(s.slot);
              const signed = !!ex?.signed_at;
              return (
                <div key={s.slot} className={cx("flex flex-wrap items-center gap-x-3 gap-y-1.5", group && "pl-1", signed && "opacity-60")}>
                  <label className="flex min-w-44 flex-1 items-center gap-2.5 text-sm">
                    <input type="checkbox" className="size-4 accent-[var(--color-cta)]" disabled={signed} checked={!!picked[s.slot]}
                      onChange={(e) => setPicked((p) => ({ ...p, [s.slot]: e.target.checked }))} />
                    <span className={group ? "text-ink" : "font-medium text-ink"}>{s.role ?? s.label}</span>
                    {s.final && <span className="text-xs text-slate-500">after the departments</span>}
                    {signed ? <span className="text-xs text-emerald-600">Signed</span> : ex ? <span className="text-xs text-slate-500">Link already sent</span> : null}
                  </label>
                  {!signed && (
                    <Input aria-label={`Who should sign for ${s.label}`} placeholder="Name (optional)" className="h-8 w-full text-sm sm:w-52"
                      value={names[s.slot] ?? ""} onChange={(e) => { const v = e.target.value; setNames((n) => ({ ...n, [s.slot]: v })); setPicked((p) => ({ ...p, [s.slot]: true })); }} />
                  )}
                </div>
              );
            })}</div>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
