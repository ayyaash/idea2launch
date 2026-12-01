import { useCallback, useEffect, useState } from "react";
import { Check, Copy, ExternalLink, PenLine, Plus, Send, Trash2, X } from "lucide-react";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import { deptSlotFor, finalSlots, orderSignoffs, signDepartments, signoffName, slotDept, trialFormKind, type Signoff } from "../lib/trialForms";
import type { Trial } from "../lib/types";
import { Button, Input, Modal, useConfirm } from "./ui";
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
  const ordered = orderSignoffs(kind, signoffs);
  const nameOf = (s: Signoff) => signoffName(kind, s);
  const done = signoffs.filter((s) => s.signed_at).length;
  const failed = signoffs.filter((s) => s.result === "failed").length;
  const isManager = me?.role === "admin" || me?.role === "manager";

  async function copy(s: Signoff) {
    const t = tokens[s.id];
    if (!t) return;
    await navigator.clipboard.writeText(signLink(t)).catch(() => {});
    setCopied(s.id);
    toast.success(`Link for ${nameOf(s)} copied`);
    setTimeout(() => setCopied((c) => (c === s.id ? null : c)), 2000);
  }
  async function remove(s: Signoff) {
    const ok = await confirm(s.signed_at
      ? { title: `Remove ${s.signer_name}'s signature?`, text: `The ${nameOf(s)} signature, OK / Failed and remarks are deleted. Their uploaded files stay on the form. You can ask them to sign again with a new link.`, confirm: "Remove signature", danger: true }
      : { title: `Cancel the link for ${nameOf(s)}?`, text: "The link stops working. You can create a new one later.", confirm: "Cancel link", danger: true });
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
        <p className="mt-1 text-xs text-slate-500">Pick the departments that should sign: one person each, and you can add another person from a department. Each person gets their own link, with no login, and only the people picked show on the form. Approved by signs after the departments.</p>
      )}
      {ordered.length > 0 && (
        <ul className="mt-3 divide-y divide-line-soft rounded-lg ring-1 ring-line-soft">
          {ordered.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-ink">{nameOf(s)}</p>
                <p className="text-xs text-slate-500">
                  {s.signed_at
                    ? <>Signed by {s.signer_name} · <span className={s.result === "failed" ? "font-semibold text-red-600" : "font-semibold text-emerald-600"}>{s.result === "failed" ? "Failed" : "OK"}</span></>
                    : <>Waiting{s.requested_name ? ` for ${s.requested_name}` : " (anyone with the link)"}</>}
                </p>
              </div>
              {!s.signed_at && tokens[s.id] && (
                <>
                  <Button size="sm" variant="secondary" icon={copied === s.id ? <Check className="size-4" /> : <Copy className="size-4" />} onClick={() => copy(s)}>{copied === s.id ? "Copied" : "Copy link"}</Button>
                  <a href={signLink(tokens[s.id])} target="_blank" rel="noopener noreferrer" title="Open the link" aria-label={`Open the link for ${nameOf(s)}`}
                    className="grid size-8 place-items-center rounded-lg text-slate-500 ring-1 ring-slate-300 hover:bg-slate-50 hover:text-ink"><ExternalLink className="size-4" /></a>
                </>
              )}
              {((!s.signed_at && canAsk) || (s.signed_at && isManager)) && (
                <button type="button" onClick={() => remove(s)} title={s.signed_at ? "Remove signature" : "Cancel link"} aria-label={s.signed_at ? `Remove ${nameOf(s)} signature` : `Cancel ${nameOf(s)} link`}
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

/** A person to ask, not asked yet: the department (or Approved / Authorized by slot) and the name typed. */
interface Pick { key: string; dept?: string; final?: string; name: string; on: boolean }

function AskModal({ trial, signoffs, onClose, onDone }: { trial: Trial; signoffs: Signoff[]; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const kind = trialFormKind(trial)!;
  const deps = signDepartments(kind);
  const finals = finalSlots(kind);
  const asked = (dept: string) => orderSignoffs(kind, signoffs).filter((s) => !s.final && slotDept(kind, s.slot)?.id === dept);
  // one empty row for each department not asked yet, and for Approved / Authorized by
  const [picks, setPicks] = useState<Pick[]>(() => [
    ...deps.filter((d) => !asked(d.id).length).map((d) => ({ key: d.id, dept: d.id, name: "", on: false })),
    ...finals.filter((f) => !signoffs.some((s) => s.slot === f.slot)).map((f) => ({ key: f.slot, final: f.slot, name: "", on: false })),
  ]);
  const [busy, setBusy] = useState(false);
  const count = picks.filter((p) => p.on).length;
  const setPick = (key: string, patch: Partial<Pick>) => setPicks((ps) => ps.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  const addPerson = (dept: string) => setPicks((ps) => [...ps, { key: crypto.randomUUID(), dept, name: "", on: true }]);

  async function submit() {
    const taken = signoffs.map((s) => s.slot);
    const list = picks.filter((p) => p.on).map((p) => {
      const slot = p.final ? finals.find((f) => f.slot === p.final)! : deptSlotFor(deps.find((d) => d.id === p.dept)!, taken);
      taken.push(slot.slot);
      return { slot: slot.slot, label: slot.label, final: slot.final, name: p.name.trim() };
    });
    if (!list.length) { toast.error("Pick at least one department."); return; }
    setBusy(true);
    const { error } = await supabase.rpc("request_trial_esign", { p_trial: trial.id, p_slots: list });
    setBusy(false);
    if (error) { toast.error(errorText(error)); return; }
    toast.success(list.length > 1 ? `${list.length} sign links ready. Copy each one and send it to that person.` : "Sign link ready. Copy it and send it to that person.");
    onDone();
  }

  const row = (p: Pick, label: string, extra?: boolean) => (
    <div key={p.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <label className="flex min-w-44 flex-1 items-center gap-2.5 text-sm">
        <input type="checkbox" className="size-4 accent-[var(--color-cta)]" checked={p.on} onChange={(e) => setPick(p.key, { on: e.target.checked })} />
        <span className={extra ? "text-slate-600" : "font-medium text-ink"}>{label}</span>
        {p.final && <span className="text-xs text-slate-500">after the departments</span>}
      </label>
      <Input aria-label={`Who should sign for ${label}`} placeholder="Name (optional)" className="h-8 w-full text-sm sm:w-52"
        value={p.name} onChange={(e) => setPick(p.key, { name: e.target.value, on: true })} />
      {extra && (
        <button type="button" onClick={() => setPicks((ps) => ps.filter((x) => x.key !== p.key))} aria-label="Remove this person" className="text-slate-400 hover:text-red-600"><X className="size-4" /></button>
      )}
    </div>
  );

  return (
    <Modal open top wide onClose={onClose} title="Ask for signatures"
      footer={<>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} disabled={!count} onClick={submit}>{count > 1 ? `Create ${count} links` : "Create link"}</Button>
      </>}>
      <p className="mb-3 text-sm text-slate-600">Tick the departments that should sign. One person signs for each; use Add another person if a second person from that department should sign too. Only the people you pick show on the form. Type a name to say who should sign, or leave it empty for anyone in that department.</p>
      <div className="mb-2 flex gap-3 text-xs font-semibold">
        <button type="button" className="text-cta hover:text-cta-hover" onClick={() => setPicks((ps) => ps.map((p) => ({ ...p, on: true })))}>Select all</button>
        <button type="button" className="text-slate-500 hover:text-ink" onClick={() => setPicks((ps) => ps.map((p) => ({ ...p, on: false })))}>Clear</button>
      </div>
      <ul className="divide-y divide-line-soft rounded-lg ring-1 ring-line-soft">
        {deps.map((d) => {
          const done = asked(d.id);
          const mine = picks.filter((p) => p.dept === d.id);
          return (
            <li key={d.id} className="space-y-1.5 px-3 py-2">
              {done.length > 0 && <p className="text-sm font-medium text-ink">{d.name}</p>}
              {done.map((s) => (
                <p key={s.id} className="pl-1 text-xs text-slate-500">
                  {s.signed_at ? <span className="text-emerald-600">Signed by {s.signer_name}</span> : <>Link already sent{s.requested_name ? ` to ${s.requested_name}` : ""}</>}
                </p>
              ))}
              {mine.map((p, i) => row(p, done.length || i > 0 ? "Another person" : d.name, done.length > 0 || i > 0))}
              <button type="button" onClick={() => addPerson(d.id)} className="flex items-center gap-1 pl-1 text-xs font-semibold text-cta hover:text-cta-hover">
                <Plus className="size-3.5" /> Add {done.length || mine.length ? "another person" : `a person from ${d.name}`}
              </button>
            </li>
          );
        })}
        {finals.map((f) => {
          const s = signoffs.find((x) => x.slot === f.slot);
          const p = picks.find((x) => x.final === f.slot);
          return (
            <li key={f.slot} className="px-3 py-2">
              {p ? row(p, f.label) : (
                <p className="text-sm"><span className="font-medium text-ink">{f.label}</span>{" "}
                  <span className="text-xs text-slate-500">{s?.signed_at ? <span className="text-emerald-600">Signed by {s.signer_name}</span> : `Link already sent${s?.requested_name ? ` to ${s.requested_name}` : ""}`}</span></p>
              )}
            </li>
          );
        })}
      </ul>
    </Modal>
  );
}
