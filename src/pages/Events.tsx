import { useEffect, useMemo, useState } from "react";
import { addMonths, endOfMonth, format, getDay, startOfMonth } from "date-fns";
import { Cake, CalendarDays, ChevronLeft, ChevronRight, MapPin, PartyPopper, Plus } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { useStore } from "../lib/store";
import { useAuth } from "../lib/auth";
import { canContribute, isAdmin } from "../lib/perms";
import { birthdayIn, fmtBirthday, inBirthdayWeek } from "../lib/birthdays";
import { byStart, eventTime, useEvents, type RdEvent } from "../lib/events";
import { isoDay, toDate } from "../lib/format";
import type { Profile } from "../lib/types";
import { Avatar, Button, Card, PageHeader, Spinner, cx } from "../components/ui";
import { BirthdayOverlay } from "../components/Birthday";
import { EventDetail, EventForm } from "../components/Events";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export default function Events() {
  const store = useStore();
  const { me } = useAuth();
  const { events, invites, ready, error, reload } = useEvents();
  const [params, setParams] = useSearchParams();
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const today = isoDay(new Date());
  const [day, setDay] = useState(today);
  const [form, setForm] = useState<{ event?: RdEvent; day?: string } | null>(null);
  const [replay, setReplay] = useState(false);
  const openId = params.get("event");
  const open = openId ? events.find((e) => e.id === openId) : undefined;
  const setOpen = (id: string | null) => setParams(id ? { event: id } : {}, { replace: true });

  // Opening an event from a notification shows its month and day.
  useEffect(() => {
    if (open) { setMonth(startOfMonth(toDate(open.event_date)!)); setDay(open.event_date); }
  }, [open?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const people = useMemo(() => store.profiles.filter((p) => p.is_active && p.role !== "intern" && p.birth_month && p.birth_day), [store.profiles]);
  const birthdaysOn = useMemo(() => {
    const m = new Map<string, Profile[]>();
    for (const p of people) {
      const b = birthdayIn(p, month.getFullYear());
      if (b && b.getMonth() === month.getMonth()) m.set(isoDay(b), [...(m.get(isoDay(b)) ?? []), p]);
    }
    return m;
  }, [people, month]);
  const eventsOn = useMemo(() => {
    const m = new Map<string, RdEvent[]>();
    for (const e of [...events].sort(byStart)) m.set(e.event_date, [...(m.get(e.event_date) ?? []), e]);
    return m;
  }, [events]);
  const invitedTo = useMemo(() => new Set(invites.filter((i) => i.user_id === me?.id).map((i) => i.event_id)), [invites, me]);
  const upcoming = events.filter((e) => e.event_date >= today && (invitedTo.has(e.id) || e.created_by === me?.id)).sort(byStart).slice(0, 6);

  if (!store.ready || !ready) return <Spinner />;
  const first = startOfMonth(month);
  const lead = (getDay(first) + 6) % 7; // Monday first
  const total = endOfMonth(month).getDate();
  const cells: (string | null)[] = [...Array(lead).fill(null),
    ...Array.from({ length: total }, (_, i) => isoDay(new Date(month.getFullYear(), month.getMonth(), i + 1)))];
  while (cells.length % 7) cells.push(null);
  const celebrating = people.filter((p) => inBirthdayWeek(p, new Date()));
  const canAdd = canContribute(me);
  const dayEvents = eventsOn.get(day) ?? [];
  const dayBirthdays = day.slice(0, 7) === format(month, "yyyy-MM") ? birthdaysOn.get(day) ?? [] : [];
  const missing = store.profiles.filter((p) => p.is_active && p.role !== "intern" && !p.birth_month).length;

  return (
    <div className="mx-auto max-w-[1400px]">
      <PageHeader icon={<CalendarDays />} title="R&D Events" subtitle="Team events and birthdays on one calendar."
        actions={<>
          <div className="flex items-center rounded-lg bg-white shadow-card ring-1 ring-line">
            <button aria-label="Previous month" className="p-2 text-slate-500 hover:text-ink" onClick={() => setMonth(addMonths(month, -1))}><ChevronLeft className="size-4" /></button>
            <span className="w-32 text-center text-sm font-semibold text-ink sm:w-36">{format(month, "MMMM yyyy")}</span>
            <button aria-label="Next month" className="p-2 text-slate-500 hover:text-ink" onClick={() => setMonth(addMonths(month, 1))}><ChevronRight className="size-4" /></button>
          </div>
          {format(month, "yyyy-MM") !== today.slice(0, 7) && <Button onClick={() => { setMonth(startOfMonth(new Date())); setDay(today); }}>Today</Button>}
          {canAdd && <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setForm({ day })}>New event</Button>}
        </>} />

      {error && <p className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800 ring-1 ring-amber-200">Events can't load yet: the database update for events hasn't been run.</p>}

      {celebrating.length > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-brand-50 px-4 py-3 ring-1 ring-brand-200">
          <PartyPopper className="size-5 shrink-0 text-brand-600" />
          <p className="min-w-0 flex-1 text-sm text-ink">
            <span className="font-semibold">Birthday week: </span>
            {celebrating.map((p) => `${p.full_name} (${fmtBirthday(p)})`).join(", ")}
          </p>
          {me && celebrating.some((p) => p.id === me.id) && <Button size="sm" className="ml-auto" onClick={() => setReplay(true)}>Celebrate again</Button>}
        </div>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Card className="overflow-hidden">
          <div className="grid grid-cols-7 border-b border-line-soft bg-slate-50/80 text-center text-xs font-medium text-slate-500">
            {WEEKDAYS.map((d) => <div key={d} className="py-2">{d}</div>)}
          </div>
          <div className="grid grid-cols-7">
            {cells.map((d, i) => {
              const evs = d ? eventsOn.get(d) ?? [] : [];
              const bdays = d ? birthdaysOn.get(d) ?? [] : [];
              const n = evs.length + bdays.length;
              return (
                <div key={i} role={d ? "button" : undefined} tabIndex={d ? 0 : undefined} aria-label={d ? format(toDate(d)!, "d MMMM") : undefined}
                  onClick={() => d && setDay(d)} onKeyDown={(e) => d && (e.key === "Enter" || e.key === " ") && setDay(d)}
                  onDoubleClick={() => d && canAdd && setForm({ day: d })}
                  className={cx("min-h-16 min-w-0 border-r border-b border-line-soft p-1 sm:min-h-28 sm:p-1.5 [&:nth-child(7n)]:border-r-0 [&:nth-last-child(-n+7)]:border-b-0",
                    !d ? "bg-slate-50/60" : "cursor-pointer hover:bg-slate-50", d === day && "bg-brand-50/60 hover:bg-brand-50/60")}>
                  {d && (
                    <>
                      <span className={cx("grid size-7 place-items-center rounded-full text-sm",
                        d === today ? "bg-cta font-semibold text-on-accent" : d === day ? "font-semibold text-brand-600" : "text-slate-500")}>{Number(d.slice(8))}</span>
                      {/* phone: dots */}
                      {n > 0 && (
                        <div className="mt-0.5 flex flex-wrap gap-0.5 px-1 sm:hidden">
                          {bdays.length > 0 && <Cake className="size-3 text-brand-600" aria-label="Birthday" />}
                          {evs.slice(0, 3).map((e) => <span key={e.id} className="size-1.5 rounded-full bg-navy-500" />)}
                        </div>
                      )}
                      {/* larger screens: chips */}
                      <div className="mt-1 hidden space-y-1 sm:block">
                        {bdays.map((p) => (
                          <div key={p.id} title={`${p.full_name}'s birthday`} className="flex min-w-0 items-center gap-1 rounded-md bg-brand-50 px-1.5 py-0.5 text-xs font-medium text-brand-700 ring-1 ring-brand-200">
                            <Cake className="size-3 shrink-0" /><span className="truncate">{p.full_name.split(" ")[0]}</span>
                          </div>
                        ))}
                        {evs.slice(0, bdays.length ? 2 : 3).map((e) => (
                          <button key={e.id} type="button" title={`${e.title} · ${eventTime(e)}`} onClick={(ev) => { ev.stopPropagation(); setDay(d); setOpen(e.id); }}
                            className={cx("flex w-full min-w-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-left text-xs ring-1",
                              invitedTo.has(e.id) || e.created_by === me?.id ? "bg-navy-50 font-medium text-navy-800 ring-navy-200" : "bg-white text-slate-700 ring-line hover:bg-slate-50")}>
                            {e.start_time && <span className="shrink-0 text-slate-500">{e.start_time.slice(0, 5)}</span>}
                            <span className="truncate">{e.title}</span>
                          </button>
                        ))}
                        {evs.length > (bdays.length ? 2 : 3) && <p className="px-1.5 text-[11px] font-medium text-slate-500">+{evs.length - (bdays.length ? 2 : 3)} more</p>}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
          </div>
        </Card>

        <div className="space-y-4">
          <Card className="p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-ink">{day === today ? "Today" : format(toDate(day)!, "EEEE d MMMM")}</h2>
              {canAdd && <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setForm({ day })}>Add</Button>}
            </div>
            {dayEvents.length === 0 && dayBirthdays.length === 0 ? <p className="text-sm text-slate-500">Nothing on this day.</p> : (
              <ul className="space-y-2">
                {dayBirthdays.map((p) => (
                  <li key={p.id} className="flex items-center gap-2.5 text-sm">
                    <Avatar person={p} size={28} />
                    <span className="min-w-0 flex-1 truncate text-ink">{p.full_name}'s birthday</span>
                    <Cake className="size-4 text-brand-600" />
                  </li>
                ))}
                {dayEvents.map((e) => <EventRow key={e.id} e={e} onOpen={() => setOpen(e.id)} />)}
              </ul>
            )}
          </Card>
          <Card className="p-4">
            <h2 className="mb-3 text-sm font-semibold text-ink">My upcoming events</h2>
            {upcoming.length === 0 ? <p className="text-sm text-slate-500">You're not invited to anything coming up.</p> : (
              <ul className="space-y-2">{upcoming.map((e) => <EventRow key={e.id} e={e} showDate onOpen={() => setOpen(e.id)} />)}</ul>
            )}
          </Card>
          {missing > 0 && (
            <p className="px-1 text-xs text-slate-500">
              {missing} {missing === 1 ? "person hasn't" : "people haven't"} added a birthday yet.{" "}
              {isAdmin(me) ? <>Add them in <Link to="/admin" className="font-medium text-brand-600 hover:underline">Admin panel</Link>.</> : <>Add yours in <Link to="/account" className="font-medium text-brand-600 hover:underline">My account</Link>.</>}
            </p>
          )}
        </div>
      </div>

      {open && !form && (
        <EventDetail event={open} invites={invites} onClose={() => setOpen(null)} onChanged={reload}
          onEdit={() => setForm({ event: open })} />
      )}
      {form && (
        <EventForm event={form.event} invites={invites} day={form.day} onClose={() => setForm(null)}
          onSaved={() => { setForm(null); reload(); }} />
      )}
      {replay && <BirthdayOverlay force onDone={() => setReplay(false)} />}
    </div>
  );
}

function EventRow({ e, onOpen, showDate }: { e: RdEvent; onOpen: () => void; showDate?: boolean }) {
  return (
    <li>
      <button type="button" onClick={onOpen} className="-mx-2 flex w-[calc(100%+1rem)] items-start gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-slate-50">
        <span className="mt-0.5 w-12 shrink-0 text-xs font-medium text-slate-500">{showDate ? format(toDate(e.event_date)!, "d MMM") : e.start_time ? e.start_time.slice(0, 5) : "All day"}</span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium text-ink">{e.title}</span>
          <span className="flex items-center gap-1 truncate text-xs text-slate-500">
            {showDate && eventTime(e)}{showDate && e.location && " · "}
            {e.location && <><MapPin className="size-3 shrink-0" />{e.location}</>}
          </span>
        </span>
      </button>
    </li>
  );
}
