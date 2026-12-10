import { useEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { useStore } from "../lib/store";
import type { Project } from "../lib/types";
import { Button, Field, Modal, Select } from "./ui";
import { suggestCode } from "../lib/projectCode";

/**
 * Move a project to another category (Admin, Manager or Network Planner).
 * The project gets the next code in the new category (RD-YY-CC-NN, same start year),
 * unless "Keep the current code" is ticked.
 */
export function MoveCategoryModal({ open, project, onClose }: { open: boolean; project: Project; onClose: () => void }) {
  const store = useStore();
  const [cat, setCat] = useState("");
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);

  const filled = useRef(false);
  useEffect(() => {
    if (!open) { filled.current = false; return; }
    if (filled.current) return;
    filled.current = true;
    setCat(project.category_id ?? "");
    setKeep(false);
  }, [open, project]);

  const others = store.projectCodes.filter((c) => c !== project.code);
  const same = cat === (project.category_id ?? "");
  const newCode = same ? project.code : suggestCode(others, cat ? store.categoryById.get(cat) : null, project.start_date);
  const code = keep ? project.code : newCode;
  const from = project.category_id ? store.categoryById.get(project.category_id)?.name : "No category";

  async function save() {
    setBusy(true);
    const ok = await store.patchProject(project.id, { category_id: cat || null, code });
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <Modal open={open} onClose={onClose} title="Move to another category"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} disabled={same} onClick={save}>Move project</Button></>}>
      <p className="mb-3 text-sm text-slate-600">Now in <b className="text-ink">{from}</b>.</p>
      <Field label="New category">
        <Select value={cat} onChange={(e) => setCat(e.target.value)} autoFocus>
          <option value="">No category</option>
          {store.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </Select>
      </Field>
      {!same && (
        <>
          <div className="mt-4 flex items-center gap-2 rounded-lg bg-slate-50 px-3 py-2.5 text-sm ring-1 ring-line">
            <span className="text-slate-500">Code</span>
            <span className="font-mono text-slate-500">{project.code}</span>
            {code !== project.code && <><ArrowRight className="size-4 text-slate-400" /><span className="font-mono font-semibold text-ink">{code}</span></>}
          </div>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} className="mt-0.5 size-4 accent-brand-500" />
            <span>Keep the current code<span className="block text-xs text-slate-500">Untick to number it in the new category ({newCode}).</span></span>
          </label>
          <p className="mt-3 text-xs text-slate-500">Tasks, people and trials stay with the project.</p>
        </>
      )}
    </Modal>
  );
}
