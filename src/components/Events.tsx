import { DateInput } from "./DatePicker";
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { format } from "date-fns";
import { CalendarDays, FlaskConical, MapPin, Pencil, Trash2, Users, X } from "lucide-react";
import { supabase, errorText } from "../lib/supabase";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { canApprove, canContribute } from "../lib/perms";
import { isoDay, toDate } from "../lib/format";
import { eventTime, eventWhen, hhmm, type EventInvite, type RdEvent } from "../lib/events";
import { Avatar, Button, Field, Input, Modal, Textarea, useConfirm } from "./ui";
import { PeoplePicker, PersonChip } from "./pickers";
import { useToast } from "./Toast";
import type { Notification, Profile, Trial } from "../lib/types";

/** The organiser, or an Admin, Manager or Network Planner. */
export function canEditEvent(me: Profile | null, e: RdEvent) {
  return canApprove(me) || (canContribute(me) && e.created_by === me?.id);
}

/* --------------------------------- form --------------------------------- */

export function EventForm({ event, invites, day, onClose, onSaved }: {
  event?: RdEvent; invites?: EventInvite[]; day?: string; onClose: () => void; onSaved: () => void;
}) {
  const { me } = useAuth();
  const { profiles } = useStore();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState(event?.title ?? "");
  const [date, setDate] = useState(event?.event_date ?? day ?? isoDay(new Date()));
  const [allDay, setAllDay] = useState(event ? !event.start_time : false);
  const [start, setStart] = useState(event ? hhmm(event.start_time) : "10:00");
  const [end, setEnd] = useState(event ? hhmm(event.end_time) : "11:00");
  const [location, setLocation] = useState(event?.location ?? "");
  const [notes, setNotes] = useState(event?.description ?? "");
  const before = (invites ?? []).filter((i) => i.event_id === event?.id).map((i) => i.user_id);
  const [people, setPeople] = useState<string[]>(before);
  const byId = new Map(profiles.map((p) => [p.id, p]));
  const everyone = profiles.filter((p) => p.is_active && p.role !== "viewer" && p.id !== me?.id).map((p) => p.id);

  async function save() {
    const problem = !title.trim() ? "Give the event a name." : !date ? "Pick a date."
      : !allDay && !start ? "Pick a start time, or tick All day."
      : !allDay && end && end <= start ? "The end time is before the start time." : "";
    if (problem) return toast.error(problem);
    setBusy(true);
    const row = {
      title: title.trim(), event_date: date, location: location.trim(), description: notes.trim(),
      start_time: allDay ? null : start, end_time: allDay || !end ? null : end,
    };
    try {
      let id = event?.id;
      if (event) {
        const { error } = await supabase.from("events").update(row).eq("id", event.id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("events").insert({ ...row, created_by: me!.id }).select("id").single();
        if (error) throw error;
        id = data.id as string;
      }
      const add = people.filter((u) => !before.includes(u));
      const remove = before.filter((u) => !people.includes(u));
      if (add.length) {
        const { error } = await supabase.from("event_invites").insert(add.map((user_id) => ({ event_id: id, user_id })));
        if (error) throw error;
      }
      if (remove.length) {
        const { error } = await supabase.from("event_invites").delete().eq("event_id", id!).in("user_id", remove);
        if (error) throw error;
      }
      toast.success(event ? "Event saved" : add.length ? `Event added and ${add.length} invited` : "Event added");
      onSaved();
    } catch (e) {
      toast.error(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open onClose={onClose} title={event ? "Edit event" : "New event"}
      footer={<>
        <Button onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" loading={busy} onClick={save}>{event ? "Save" : "Add event"}</Button>
      </>}>
      <div className="space-y-4">
        <Field label="Event name">
          <Input autoFocus value={title} maxLength={200} placeholder="e.g. Packaging review with supplier" onChange={(e) => setTitle(e.target.value)} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Date" className="col-span-2 sm:col-span-1"><DateInput value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          <label className="col-span-2 flex cursor-pointer items-center gap-2 self-end pb-2 text-sm text-ink sm:col-span-1">
            <input type="checkbox" className="size-4 accent-[var(--color-cta)]" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} /> All day
          </label>
          {!allDay && <>
            <Field label="Starts"><Input type="time" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
            <Field label="Ends"><Input type="time" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
          </>}
        </div>
        <Field label="Where"><Input value={location} placeholder="Meeting room, lab, Teams…" onChange={(e) => setLocation(e.target.value)} /></Field>
        <Field label="Notes"><Textarea value={notes} rows={3} placeholder="Agenda, what to bring…" onChange={(e) => setNotes(e.target.value)} /></Field>
        <div>
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <span className="text-[13px] font-medium text-slate-600">Invite people{people.length > 0 && <span className="text-slate-400"> ({people.length})</span>}</span>
            {people.length < everyone.length
              ? <button type="button" className="text-xs font-medium text-brand-600 hover:underline" onClick={() => setPeople(everyone)}>Invite everyone</button>
              : <button type="button" className="text-xs font-medium text-slate-500 hover:underline" onClick={() => setPeople([])}>Clear</button>}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {people.map((u) => <PersonChip key={u} person={byId.get(u)} onRemove={() => setPeople(people.filter((x) => x !== u))} />)}
            <PeoplePicker selected={people} exclude={me ? [me.id] : []} label="Invite"
              onToggle={(u, on) => setPeople(on ? [...people, u] : people.filter((x) => x !== u))} />
          </div>
          <p className="mt-1.5 text-xs text-slate-500">They get a notification and a popup in the app.</p>
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------- detail -------------------------------- */

export function EventDetail({ event, invites, onClose, onEdit, onChanged }: {
  event: RdEvent; invites: EventInvite[]; onClose: () => void; onEdit: () => void; onChanged: () => void;
}) {
  const { me } = useAuth();
  const { profileById } = useStore();
  const toast = useToast();
  const confirm = useConfirm();
  const invited = invites.filter((i) => i.event_id === event.id);
  const mine = invited.find((i) => i.user_id === me?.id);
  const organiser = event.created_by ? profileById.get(event.created_by) : undefined;

  // Opening the event counts as seeing the invite, so its popup goes away.
  useEffect(() => {
    if (mine && !mine.seen_at) {
      supabase.from("event_invites").update({ seen_at: new Date().toISOString() }).eq("event_id", event.id).eq("user_id", me!.id).then(() => onChanged());
    }
  }, [mine?.seen_at]); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove() {
    const ok = await confirm({
      title: "Delete this event?", confirm: "Delete event", danger: true,
      text: invited.length ? `The ${invited.length} ${invited.length === 1 ? "person" : "people"} invited will be told it's cancelled.` : "This can't be undone.",
    });
    if (!ok) return;
    const { error } = await supabase.from("events").delete().eq("id", event.id);
    if (error) return toast.error(errorText(error));
    toast.success("Event deleted");
    onChanged(); onClose();
  }

  return (
    <Modal open onClose={onClose} title={event.title}
      footer={canEditEvent(me, event) ? <>
        <Button variant="ghost" className="mr-auto text-red-600 hover:bg-red-50" icon={<Trash2 className="size-4" />} onClick={remove}>Delete</Button>
        <Button icon={<Pencil className="size-4" />} onClick={onEdit}>Edit</Button>
      </> : undefined}>
      <div className="space-y-4 text-sm">
        <div className="space-y-2">
          <p className="flex items-start gap-2.5"><CalendarDays className="mt-0.5 size-4 shrink-0 text-slate-400" /><span className="text-ink">{eventWhen(event)}</span></p>
          {event.location && <p className="flex items-start gap-2.5"><MapPin className="mt-0.5 size-4 shrink-0 text-slate-400" /><span className="text-ink">{event.location}</span></p>}
          <p className="flex items-center gap-2.5"><Avatar person={organiser} size={18} /><span className="text-slate-600">Added by <b className="font-semibold text-ink">{organiser?.full_name ?? "someone"}</b></span></p>
        </div>
        {event.description && <p className="rounded-lg bg-slate-50 px-3 py-2.5 whitespace-pre-wrap text-slate-700 ring-1 ring-line-soft">{event.description}</p>}
        <div>
          <h4 className="mb-2 flex items-center gap-1.5 font-semibold text-ink"><Users className="size-4 text-slate-400" /> Invited ({invited.length})</h4>
          {invited.length === 0 ? <p className="text-slate-500">Nobody invited. Everyone can see it on the calendar.</p> : (
            <div className="flex flex-wrap gap-1.5">
              {invited.map((i) => <PersonChip key={i.user_id} person={profileById.get(i.user_id)} />)}
            </div>
          )}
        </div>
      </div>
    </Modal>
  );
}

/* -------------------------------- popups -------------------------------- */

interface PendingInvite extends EventInvite { events: RdEvent | null }

type ReminderTrial = Pick<Trial, "id" | "trial_no" | "mould" | "purpose" | "planned_date" | "status" | "intern_name">;

/** In-app popups, bottom right: each new or changed invitation until it's closed or opened, and
 *  each trial reminder (day before and day of a trial you're responsible for) until it's closed or opened. */
export function EventPopups() {
  const { me } = useAuth();
  const { notifications, profileById, refreshNotifications } = useStore();
  const nav = useNavigate();
  const [items, setItems] = useState<PendingInvite[]>([]);
  const [trials, setTrials] = useState<Map<string, ReminderTrial>>(new Map());
  const [hidden, setHidden] = useState<Set<string>>(new Set());

  // unread trial reminders for today or tomorrow, whose trial is still to run
  const today = isoDay(new Date());
  const reminderRows = notifications.filter((n) => (n.kind === "trial_today" || n.kind === "trial_tomorrow") && n.trial_id && !n.read_at && !hidden.has(n.id)
    && (n.remind_date ?? "") >= today);
  const trialIds = [...new Set(reminderRows.map((n) => n.trial_id!))].sort().join(",");
  useEffect(() => {
    if (!trialIds) return;
    supabase.from("trials").select("id,trial_no,mould,purpose,planned_date,status,intern_name").in("id", trialIds.split(","))
      .then(({ data }) => setTrials(new Map(((data ?? []) as ReminderTrial[]).map((t) => [t.id, t]))));
  }, [trialIds]);
  const reminders = reminderRows.filter((n) => {
    const t = trials.get(n.trial_id!);
    return t && t.planned_date === n.remind_date && !["done", "cancelled", "postponed"].includes(t.status);
  });

  async function closeReminder(n: Notification) {
    setHidden((h) => new Set(h).add(n.id));
    await supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", n.id);
    refreshNotifications();
  }

  const load = useCallback(async () => {
    if (!me) return;
    const { data, error } = await supabase.from("event_invites").select("*, events(*)").eq("user_id", me.id).is("seen_at", null);
    if (error) return; // tables not there yet
    const today = isoDay(new Date());
    setItems(((data ?? []) as PendingInvite[]).filter((i) => i.events && i.events.event_date >= today)
      .sort((a, b) => a.created_at.localeCompare(b.created_at)));
  }, [me]);

  const latest = notifications[0]?.id;
  useEffect(() => { load(); }, [load, latest]);

  async function close(i: PendingInvite) {
    setItems((xs) => xs.filter((x) => x.event_id !== i.event_id));
    await supabase.from("event_invites").update({ seen_at: new Date().toISOString() }).eq("event_id", i.event_id).eq("user_id", me!.id);
  }

  if (!me || (items.length === 0 && reminders.length === 0)) return null;
  const shownReminders = reminders.slice(0, 3);
  const shown = items.slice(0, Math.max(0, 3 - shownReminders.length));
  return (
    <div aria-live="polite"
      className="no-print pointer-events-none fixed right-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-[45] flex w-[min(calc(100vw-1.5rem),340px)] flex-col gap-2 lg:right-6 lg:bottom-6">
      {shownReminders.map((n) => {
        const t = trials.get(n.trial_id!)!;
        const isToday = n.kind === "trial_today";
        return (
          <div key={n.id} role="dialog" aria-label={`Trial reminder: ${t.trial_no}`}
            className="pointer-events-auto rounded-xl bg-white p-3.5 shadow-pop ring-1 ring-line" style={{ animation: "bday-pop 0.3s ease-out" }}>
            <div className="flex items-start gap-3">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600"><FlaskConical className="size-5" /></span>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-slate-500">
                  <b className="font-semibold text-ink">{isToday ? "Your trial is today" : "Your trial is tomorrow"}</b> · {format(toDate(t.planned_date)!, "EEE d MMM")}
                </p>
                <p className="truncate text-sm font-semibold text-ink">{t.trial_no}{t.mould ? ` · ${t.mould}` : ""}</p>
                {(t.purpose || t.intern_name) && (
                  <p className="truncate text-xs text-slate-600">{[t.intern_name, t.purpose].filter(Boolean).join(" · ")}</p>
                )}
                <div className="mt-2.5 flex gap-2">
                  <Button size="sm" variant="primary" onClick={() => { closeReminder(n); nav(`/trials?trial=${t.id}`); }}>View trial</Button>
                  <Button size="sm" variant="ghost" onClick={() => closeReminder(n)}>Got it</Button>
                </div>
              </div>
              <button aria-label="Close" onClick={() => closeReminder(n)} className="-mt-1 -mr-1 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-ink"><X className="size-4" /></button>
            </div>
          </div>
        );
      })}
      {shown.map((i) => {
        const e = i.events!;
        const who = e.created_by ? profileById.get(e.created_by) : undefined;
        return (
          <div key={i.event_id} role="dialog" aria-label={`Invitation: ${e.title}`}
            className="pointer-events-auto rounded-xl bg-white p-3.5 shadow-pop ring-1 ring-line" style={{ animation: "bday-pop 0.3s ease-out" }}>
            <div className="flex items-start gap-3">
              <Avatar person={who} size={36} />
              <div className="min-w-0 flex-1">
                <p className="text-xs text-slate-500"><b className="font-semibold text-ink">{who?.full_name ?? "Someone"}</b> {Date.parse(e.updated_at) - Date.parse(i.created_at) > 5000 ? "changed an event you're invited to" : "invited you"}</p>
                <p className="truncate text-sm font-semibold text-ink">{e.title}</p>
                <p className="truncate text-xs text-slate-600">{format(toDate(e.event_date)!, "EEE d MMM")} · {eventTime(e)}{e.location ? ` · ${e.location}` : ""}</p>
                <div className="mt-2.5 flex gap-2">
                  <Button size="sm" variant="primary" onClick={() => { close(i); nav(`/events?event=${e.id}`); }}>View</Button>
                  <Button size="sm" variant="ghost" onClick={() => close(i)}>Got it</Button>
                </div>
              </div>
              <button aria-label="Close" onClick={() => close(i)} className="-mt-1 -mr-1 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-ink"><X className="size-4" /></button>
            </div>
          </div>
        );
      })}
      {reminders.length > shownReminders.length && (
        <button onClick={() => nav("/trials")} className="pointer-events-auto self-end rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-600 shadow-card ring-1 ring-line hover:text-ink">
          +{reminders.length - shownReminders.length} more trial reminders
        </button>
      )}
      {items.length > shown.length && (
        <button onClick={() => nav("/events")} className="pointer-events-auto self-end rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-600 shadow-card ring-1 ring-line hover:text-ink">
          +{items.length - shown.length} more invitations
        </button>
      )}
    </div>
  );
}
