import { DateInput } from "./DatePicker";
import { useEffect, useState } from "react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase } from "../lib/supabase";
import { PRIORITIES, PRIORITY_LABEL, PRIORITY_MARK } from "../lib/format";
import type { Priority } from "../lib/types";
import { Button, Field, Input, Modal, Select, useWeekendCheck } from "./ui";
import { PersonSelect } from "./pickers";

/** A task that doesn't belong to any project. It must have a category. */
export function NewTaskModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: string) => void }) {
  const store = useStore();
  const { me } = useAuth();
  const weekendOk = useWeekendCheck();
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("");
  const [owner, setOwner] = useState<string | null>(null);
  const [priority, setPriority] = useState<Priority>("medium");
  const [due, setDue] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTitle(""); setCategory(""); setOwner(me?.id ?? null); setPriority("medium"); setDue(""); setErr("");
  }, [open, me]);

  async function save() {
    if (!title.trim()) { setErr("Give the task a name."); return; }
    if (!category) { setErr("Pick a category. A task without a project needs one."); return; }
    setBusy(true);
    const created = await store.mutate(() => supabase.from("tasks").insert({
      project_id: null, category_id: category, title: title.trim(), owner_id: owner, priority, due_date: due || null,
    }).select("id").single(), { success: "Task added" });
    setBusy(false);
    if (created) { onClose(); onCreated((created as { id: string }).id); }
  }

  return (
    <Modal open={open} onClose={onClose} title="New task without a project"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={save}>Add task</Button></>}>
      <div className="space-y-4">
        <Field label="Task name"><Input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Enter" && save()} placeholder="e.g. Check new ink supplier samples" /></Field>
        <Field label="Category" hint="Needed, so the task shows up under the right category in Workload.">
          <Select aria-label="Category" value={category} onChange={(e) => setCategory(e.target.value)} className={!category && err ? "ring-red-400" : undefined}>
            <option value="">Pick a category</option>
            {store.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </Select>
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Owner"><PersonSelect label="Owner" value={owner} onChange={setOwner} /></Field>
          <Field label="Priority">
            <Select aria-label="Priority" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
              {PRIORITIES.map((p) => <option key={p} value={p}>{PRIORITY_MARK[p]}  {PRIORITY_LABEL[p]}</option>)}
            </Select>
          </Field>
        </div>
        <Field label="Due date (optional)">
          <DateInput value={due} onChange={async (e) => { const v = e.target.value; if (!v || await weekendOk(v, "The due date")) setDue(v); }} />
        </Field>
        <p className="text-xs text-slate-500">You can add subtasks, collaborators, files and comments once it's created.</p>
        {err && <p className="text-sm text-red-600">{err}</p>}
      </div>
    </Modal>
  );
}
