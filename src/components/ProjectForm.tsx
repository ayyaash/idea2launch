import { useEffect, useRef, useState } from "react";
import { addDays, differenceInCalendarDays, parseISO } from "date-fns";
import { useNavigate } from "react-router-dom";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
import { canApprove } from "../lib/perms";
import { PRIORITIES, PRIORITY_LABEL, PRIORITY_MARK, PROJECT_STATUSES, PROJECT_STATUS_LABEL } from "../lib/format";
import type { Priority, Project, ProjectStatus } from "../lib/types";
import { Button, Field, Input, Modal, Select, Textarea, cx } from "./ui";
import { Copy, FileStack, FolderKanban, Square } from "lucide-react";
import { PersonSelect, ProjectSearchSelect } from "./pickers";
import { suggestCode } from "../lib/projectCode";

type Draft = Pick<Project, "code" | "name" | "description" | "category_id" | "status" | "priority" | "lead_id" | "start_date" | "end_date">;

type Source = "blank" | "template" | "project";

/** New or edit project. A new project can start from a template or from a copy of another project. */
export function ProjectForm({ open, onClose, project, fromTemplate }: { open: boolean; onClose: () => void; project?: Project; fromTemplate?: string }) {
  const store = useStore();
  const { me } = useAuth();
  const nav = useNavigate();
  const [d, setD] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  // New project only: start from a template or another project (its tasks and subtasks are copied).
  const [source, setSource] = useState<Source>("blank");
  const [templateId, setTemplateId] = useState("");
  const [keepPeople, setKeepPeople] = useState(true);
  // New project: the code follows the category and start year until someone types their own.
  const [autoCode, setAutoCode] = useState(true);
  const template = templateId ? store.projectById.get(templateId) : undefined;
  const shiftEnd = (tpl: Project | undefined, start: string | null) =>
    tpl?.end_date ? (tpl.start_date && start ? addDays(parseISO(tpl.end_date), differenceInCalendarDays(parseISO(start), parseISO(tpl.start_date))).toISOString().slice(0, 10) : tpl.end_date) : null;

  // Fill the form once each time it opens. The app refreshes its data in the background
  // (every 45 seconds and when the window regains focus); that must not wipe what's being typed.
  const filledFor = useRef<string | null>(null);
  useEffect(() => {
    if (!open) { filledFor.current = null; return; }
    const key = project?.id ?? "new";
    if (filledFor.current === key) return;
    filledFor.current = key;
    setErr("");
    setTemplateId("");
    setSource("blank");
    setKeepPeople(true);
    setAutoCode(true);
    const today = new Date().toISOString().slice(0, 10);
    const blank: Draft = {
      code: suggestCode(store.projectCodes, store.categories[0], today), name: "", description: "", category_id: store.categories[0]?.id ?? null,
      status: "planning", priority: "medium", lead_id: me && me.role !== "admin" && me.role !== "manager" ? me.id : null,
      start_date: today, end_date: null,
    };
    setD(project ? { ...project } : blank);
    // "Use template" opens the form with that template already picked
    if (!project && fromTemplate) { setSource("template"); applyTemplate(fromTemplate, blank, true); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, project, fromTemplate, store.projectCodes, store.categories, me]);

  if (!d) return null;
  const others = project ? store.projectCodes.filter((c) => c !== project.code) : store.projectCodes;
  const codeFor = (x: Draft) => suggestCode(others, x.category_id ? store.categoryById.get(x.category_id) : null, x.start_date);
  const withCode = (x: Draft) => (!project && autoCode ? { ...x, code: codeFor(x) } : x);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) =>
    setD(withCode({ ...d, [k]: v, ...(k === "start_date" && template ? { end_date: shiftEnd(template, v as string | null) } : {}) }));
  // Editing: if the category or start year changed, offer the matching code (the old one is kept unless chosen).
  const moved = project && (d.category_id !== project.category_id || (d.start_date ?? "").slice(0, 4) !== (project.start_date ?? "").slice(0, 4));
  const newCode = moved ? codeFor(d) : "";

  function applyTemplate(id: string, base: Draft, recode = autoCode) {
    setTemplateId(id);
    const tpl = id ? store.projectById.get(id) : undefined;
    if (!tpl) return;
    const x: Draft = {
      ...base,
      // a template's name describes the kind of project, so the new project gets its own name
      name: base.name || (tpl.is_template ? "" : `${tpl.name} (copy)`),
      description: base.description || tpl.description,
      category_id: tpl.category_id,
      lead_id: base.lead_id ?? (tpl.is_template ? null : tpl.lead_id),
      end_date: shiftEnd(tpl, base.start_date),
    };
    setD(!project && recode ? { ...x, code: suggestCode(store.projectCodes, x.category_id ? store.categoryById.get(x.category_id) : null, x.start_date) } : x);
  }
  const pickTemplate = (id: string) => { if (d) applyTemplate(id, d); };
  function pickSource(s: Source) {
    if (s === source) return;
    setSource(s);
    if (templateId && d) { setTemplateId(""); setD({ ...d, end_date: null }); }
  }
  const tplTasks = template ? (template.is_template ? store.templateTasks : store.tasks).filter((t) => t.project_id === template.id) : [];
  const tplMain = tplTasks.filter((t) => !t.parent_id).length;

  async function save() {
    if (!d) return;
    if (!project && source !== "blank" && !template) { setErr(source === "template" ? "Pick a template, or choose Blank." : "Pick the project to copy, or choose Blank."); return; }
    if (!d.code.trim() || !d.name.trim()) { setErr("Project code and name are required."); return; }
    if (d.start_date && d.end_date && d.end_date < d.start_date) { setErr("The end date must be on or after the start date."); return; }
    setBusy(true);
    const { approval: _a, reviewed_by: _b, reviewed_at: _c, review_note: _n, ...rest } = d as Partial<Project>;
    void _a; void _b; void _c; void _n;
    const payload = { ...rest, code: d.code.trim(), name: d.name.trim() };
    if (project) {
      const ok = await store.patchProject(project.id, payload);
      setBusy(false);
      if (ok) onClose();
    } else if (template) {
      const newId = await store.mutate<string>(() => supabase.rpc("copy_project", {
        p_project: template.id, p_code: payload.code, p_name: payload.name, p_start: d.start_date || null,
        p_lead: d.lead_id, p_keep_people: keepPeople,
      }), { success: `Project created from the ${template.is_template ? "template" : "copy"}${canApprove(me) ? "" : " and sent for approval"}` });
      if (newId) {
        // the copy starts from the template's details; apply what was chosen in this form
        await supabase.from("projects").update({ category_id: d.category_id, status: d.status, priority: d.priority, end_date: d.end_date, description: d.description }).eq("id", newId);
        await store.refresh();
      }
      setBusy(false);
      if (newId) { onClose(); nav(`/projects/${newId}`); }
    } else {
      const created = await store.mutate(() => supabase.from("projects").insert(payload).select("id").single(), { success: canApprove(me) ? "Project created" : "Project sent for approval" });
      setBusy(false);
      if (created) { onClose(); nav(`/projects/${(created as { id: string }).id}`); }
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={project ? "Edit project" : "New project"} wide
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>{project ? "Save changes" : canApprove(me) ? "Create project" : "Send for approval"}</Button></>}>
      {!project && (
        <div className="mb-4 rounded-lg bg-slate-50 p-3 ring-1 ring-line">
          <p className="mb-1.5 text-sm font-medium text-slate-700">Start from</p>
          <div className="grid grid-cols-3 gap-1 rounded-lg bg-slate-200/60 p-0.5" role="radiogroup" aria-label="Start from">
            {([["blank", "Blank", Square], ["template", "Template", FileStack], ["project", "Existing project", FolderKanban]] as [Source, string, typeof Square][]).map(([v, l, Icon]) => (
              <button key={v} type="button" role="radio" aria-checked={source === v} onClick={() => pickSource(v)}
                className={cx("flex min-w-0 items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[13px] font-semibold", source === v ? "bg-white text-ink shadow-card ring-1 ring-line" : "text-slate-600 hover:text-ink")}>
                <Icon className={cx("size-4 shrink-0 max-sm:hidden", source === v ? "text-brand-500" : "text-slate-400")} /><span className="truncate">{l}</span>
              </button>
            ))}
          </div>
          {source !== "blank" && (
            <div className="mt-2.5">
              <ProjectSearchSelect templates={source === "template"} noneOption={false} value={templateId} onChange={pickTemplate}
                label={source === "template" ? "Template" : "Project to copy"}
                placeholder={source === "template" ? (store.templates.length ? "Pick a template" : "No templates yet. Add them on the Project Templates page.") : "Pick a project to copy"} />
            </div>
          )}
          {template && (
            <div className="mt-2 space-y-2 text-sm text-slate-600">
              <p className="flex items-start gap-1.5"><Copy className="mt-0.5 size-4 shrink-0 text-slate-400" />
                <span>{tplMain === 0 ? "It has no tasks yet." : <>Its {tplMain} task{tplMain === 1 ? "" : "s"}{tplTasks.length > tplMain ? ` and ${tplTasks.length - tplMain} subtask${tplTasks.length - tplMain === 1 ? "" : "s"}` : ""} {tplTasks.length === 1 ? "is" : "are"} copied as "To do", with dates moved to match the start date below.{template.is_template ? "" : " Comments and files are not copied."}</>}</span></p>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={keepPeople} onChange={(e) => setKeepPeople(e.target.checked)} className="size-4 accent-brand-500" />
                {template.is_template ? "Keep the task owners set in the template" : "Keep the same team, task owners and collaborators"}
              </label>
            </div>
          )}
        </div>
      )}
      <div className="grid gap-4 sm:grid-cols-[160px_1fr]">
        <Field label="Project code" hint={moved && newCode !== d.code.trim().toUpperCase()
          ? <>New category or year. <button type="button" className="font-medium text-brand-700 underline underline-offset-2" onClick={() => setD({ ...d, code: newCode })}>Use {newCode}</button></>
          : undefined}>
          <Input value={d.code} className="font-mono" onChange={(e) => { setAutoCode(false); setD({ ...d, code: e.target.value.toUpperCase() }); }} />
        </Field>
        <Field label="Project name"><Input autoFocus value={d.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Smart irrigation sensor" /></Field>
      </div>
      <div className="mt-4 grid gap-4 sm:grid-cols-2">
        <Field label="Category" hint={store.categories.length ? undefined : "Admins can add categories in the Admin panel."}>
          <Select value={d.category_id ?? ""} onChange={(e) => set("category_id", e.target.value || null)}>
            <option value="">No category</option>
            {store.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Status">
            <Select value={d.status} onChange={(e) => set("status", e.target.value as ProjectStatus)}>
              {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{PROJECT_STATUS_LABEL[s]}</option>)}
            </Select>
          </Field>
          <Field label="Priority">
            <Select value={d.priority ?? "medium"} onChange={(e) => set("priority", e.target.value as Priority)}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_MARK[p]}  {PRIORITY_LABEL[p]}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Project lead"><PersonSelect value={d.lead_id} onChange={(v) => set("lead_id", v)} placeholder="No lead yet" /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Start date"><Input type="date" value={d.start_date ?? ""} onChange={(e) => set("start_date", e.target.value || null)} /></Field>
          <Field label="End date"><Input type="date" value={d.end_date ?? ""} min={d.start_date ?? undefined} onChange={(e) => set("end_date", e.target.value || null)} /></Field>
        </div>
      </div>
      <Field label="Description" className="mt-4">
        <Textarea value={d.description} onChange={(e) => set("description", e.target.value)} placeholder="Goal, scope, success criteria…" />
      </Field>
      {err && <p className="mt-3 text-sm text-red-600">{err}</p>}
    </Modal>
  );
}
