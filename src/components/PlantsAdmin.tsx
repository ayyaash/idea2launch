import { useEffect, useState } from "react";
import { Factory, Pencil, Trash2 } from "lucide-react";
import { useStore } from "../lib/store";
import { supabase } from "../lib/supabase";
import type { Plant } from "../lib/types";
import { Button, Card, Field, IconButton, Input, Modal, useConfirm } from "./ui";
import { useToast } from "./Toast";

/** Admin panel > Plants: the plants trials are for. Share links live on the Trials page. */
export function PlantsAdmin() {
  const store = useStore();
  const toast = useToast();
  const confirm = useConfirm();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [editing, setEditing] = useState<Plant | null>(null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const plants = store.plants;

  useEffect(() => {
    supabase.from("trials").select("plant_id").not("plant_id", "is", null).limit(5000).then(({ data }) => {
      const m = new Map<string, number>();
      for (const r of data ?? []) m.set(r.plant_id as string, (m.get(r.plant_id as string) ?? 0) + 1);
      setCounts(m);
    });
  }, [plants.length]);

  async function add() {
    const n = name.trim().replace(/\s+/g, " ");
    if (!n) return;
    if (plants.some((p) => p.name.toLowerCase() === n.toLowerCase())) { toast.error(`There's already a plant called ${n}.`); return; }
    const sort = plants.length ? Math.max(...plants.map((p) => p.sort_order)) + 1 : 0;
    const r = await store.mutate(() => supabase.from("plants").insert({ name: n, description: description.trim(), sort_order: sort }).select("id"), { success: "Plant added" });
    if (r) { setName(""); setDescription(""); }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
      <div className="min-w-0 space-y-3">
        <Card className="overflow-hidden">
          {plants.length === 0 && <p className="px-4 py-8 text-center text-sm text-slate-500">No plants yet. Add your first one.</p>}
          {plants.map((p) => {
            const n = counts.get(p.id) ?? 0;
            return (
              <div key={p.id} className="border-b border-line-soft px-4 py-3 last:border-0">
                <div className="flex items-center gap-3">
                  <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600" aria-hidden><Factory className="size-4" /></span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-ink">{p.name}</p>
                    {p.description && <p className="truncate text-xs text-slate-500">{p.description}</p>}
                  </div>
                  <span className="hidden text-xs text-slate-500 sm:inline">{n} trial{n === 1 ? "" : "s"}</span>
                  <IconButton label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil className="size-4" /></IconButton>
                  <IconButton label={`Delete ${p.name}`} onClick={async () => {
                    if (!(await confirm({ title: `Delete "${p.name}"?`, danger: true, confirm: "Delete", text: `${n ? `${n} trial${n === 1 ? "" : "s"} will have no plant. The trials themselves are kept. ` : ""}Its view link stops working.` }))) return;
                    store.mutate(() => supabase.from("plants").delete().eq("id", p.id), { success: "Plant deleted" });
                  }}><Trash2 className="size-4" /></IconButton>
                </div>
              </div>
            );
          })}
        </Card>
        <p className="px-1 text-xs text-slate-500">
          To share a plant's trials (one plant or several in one link), use Share on the R&amp;D Trials page.
        </p>
      </div>
      <Card className="h-fit p-4">
        <h3 className="mb-3 text-sm font-semibold">Add a plant</h3>
        <div className="space-y-3">
          <Field label="Name"><Input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="e.g. INM/BLO" onKeyDown={(e) => e.key === "Enter" && add()} /></Field>
          <Field label="Description (optional)"><Input value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Injection and blow moulding" onKeyDown={(e) => e.key === "Enter" && add()} /></Field>
          <Button variant="primary" onClick={add} disabled={!name.trim()} className="w-full">Add plant</Button>
        </div>
      </Card>
      <PlantEdit plant={editing} onClose={() => setEditing(null)} />
    </div>
  );
}

function PlantEdit({ plant, onClose }: { plant: Plant | null; onClose: () => void }) {
  const store = useStore();
  const toast = useToast();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  useEffect(() => { if (plant) { setName(plant.name); setDescription(plant.description); } }, [plant?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!plant) return null;
  async function save() {
    const n = name.trim().replace(/\s+/g, " ");
    if (!n) return;
    if (store.plants.some((p) => p.id !== plant!.id && p.name.toLowerCase() === n.toLowerCase())) { toast.error(`There's already a plant called ${n}.`); return; }
    const r = await store.mutate(() => supabase.from("plants").update({ name: n, description: description.trim() }).eq("id", plant!.id).select("id"), { success: "Saved" });
    if (r) onClose();
  }
  return (
    <Modal open onClose={onClose} title="Edit plant"
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!name.trim()} onClick={save}>Save</Button></>}>
      <div className="space-y-4">
        <Field label="Name"><Input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Description (optional)"><Input value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} /></Field>
      </div>
    </Modal>
  );
}
