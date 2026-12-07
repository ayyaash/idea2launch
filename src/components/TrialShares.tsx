import { useCallback, useEffect, useState } from "react";
import { Check, Copy, Factory, Link2, Pencil, RefreshCw, Trash2 } from "lucide-react";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { supabase, errorText } from "../lib/supabase";
import { randomToken } from "../lib/format";
import { Button, Field, IconButton, Input, Spinner, cx, useConfirm } from "./ui";
import { useToast } from "./Toast";

interface Share { id: string; token: string; name: string; all_plants: boolean; created_at: string; plants: string[] }

export const shareLink = (token: string) => `${window.location.origin}/shared/${token}`;

/** Plants a link shows: "all", or a list of plant ids. */
type Pick = "all" | string[];

/**
 * View-only trial links (Admins). Each link shows every trial (any status) of the plants picked for it,
 * with forms, signatures and attachments, read only and with no login.
 */
export function TrialShares() {
  const store = useStore();
  const { me } = useAuth();
  const toast = useToast();
  const confirm = useConfirm();
  const isAdmin = me?.role === "admin";
  const [shares, setShares] = useState<Share[] | null>(null);
  const [name, setName] = useState("");
  const [pick, setPick] = useState<Pick>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!isAdmin) return;
    const { data, error } = await supabase.from("trial_shares").select("id, token, name, all_plants, created_at, trial_share_plants(plant_id)").order("created_at");
    if (error) { toast.error(errorText(error)); setShares([]); return; }
    setShares((data ?? []).map((r) => ({
      id: r.id as string, token: r.token as string, name: r.name as string, all_plants: r.all_plants as boolean, created_at: r.created_at as string,
      plants: ((r.trial_share_plants as { plant_id: string }[] | null) ?? []).map((x) => x.plant_id),
    })));
  }, [isAdmin, toast]);
  useEffect(() => { load(); }, [load]);

  if (!isAdmin) return <p className="text-sm text-slate-600">Only Admins can make share links.</p>;
  if (shares === null) return <Spinner label="Loading share links" />;

  const plantNames = (s: Pick) => s === "all" ? "All plants" : store.plants.filter((p) => s.includes(p.id)).map((p) => p.name).join(", ");
  const pickOf = (s: Share): Pick => (s.all_plants ? "all" : s.plants);

  async function savePlants(shareId: string, p: Pick) {
    const all = p === "all";
    const { error } = await supabase.from("trial_shares").update({ all_plants: all }).eq("id", shareId);
    if (error) return errorText(error);
    const del = await supabase.from("trial_share_plants").delete().eq("share_id", shareId);
    if (del.error) return errorText(del.error);
    if (!all && p.length) {
      const ins = await supabase.from("trial_share_plants").insert(p.map((plant_id) => ({ share_id: shareId, plant_id })));
      if (ins.error) return errorText(ins.error);
    }
    return null;
  }

  async function create() {
    if (pick !== "all" && !pick.length) { toast.error("Pick at least one plant."); return; }
    setBusy("new");
    const label = name.trim() || plantNames(pick);
    const { data, error } = await supabase.from("trial_shares").insert({ token: randomToken(), name: label.slice(0, 80), all_plants: pick === "all" }).select("id").single();
    let err = error ? errorText(error) : null;
    if (!err && data && pick !== "all") err = await savePlants(data.id as string, pick);
    setBusy(null);
    if (err) { toast.error(err); return; }
    setName(""); setPick([]);
    await load();
    toast.success("Share link ready. Copy it below.");
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        A link shows <span className="font-medium text-ink">every trial</span> of the plants you pick (planned, in progress, done and the rest), with its form, signatures and attachments. Read only, no login. Anyone who has a link can open it, so share it with care.
      </p>

      {shares.length > 0 && (
        <ul className="divide-y divide-line-soft overflow-hidden rounded-xl ring-1 ring-line">
          {shares.map((s) => (
            <ShareRow key={s.id} s={s} busy={busy === s.id} editing={editing === s.id} plantNames={plantNames(pickOf(s))}
              onEdit={() => setEditing(editing === s.id ? null : s.id)}
              onSave={async (n, p) => {
                setBusy(s.id);
                const r = await supabase.from("trial_shares").update({ name: n.slice(0, 80) }).eq("id", s.id);
                const err = r.error ? errorText(r.error) : await savePlants(s.id, p);
                setBusy(null);
                if (err) { toast.error(err); return; }
                setEditing(null);
                await load();
                toast.success("Link updated. The same link now shows the new plants.");
              }}
              onRenew={async () => {
                if (!(await confirm({ title: "Make a new link?", text: "The current link stops working. Send the new one to the people who should see these trials.", confirm: "Make new link" }))) return;
                setBusy(s.id);
                const r = await supabase.from("trial_shares").update({ token: randomToken() }).eq("id", s.id);
                setBusy(null);
                if (r.error) { toast.error(errorText(r.error)); return; }
                await load();
                toast.success("New link made");
              }}
              onDelete={async () => {
                if (!(await confirm({ title: `Delete "${s.name || plantNames(pickOf(s))}"?`, text: "The link stops working for everyone.", confirm: "Delete", danger: true }))) return;
                setBusy(s.id);
                const r = await supabase.from("trial_shares").delete().eq("id", s.id);
                setBusy(null);
                if (r.error) { toast.error(errorText(r.error)); return; }
                await load();
                toast.success("Link deleted");
              }} />
          ))}
        </ul>
      )}

      <div className="rounded-xl bg-slate-50/70 p-4 ring-1 ring-line-soft">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-semibold text-ink"><Link2 className="size-4 text-brand-600" /> New share link</h3>
        <PlantPicker value={pick} onChange={setPick} />
        <Field label="Name (optional)" className="mt-3">
          <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder={pick === "all" || pick.length ? plantNames(pick) : "e.g. Glue plant team"} />
        </Field>
        <Button variant="primary" className="mt-3 max-sm:w-full" loading={busy === "new"} disabled={pick !== "all" && !pick.length} onClick={create}>Create link</Button>
      </div>
    </div>
  );
}

function ShareRow({ s, busy, editing, plantNames, onEdit, onSave, onRenew, onDelete }: {
  s: Share; busy: boolean; editing: boolean; plantNames: string;
  onEdit: () => void; onSave: (name: string, p: Pick) => void; onRenew: () => void; onDelete: () => void;
}) {
  const toast = useToast();
  const [name, setName] = useState(s.name);
  const [pick, setPick] = useState<Pick>(s.all_plants ? "all" : s.plants);
  useEffect(() => { if (editing) { setName(s.name); setPick(s.all_plants ? "all" : s.plants); } }, [editing, s]);
  const link = shareLink(s.token);
  return (
    <li className="bg-white px-4 py-3">
      <div className="flex items-center gap-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-600" aria-hidden><Factory className="size-4" /></span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium text-ink">{s.name || plantNames || "No plants"}</p>
          <p className={cx("truncate text-xs", plantNames ? "text-slate-500" : "text-red-600")}>{plantNames || "No plants left: this link shows nothing"}</p>
        </div>
        <IconButton label={editing ? "Stop editing" : "Change plants or name"} onClick={onEdit} disabled={busy}><Pencil className="size-4" /></IconButton>
        <IconButton label="Make a new link (the old one stops working)" onClick={onRenew} disabled={busy}><RefreshCw className="size-4" /></IconButton>
        <IconButton label="Delete link" onClick={onDelete} disabled={busy}><Trash2 className="size-4" /></IconButton>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center gap-2 sm:pl-11">
        <Input readOnly value={link} aria-label={`Share link ${s.name}`} className="min-w-0 flex-1 basis-56 font-mono text-xs" onFocus={(e) => e.target.select()} />
        <Button size="sm" icon={<Copy className="size-4" />}
          onClick={async () => { await navigator.clipboard.writeText(link).catch(() => {}); toast.success("Link copied"); }}>Copy</Button>
      </div>
      {editing && (
        <div className="anim-pop mt-3 rounded-lg bg-slate-50/70 p-3 ring-1 ring-line-soft sm:ml-11">
          <PlantPicker value={pick} onChange={setPick} />
          <Field label="Name" className="mt-3"><Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} /></Field>
          <div className="mt-3 flex justify-end gap-2">
            <Button size="sm" onClick={onEdit}>Cancel</Button>
            <Button size="sm" variant="primary" loading={busy} disabled={pick !== "all" && !pick.length} onClick={() => onSave(name.trim(), pick)}>Save</Button>
          </div>
        </div>
      )}
    </li>
  );
}

/** Tick "All plants" or any number of plants. */
function PlantPicker({ value, onChange }: { value: Pick; onChange: (p: Pick) => void }) {
  const store = useStore();
  const chip = (on: boolean) => cx("inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium ring-1 select-none active:scale-[0.97]",
    on ? "bg-brand-50 text-brand-700 ring-brand-300" : "bg-white text-slate-700 ring-slate-300 hover:ring-slate-400");
  const flip = (id: string) => {
    const cur = value === "all" ? [] : value;
    onChange(cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]);
  };
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-slate-600">Plants this link shows</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Plants this link shows">
        <button type="button" aria-pressed={value === "all"} className={chip(value === "all")} onClick={() => onChange(value === "all" ? [] : "all")}>
          {value === "all" && <Check className="size-3.5" strokeWidth={3} />}All plants
        </button>
        {store.plants.map((p) => {
          const on = value !== "all" && value.includes(p.id);
          return (
            <button key={p.id} type="button" aria-pressed={on} className={chip(on)} onClick={() => flip(p.id)}>
              {on && <Check className="size-3.5" strokeWidth={3} />}{p.name}
            </button>
          );
        })}
      </div>
      <p className="mt-1.5 text-xs text-slate-500">
        {value === "all" ? "Every trial, also trials with no plant, and plants added later." : value.length ? `${value.length} plant${value.length === 1 ? "" : "s"} picked.` : "Pick one or more plants, or All plants."}
      </p>
    </div>
  );
}
