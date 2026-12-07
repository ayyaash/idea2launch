import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { format } from "date-fns";
import { FileText, Paperclip, Trash2, Upload } from "lucide-react";
import { isImageFile, isPdfFile, type FormFile } from "../lib/trialForms";

/** Short-lived links for showing private files (photos, attachments). */
export function useSignedUrls(client: SupabaseClient, paths: string[]) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = paths.join("|");
  useEffect(() => {
    const missing = paths.filter((p) => !urls[p]);
    if (!missing.length) return;
    let live = true;
    client.storage.from("attachments").createSignedUrls(missing, 3600).then(({ data }) => {
      if (!live || !data) return;
      setUrls((u) => ({ ...u, ...Object.fromEntries(data.filter((x) => x.signedUrl && x.path).map((x) => [x.path!, x.signedUrl as string])) }));
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, client]);
  return urls;
}

export const fileSize = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const uploadedLine = (f: FormFile) => `Uploaded by ${f.uploaded_by_name || "someone"} on ${format(new Date(f.created_at), "d MMM yyyy, HH:mm")}`;

/** The files attached to a form, under the paper (on screen only; Print adds them after the form). */
export function FormFiles({ files, urls, canAdd, onAdd, canRemove, onRemove, title = "Attachments", hint }: {
  files: FormFile[]; urls: Record<string, string>; canAdd?: boolean; onAdd?: (files: FileList) => void;
  canRemove?: (f: FormFile) => boolean; onRemove?: (f: FormFile) => void; title?: string; hint?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  if (!files.length && !canAdd) return null;
  return (
    <section className="no-print mx-auto mt-4 max-w-4xl rounded-xl bg-white p-4 ring-1 ring-line sm:px-6">
      <div className="flex items-center gap-2">
        <Paperclip className="size-4 text-slate-500" />
        <h3 className="flex-1 text-sm font-semibold text-ink">{title}{files.length ? ` (${files.length})` : ""}</h3>
        {canAdd && onAdd && (
          <>
            <button type="button" onClick={() => ref.current?.click()} className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-cta ring-1 ring-slate-300 hover:bg-slate-50">
              <Upload className="size-3.5" /> Add file
            </button>
            <input ref={ref} type="file" multiple className="hidden" onChange={(e) => { if (e.target.files?.length) onAdd(e.target.files); e.target.value = ""; }} />
          </>
        )}
      </div>
      <p className="mt-0.5 text-xs text-slate-500">{hint ?? "Pictures and documents added here, or with a department's remarks. They print after the form, each with who uploaded it."}</p>
      {files.length > 0 && (
        <ul className="mt-3 grid gap-2 sm:grid-cols-2">
          {files.map((f) => (
            <li key={f.id} className="group flex items-center gap-3 rounded-lg p-2 ring-1 ring-line-soft">
              <a href={urls[f.path]} target="_blank" rel="noopener noreferrer" className="shrink-0">
                {isImageFile(f) && urls[f.path]
                  ? <img src={urls[f.path]} alt="" className="size-12 rounded-md object-cover ring-1 ring-line" />
                  : <span className="grid size-12 place-items-center rounded-md bg-slate-100 text-slate-500"><FileText className="size-5" /></span>}
              </a>
              <div className="min-w-0 flex-1">
                <a href={urls[f.path]} target="_blank" rel="noopener noreferrer" className="block truncate text-sm font-medium text-ink hover:underline">{f.name}</a>
                <p className="truncate text-xs text-slate-500">{uploadedLine(f)} · {fileSize(f.size)}</p>
              </div>
              {canRemove?.(f) && onRemove && (
                <button type="button" onClick={() => onRemove(f)} aria-label={`Remove ${f.name}`} className="grid size-7 shrink-0 place-items-center rounded-md text-slate-400 hover:bg-red-50 hover:text-red-600">
                  <Trash2 className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/* ---------- printing attachments after the form ---------- */

// Attached PDFs are drawn as page pictures before printing (browsers can't print a PDF inside a page).
let pdfPages: Record<string, string[]> = {};
let preparingNow = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

async function renderPdf(url: string): Promise<string[]> {
  const pdfjs = await import("pdfjs-dist");
  const worker = (await import("pdfjs-dist/build/pdf.worker.min.mjs?url")).default;
  pdfjs.GlobalWorkerOptions.workerSrc = worker;
  const doc = await pdfjs.getDocument(url).promise;
  const out: string[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, 40); i++) {
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 1.6 });
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport, canvas } as Parameters<typeof page.render>[0]).promise;
    out.push(canvas.toDataURL("image/jpeg", 0.85));
  }
  return out;
}

export function usePrintFiles() {
  const preparing = useSyncExternalStore(subscribe, () => preparingNow);
  async function prepare(files: FormFile[], urls: Record<string, string>) {
    const todo = files.filter((f) => isPdfFile(f) && urls[f.path] && !pdfPages[f.path]);
    if (todo.length) {
      preparingNow = true; emit();
      for (const f of todo) {
        try { pdfPages = { ...pdfPages, [f.path]: await renderPdf(urls[f.path]) }; }
        catch { pdfPages = { ...pdfPages, [f.path]: [] }; }
      }
      preparingNow = false; emit();
    }
    // let the pages render, and wait for every picture in them
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 50)));
    const imgs = Array.from(document.querySelectorAll<HTMLImageElement>(".print-files img"));
    await Promise.all(imgs.map((img) => (img.complete ? null : img.decode().catch(() => null))));
  }
  return { prepare, preparing };
}

/**
 * One printed page for an attachment: a fixed-height box, shorter than the printable area of A4 and Letter,
 * whose picture shrinks to fit. A picture taller than the page used to spill onto a page of its own,
 * leaving a blank page (only the caption) between attached PDF pages.
 */
const PAGE = "print-page break-before-page break-inside-avoid flex h-[240mm] flex-col overflow-hidden";
const PIC = "mx-auto min-h-0 w-full flex-1 object-contain";

/** Only on paper: each attachment on its own page after the form, saying who uploaded it. */
export function PrintFiles({ files, urls }: { files: FormFile[]; urls: Record<string, string> }) {
  const pages = useSyncExternalStore(subscribe, () => pdfPages);
  if (!files.length) return null;
  return (
    <div className="print-files hidden print:block">
      {files.map((f, n) => {
        const head = (
          <div className="mb-3 shrink-0 border-b border-slate-300 pb-2 text-[12px] text-black">
            <p className="font-semibold">Attachment {n + 1} of {files.length}: {f.name}</p>
            <p>{uploadedLine(f)}</p>
          </div>
        );
        if (isImageFile(f)) {
          return (
            <section key={f.id} className={PAGE}>
              {head}
              {urls[f.path] && <img src={urls[f.path]} alt={f.name} className={PIC} />}
            </section>
          );
        }
        const pdf = isPdfFile(f) ? pages[f.path] : undefined;
        if (pdf?.length) {
          return pdf.map((src, i) => (
            <section key={`${f.id}-${i}`} className={PAGE}>
              {i === 0 ? head : <p className="mb-2 shrink-0 text-[11px] text-slate-600">{f.name}, page {i + 1}</p>}
              <img src={src} alt={`${f.name} page ${i + 1}`} className={PIC} />
            </section>
          ));
        }
        return (
          <section key={f.id} className="break-before-page">
            {head}
            <p className="text-[12px] text-slate-700">This file ({fileSize(f.size)}) can't be shown on paper. Open it from the trial form in Idea2Launch.</p>
          </section>
        );
      })}
    </div>
  );
}
