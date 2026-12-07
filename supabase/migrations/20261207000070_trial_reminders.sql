-- Trial reminders (Yash, 2026-12-07): the trial's responsible person gets a bell notification the day
-- before the planned trial date and on the day itself, and a popup in the app until they close it.
-- Done, cancelled and postponed trials get no reminders.
--
-- The app asks for the reminders when it opens (and again when the date changes while it is open):
-- trial_reminders() writes them for the signed-in person only, once per trial, kind and day.

alter table public.notifications add column if not exists trial_id uuid references public.trials (id) on delete cascade;
-- the day a reminder is for (so a trial moved to another date reminds again)
alter table public.notifications add column if not exists remind_date date;
create unique index if not exists notifications_trial_reminder_once
  on public.notifications (user_id, trial_id, kind, remind_date) where trial_id is not null and remind_date is not null;

create or replace function public.trial_reminders(p_today date)
returns integer language plpgsql security definer set search_path = public as $$
declare
  d date;
  n integer;
begin
  if auth.uid() is null then return 0; end if;
  -- the browser's own date (time zones), but never more than a day from the server's
  d := least(greatest(coalesce(p_today, current_date), current_date - 1), current_date + 1);
  insert into public.notifications (user_id, actor_id, kind, title, trial_id, project_id, remind_date)
  select auth.uid(), null,
         case when t.planned_date = d then 'trial_today' else 'trial_tomorrow' end,
         case when t.planned_date = d then 'Trial today: ' else 'Trial tomorrow: ' end
           || coalesce(nullif(t.trial_no, ''), 'trial')
           || coalesce(' · ' || nullif(t.mould, ''), '')
           || coalesce(' (' || nullif(t.intern_name, '') || ')', ''),
         t.id, t.project_id, t.planned_date
  from public.trials t
  where t.owner_id = auth.uid()
    and t.planned_date in (d, d + 1)
    and t.status not in ('done', 'cancelled', 'postponed')
  on conflict (user_id, trial_id, kind, remind_date) where trial_id is not null and remind_date is not null do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke execute on function public.trial_reminders(date) from public, anon;
grant execute on function public.trial_reminders(date) to authenticated;
