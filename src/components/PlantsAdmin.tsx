import { useCallback, useEffect, useState } from "react";
import { Copy, Factory, Link2, Link2Off, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import type { Plant } from "../lib/types";
import { Button, Card, Field, IconButton, Input, Modal, cx, useConfirm } from "./ui";
import { useToast } from "./Toast";

const fresh = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, "0")).join("");
export const plantLink = (token: string) => `${window.location.origin}/shared/plant/${token}`;

/** Admin panel > Plants: the plants trials are for, and (Admins) one view-only link per plant. */
export function PlantsAdmin() {
  const store = useStore();
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const isAdmin = me?.role === "admin";
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [editing, setEditing] = useState<Plant | null>(null);
  /** Share link secrets by plant (Admins only can read them). */
  const [tokens, setTokens] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [counts, setCounts] = useState<Map<string, number>>(new Map());
  const plants = store.plants;

  const loadTokens = useCallback(async () => {
    if (!isAdmin) return;
    const { data } = await supabase.from("plant_shares").select("plant_id, token");
    setTokens(new Map((data ?? []).map((r) => [r.plant_id as string, r.token as string])));
  }, [isAdmin]);
  useEffect(() => { loadTokens(); }, [loadTokens]);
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

  async function setLink(p: Plant, on: boolean) {
    setBusy(p.id);
    const r = on
      ? await supabase.from("plant_shares").upsert({ plant_id: p.id, token: fresh(), created_at: new Date().toISOString() })
      : await supabase.from("plant_shares").delete().eq("plant_id", p.id);
    setBusy(null);
    if (r.error) { toast.error(errorText(r.error)); return; }
    await loadTokens();
    toast.success(on ? `View link for ${p.name} is ready` : `View link for ${p.name} turned off`);
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
      <div className="min-w-0 space-y-3">
        <Card className="overflow-hidden">
          {plants.length === 0 && <p className="px-4 py-8 text-center text-sm text-slate-500">No plants yet. Add your first one.</p>}
          {plants.map((p) => {
            const token = tokens.get(p.id);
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
                {isAdmin && (
                  <div className="mt-2.5 sm:pl-11">
                    {token ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <Input readOnly value={plantLink(token)} aria-label={`View link for ${p.name}`} className="min-w-0 flex-1 basis-64 font-mono text-xs" onFocus={(e) => e.target.select()} />
                        <Button size="sm" variant="secondary" icon={<Copy className="size-4" />}
                          onClick={async () => { await navigator.clipboard.writeText(plantLink(token)).catch(() => {}); toast.success(`View link for ${p.name} copied`); }}>Copy</Button>
                        <IconButton label={`Make a new view link for ${p.name}`} disabled={busy === p.id}
                          onClick={async () => { if (await confirm({ title: `New link for ${p.name}?`, text: "The current link stops working. Send the new one to the people who should see this plant's trials.", confirm: "Make new link" })) setLink(p, true); }}>
                          <RefreshCw className="size-4" /></IconButton>
                        <IconButton label={`Turn off the view link for ${p.name}`} disabled={busy === p.id}
                          onClick={async () => { if (await confirm({ title: `Turn off ${p.name}'s link?`, text: "The link stops working for everyone.", confirm: "Turn off", danger: true })) setLink(p, false); }}>
                          <Link2Off className="size-4" /></IconButton>
                      </div>
                    ) : (
                      <button type="button" disabled={busy === p.id} onClick={() => setLink(p, true)}
                        className={cx("flex items-center gap-1.5 rounded-lg px-2 py-1 text-sm font-semibold text-cta hover:bg-slate-50 hover:text-cta-hover disabled:opacity-50")}>
                        <Link2 className="size-4" /> Create view link
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </Card>
        <p className="px-1 text-xs text-slate-500">
          {isAdmin
            ? "A plant's view link shows every trial for that plant, with its form, signatures and attachments, read only and with no login. Anyone who has the link can open it, so share it with care."
            : "Admins can make a view-only link for each plant."}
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
