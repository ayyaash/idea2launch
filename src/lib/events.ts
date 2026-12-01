import { useCallback, useEffect, useState } from "react";
import { format } from "date-fns";
import { supabase, fetchAll } from "./supabase";
import { useStore } from "./store";
import { toDate } from "./format";

export interface RdEvent {
  id: string;
  title: string;
  description: string;
  location: string;
  event_date: string;
  start_time: string | null;
  end_time: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface EventInvite {
  event_id: string;
  user_id: string;
  seen_at: string | null;
  created_at: string;
}

/** "10:00" from "10:00:00". */
export const hhmm = (t: string | null) => (t ? t.slice(0, 5) : "");

export function eventTime(e: Pick<RdEvent, "start_time" | "end_time">) {
  if (!e.start_time) return "All day";
  return e.end_time ? `${hhmm(e.start_time)} – ${hhmm(e.end_time)}` : hhmm(e.start_time);
}

export const eventWhen = (e: RdEvent) => `${format(toDate(e.event_date)!, "EEEE d MMMM yyyy")} · ${eventTime(e)}`;

/** Sort by date, then all-day first, then start time. */
export const byStart = (a: RdEvent, b: RdEvent) =>
  a.event_date.localeCompare(b.event_date) || (a.start_time ?? "").localeCompare(b.start_time ?? "") || a.title.localeCompare(b.title);

/** Events and invites. Reloads when new notifications arrive (they come with invites and changes). */
export function useEvents() {
  const { notifications } = useStore();
  const [events, setEvents] = useState<RdEvent[]>([]);
  const [invites, setInvites] = useState<EventInvite[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  const reload = useCallback(async () => {
    try {
      const [ev, inv] = await Promise.all([
        fetchAll<RdEvent>((a, b) => supabase.from("events").select("*").order("event_date").range(a, b)),
        fetchAll<EventInvite>((a, b) => supabase.from("event_invites").select("*").range(a, b)),
      ]);
      setEvents(ev); setInvites(inv); setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    setReady(true);
  }, []);

  const latest = notifications[0]?.id;
  useEffect(() => { reload(); }, [reload, latest]);
  return { events, invites, ready, error, reload };
}
