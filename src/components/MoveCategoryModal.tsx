import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { useStore } from "../lib/store";
import { supabase } from "../lib/supabase";
import type { Project } from "../lib/types";
import { Button, Field, Modal, Select } from "./ui";
import { suggestCode } from "../lib/projectCode";
import { useToast } from "./Toast";

/**
 * Move one or more projects to another category (Admin, Manager or Network Planner).
 * Each project gets the next code in the new category (RD-YY-CC-NN, its own start year),
 * unless "Keep the current codes" is ticked. A project already in that category is left alone.
 */
export function MoveCategoryModal({ open, projects, onClose, onDone }: {
  open: boolean; projects: Project[]; onClose: () => void; onDone?: () => void;
}) {
  const store = useStore();
  const toast = useToast();
  const [cat, setCat] = useState("");
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const single = projects.length === 1 ? projects[0] : null;

  const filled = useRef(false);
  useEffect(() => {
    if (!open) { filled.current = false; return; }
    if (filled.current) return;
    filled.current = true;
    // one project: start on its own category; several: start on the first one that differs
    setCat(single ? single.category_id ?? "" : store.categories[0]?.id ?? "");
    setKeep(false);
  }, [open, single, store.categories]);

  // Old -> new code for each project that actually moves. Codes are handed out one after another,
  // so two projects moved into the same category get 01 and 02, never the same number.
  const plan = useMemo(() => {
    const moving = projects.filter((p) => (p.category_id ?? "") !== cat);
    const old = new Set(moving.map((p) => p.code));
    const taken = store.projectCodes.filter((c) => !old.has(c));
    const target = cat ? store.categoryById.get(cat) : null;
    return moving.map((p) => {
      const code = keep ? p.code : suggestCode(taken, target, p.start_date);
      taken.push(code);
      return { p, code };
    });
  }, [projects, cat, keep, store.projectCodes, store.categoryById]);

  async function save() {
    setBusy(true);
    let failed = 0;
    for (const { p, code } of plan) {
      const { data, error } = await supabase.from("projects").update({ category_id: cat || null, code }).eq("id", p.id).select("id");
      if (error || !data?.length) failed++;
    }
    await store.refresh();
    setBusy(false);
    const moved = plan.length - failed;
    if (moved) toast.success(moved === 1 ? `Moved ${plan[0].p.code} → ${plan[0].code}` : `${moved} projects moved`);
    if (failed) toast.error(`${failed} project${failed === 1 ? "" : "s"} could not be moved.`);
    if (!failed) { onClose(); onDone?.(); }
  }

  const fromName = (p: Project) => (p.category_id ? store.categoryById.get(p.category_id)?.name : null) ?? "No category";

  return (
    <Modal open={open} onClose={onClose} title={single ? "Move to another category" : `Move ${projects.length} projects`}
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={!plan.length} onClick={save}>
        {plan.length > 1 ? `Move ${plan.length} projects` : "Move project"}</Button></>}>
      {single && <p className="mb-3 text-sm text-slate-600">Now in <b className="text-ink">{fromName(single)}</b>.</p>}
      <Field label="New category">
        <Select value={cat} onChange={(e) => setCat(e.target.value)} autoFocus>
          <option value="">No category</option>
          {store.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </Field>
      {plan.length > 0 && (
        <>
          <ul className="mt-4 max-h-64 divide-y divide-line-soft overflow-y-auto rounded-lg bg-slate-50 text-sm ring-1 ring-line">
            {plan.map(({ p, code }) => (
              <li key={p.id} className="flex items-center gap-2 px-3 py-2">
                <span className="shrink-0 font-mono text-[12px] text-slate-500">{p.code}</span>
                {code !== p.code && <><ArrowRight className="size-3.5 shrink-0 text-slate-400" /><span className="shrink-0 font-mono text-[12px] font-semibold text-ink">{code}</span></>}
                {!single && <span className="min-w-0 truncate text-slate-600" title={p.name}>{p.name}</span>}
              </li>
            ))}
          </ul>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} className="mt-0.5 size-4 accent-brand-500" />
            <span>Keep the current code{single ? "" : "s"}<span className="block text-xs text-slate-500">Untick to number {single ? "it" : "them"} in the new category.</span></span>
          </label>
          <p className="mt-3 text-xs text-slate-500">Tasks, people and trials stay with {single ? "the project" : "each project"}.</p>
        </>
      )}
      {!plan.length && !single && <p className="mt-3 text-sm text-slate-500">All the selected projects are already in this category.</p>}
    </Modal>
  );
}
