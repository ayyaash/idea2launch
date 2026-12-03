import { useCallback, useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import { ChevronRight, FlaskConical, Lock, Paperclip, PenLine, Search, X } from "lucide-react";
import { visitorClient } from "../lib/supabase";
import { formTitle, type TrialBundle } from "../lib/trialForms";
import { TRIAL_RESULT_LABEL, TRIAL_RESULT_STYLE, TRIAL_STATUS_LABEL, TRIAL_STATUS_STYLE } from "../lib/trials";
import type { Trial, TrialResult, TrialStatus } from "../lib/types";
import { PrintButton, SheetCtx, SheetFrame, TrialPaper, formWithDefaults } from "../components/TrialSheet";
import { FormFiles, PrintFiles, useSignedUrls } from "../components/FormFiles";
import { IconButton, Input, Spinner, cx } from "../components/ui";

interface Row {
  id: string; trial_no: string; mould: string; purpose: string; request_date: string; planned_date: string | null; actual_date: string | null;
  status?: TrialStatus; result: TrialResult; is_mpt: boolean; form_type: Trial["form_type"]; owner_name: string;
  project: { code: string; name: string } | null; signed: number; files: number;
}

const when = (r: Row) => r.actual_date ?? r.planned_date ?? r.request_date;

/** The share links (no login), read only: completed trials and their forms, or (plant) every trial of one plant. */
export default function SharedTrials({ token, plant }: { token: string; plant?: boolean }) {
  const db = visitorClient();
  const [rows, setRows] = useState<Row[] | null | false>(null);
  const [plantName, setPlantName] = useState("");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<string | null>(() => new URLSearchParams(window.location.search).get("trial"));

  useEffect(() => {
    db.rpc(plant ? "shared_plant_trials" : "shared_trials", { p_token: token }).then(({ data, error }) => {
      setRows(error || !data ? false : ((data as { trials: Row[] }).trials ?? []));
      if (data) setPlantName((data as { plant?: { name?: string } }).plant?.name ?? "");
    });
  }, [db, token, plant]);

  const show = (id: string | null) => {
    setOpen(id);
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("trial", id); else url.searchParams.delete("trial");
    window.history.replaceState(null, "", url);
  };

  const list = useMemo(() => {
    if (!rows) return [];
    const s = q.trim().toLowerCase();
    return s ? rows.filter((r) => [r.trial_no, r.mould, r.purpose, r.owner_name, r.project?.code, r.project?.name, formTitle(r)].join(" ").toLowerCase().includes(s)) : rows;
  }, [rows, q]);

  if (rows === null) return <Spinner label="Loading trials" />;
  if (rows === false) {
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas p-6">
        <div className="max-w-sm rounded-xl bg-white p-6 text-center ring-1 ring-line">
          <Lock className="mx-auto mb-2 size-6 text-slate-400" />
          <h1 className="text-base font-semibold text-ink">This link doesn't work</h1>
          <p className="mt-1 text-sm text-slate-600">Sharing may have been turned off, or a new link was made. Ask for the current link.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-5xl items-center gap-3 px-4 py-3">
          <span className="rounded-md bg-[#fff] px-2 py-1"><img src="/atlas-axillia.png" alt="Atlas Axillia" className="h-7 w-auto" /></span>
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-semibold text-ink">{plant ? `R&D trials · ${plantName}` : "Completed R&D trials"}</h1>
            <p className="text-xs text-slate-500">Read only. {plant ? "Every trial for this plant. " : ""}Open a trial to see its form, signatures and attachments.</p>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-5">
        <div className="relative mb-3 max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-slate-400" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search trials" className="pl-9" aria-label="Search trials" />
        </div>
        {!list.length ? (
          <p className="rounded-xl bg-white p-6 text-center text-sm text-slate-500 ring-1 ring-line">{rows.length ? "No trials match." : plant ? "No trials for this plant yet." : "No completed trials yet."}</p>
        ) : (
          <ul className="divide-y divide-line-soft overflow-hidden rounded-xl bg-white ring-1 ring-line">
            {list.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => show(r.id)} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50">
                  <span className="hidden w-24 shrink-0 text-xs text-slate-500 sm:block">{format(new Date(when(r)), "d MMM yyyy")}</span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink"><span className="mr-2 font-mono text-xs font-normal text-slate-500">{r.trial_no}</span>{r.mould || r.purpose || "Untitled trial"}</p>
                    <p className="truncate text-xs text-slate-500">
                      <span className="sm:hidden">{format(new Date(when(r)), "d MMM yyyy")} · </span>
                      {formTitle(r) || "No form"}{r.project ? ` · ${r.project.code} ${r.project.name}` : ""}{r.owner_name ? ` · ${r.owner_name}` : ""}
                    </p>
                  </div>
                  {r.signed > 0 && <span className="hidden items-center gap-1 text-xs text-slate-500 sm:flex" title="Signatures"><PenLine className="size-3.5" />{r.signed}</span>}
                  {r.files > 0 && <span className="hidden items-center gap-1 text-xs text-slate-500 sm:flex" title="Attachments"><Paperclip className="size-3.5" />{r.files}</span>}
                  {r.status && r.status !== "done" && <span className={cx("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1", TRIAL_STATUS_STYLE[r.status])}>{TRIAL_STATUS_LABEL[r.status]}</span>}
                  {r.result && <span className={cx("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", TRIAL_RESULT_STYLE[r.result])}>{TRIAL_RESULT_LABEL[r.result]}</span>}
                  <ChevronRight className="size-4 shrink-0 text-slate-400" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </main>
      {open && <SharedForm token={token} plant={plant} id={open} onClose={() => show(null)} />}
    </div>
  );
}

function SharedForm({ token, plant, id, onClose }: { token: string; plant?: boolean; id: string; onClose: () => void }) {
  const db = visitorClient();
  const [b, setB] = useState<TrialBundle | null | false>(null);
  const load = useCallback(async () => {
    const { data, error } = await db.rpc(plant ? "shared_plant_trial" : "shared_trial", { p_token: token, p_trial: id });
    setB(error || !data ? false : (data as TrialBundle));
  }, [db, token, id, plant]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const d = useMemo(() => (b ? formWithDefaults(b.trial, b.owner_name, b.project, b.plant) : {}), [b]);
  const urls = useSignedUrls(db, b ? [...(d.photos ?? []).map((p) => p.path), ...b.files.map((f) => f.path)] : []);
  const noop = () => {};
  const close = <IconButton label="Close" onClick={onClose}><X className="size-5" /></IconButton>;

  if (b === null) return <SheetFrame title="Trial form" actions={close}><Spinner label="Opening the form" /></SheetFrame>;
  if (b === false) return <SheetFrame title="Trial form" actions={close}><p className="mx-auto max-w-md rounded-xl bg-white p-6 text-center text-sm text-slate-600 ring-1 ring-line">This trial can't be shown.</p></SheetFrame>;
  const hasForm = b.trial.is_mpt || !!b.trial.form_type;
  return (
    <SheetFrame title={hasForm ? `Trial form · ${formTitle(b.trial)}` : "Trial"} subtitle={`${b.trial.trial_no} · ${b.trial.mould || "Untitled trial"}`}
      actions={<>{hasForm && <PrintButton files={b.files} urls={urls} />}{close}</>}>
      <SheetCtx.Provider value={{ headers: b.headers, signoffs: b.signoffs }}>
        {hasForm
          ? <TrialPaper trial={b.trial} d={d} editable={false} change={noop} photoProps={{ photos: d.photos ?? [], urls, editable: false, onAdd: noop, onRemove: noop }} />
          : (
            <div className="mx-auto max-w-2xl rounded-xl bg-white p-6 text-sm ring-1 ring-line">
              <p className="flex items-center gap-2 font-semibold text-ink"><FlaskConical className="size-4" /> {b.trial.mould || "Untitled trial"}</p>
              {b.trial.purpose && <p className="mt-2 whitespace-pre-wrap text-slate-700">{b.trial.purpose}</p>}
              <p className="mt-3 text-xs text-slate-500">This trial was added before digital forms, so it has no form.</p>
            </div>
          )}
        <FormFiles files={b.files} urls={urls} />
        <PrintFiles files={b.files} urls={urls} />
      </SheetCtx.Provider>
    </SheetFrame>
  );
}
