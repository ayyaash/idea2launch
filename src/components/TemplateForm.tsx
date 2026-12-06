import { DateInput } from "./DatePicker";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Copy, FolderKanban, Square } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
import type { Project } from "../lib/types";
import { Button, Field, Input, Modal, Select, Textarea, cx } from "./ui";
import { ProjectSearchSelect } from "./pickers";
import { isoDay } from "../lib/format";

/** Templates get a hidden code of their own (projects.code is required and unique): TPL-001, TPL-002… */
export function nextTemplateCode(codes: string[]) {
  const used = codes.map((c) => /^TPL-(\d+)$/i.exec(c)?.[1]).filter(Boolean).map(Number);
  return `TPL-${String((used.length ? Math.max(...used) : 0) + 1).padStart(3, "0")}`;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

type Draft = { name: string; description: string; category_id: string; start_date: string };

/** New or edit project template: a name, a category (required) and a description. Its tasks are added on the template's page. */
export function TemplateForm({ open, onClose, template }: { open: boolean; onClose: () => void; template?: Project }) {
  const store = useStore();
  const { me } = useAuth();
  const nav = useNavigate();
  const [d, setD] = useState<Draft | null>(null);
  const [copyFrom, setCopyFrom] = useState<"" | "project">("");
  const [sourceId, setSourceId] = useState("");
  const [keepOwners, setKeepOwners] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // fill once per opening: background refreshes must not wipe what's being typed
  const filledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!open) { filledFor.current = null; return; }
    const key = template?.id ?? "new";
    if (filledFor.current === key) return;
    filledFor.current = key;
    setErr(""); setCopyFrom(""); setSourceId(""); setKeepOwners(false);
    setD(template
      ? { name: template.name, description: template.description, category_id: template.category_id ?? "", start_date: template.start_date ?? "" }
      : { name: "", description: "", category_id: "", start_date: isoDay(new Date()) });
  }, [open, template]);

  if (!d) return null;
  const source = sourceId ? store.projectById.get(sourceId) : undefined;
  const srcTasks = source ? store.tasks.filter((t) => t.project_id === source.id) : [];
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD({ ...d, [k]: v });

  function pickSource(id: string) {
    setSourceId(id);
    const p = id ? store.projectById.get(id) : undefined;
    if (p && d) setD({ ...d, name: d.name || p.name, description: d.description || p.description, category_id: d.category_id || (p.category_id ?? ""), start_date: p.start_date ?? d.start_date });
  }

  async function save() {
    if (!d) return;
    if (!d.name.trim()) { setErr("Give the template a name."); return; }
    if (!d.category_id) { setErr("Pick a category for the template."); return; }
    if (copyFrom && !source) { setErr("Pick the project to copy, or choose Blank."); return; }
    setBusy(true);
    const fields = { name: d.name.trim(), description: d.description, category_id: d.category_id, start_date: d.start_date || null };
    if (template) {
      const ok = await store.patchProject(template.id, fields);
      setBusy(false);
      if (ok) onClose();
      return;
    }
    const code = nextTemplateCode(store.projectCodes);
    let newId: string | null = null;
    if (source) {
      newId = await store.mutate<string>(() => supabase.rpc("copy_project", {
        p_project: source.id, p_code: code, p_name: fields.name, p_start: fields.start_date,
        p_lead: me?.id ?? null, p_keep_people: keepOwners, p_as_template: true, p_category: d.category_id,
      }), { success: "Template created" });
      if (newId) {
        await supabase.from("projects").update({ description: fields.description }).eq("id", newId);
        await store.refresh();
      }
    } else {
      const created = await store.mutate(() => supabase.from("projects").insert({
        ...fields, code, is_template: true, status: "planning", lead_id: me?.id ?? null,
      }).select("id").single(), { success: "Template created. Now add its tasks." });
      newId = created ? (created as { id: string }).id : null;
    }
    setBusy(false);
    if (newId) { onClose(); nav(`/templates/${newId}`); }
  }

  return (
    <Modal open={open} onClose={onClose} title={template ? "Edit template" : "New project template"} wide
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>{template ? "Save changes" : "Create template"}</Button></>}>
      {!template && (
        <div className="mb-4 rounded-lg bg-slate-50 p-3 ring-1 ring-line">
          <p className="mb-1.5 text-sm font-medium text-slate-700">Start from</p>
          <div className="grid grid-cols-2 gap-1 rounded-lg bg-slate-200/60 p-0.5" role="radiogroup" aria-label="Start from">
            {([["", "Blank", Square], ["project", "Copy of a project", FolderKanban]] as ["" | "project", string, typeof Square][]).map(([v, l, Icon]) => (
              <button key={v || "blank"} type="button" role="radio" aria-checked={copyFrom === v} onClick={() => { setCopyFrom(v); if (!v) setSourceId(""); }}
                className={cx("flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] font-semibold", copyFrom === v ? "bg-white text-ink shadow-card ring-1 ring-line" : "text-slate-600 hover:text-ink")}>
                <Icon className={cx("size-4 shrink-0 max-sm:hidden", copyFrom === v ? "text-brand-500" : "text-slate-400")} /><span className="truncate">{l}</span>
              </button>
            ))}
          </div>
          {copyFrom === "project" && (
            <div className="mt-2.5 space-y-2 text-sm text-slate-600">
              <ProjectSearchSelect value={sourceId} onChange={pickSource} noneOption={false} label="Project to copy" placeholder="Pick a project to copy" />
              {source && (
                <>
                  <p className="flex items-start gap-1.5"><Copy className="mt-0.5 size-4 shrink-0 text-slate-400" />
                    <span>{plural(srcTasks.filter((t) => !t.parent_id).length, "task")}{srcTasks.some((t) => t.parent_id) ? ` and ${plural(srcTasks.filter((t) => t.parent_id).length, "subtask")}` : ""} {srcTasks.length === 1 ? "is" : "are"} copied with their dates and predecessors. The project itself is not changed.</span></p>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={keepOwners} onChange={(e) => setKeepOwners(e.target.checked)} className="size-4 accent-brand-500" />
                    Keep the task owners and collaborators
                  </label>
                </>
              )}
            </div>
          )}
        </div>
      )}
      <Field label="Template name"><Input autoFocus value={d.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. New pen development" /></Field>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Category" hint={store.categories.length ? undefined : "Admins can add categories in the Admin panel."}>
          <Select value={d.category_id} onChange={(e) => set("category_id", e.target.value)} aria-invalid={!!err && !d.category_id}>
            <option value="" disabled>Pick a category</option>
            {store.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <Field label="Day 1 of the plan" hint="Task dates count from this day. A new project moves them to its own start date.">
          <DateInput value={d.start_date} onChange={(e) => set("start_date", e.target.value)} />
        </Field>
      </div>
      <Field label="Description" className="mt-4">
        <Textarea value={d.description} onChange={(e) => set("description", e.target.value)} placeholder="What kind of project this template is for" />
      </Field>
      {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
    </Modal>
  );
}
