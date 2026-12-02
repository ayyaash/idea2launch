-- Each intern is bound to one of the Intern logins. "Which intern are you?" on a login lists only
-- the interns bound to it, and an Intern login sees only its own interns' to-dos.
-- An intern not bound yet (added before this change) shows on every Intern login until someone
-- picks their login on My account → Interns.
alter table public.interns add column if not exists login_id uuid references public.profiles (id) on delete set null;
create index if not exists interns_login_idx on public.interns (login_id);

-- only an Intern login can be picked
create or replace function public.intern_login_check()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.login_id is not null and not exists (select 1 from public.profiles p where p.id = new.login_id and p.role::text = 'intern') then
    raise exception 'Pick an Intern login for this intern.';
  end if;
  return new;
end $$;
drop trigger if exists interns_login_check on public.interns;
create trigger interns_login_check before insert or update of login_id on public.interns
  for each row execute function public.intern_login_check();

/** Can the signed-in person see (and work on) this intern's to-dos? */
create or replace function public.can_see_intern(p_intern uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_intern is not null and exists (
    select 1 from public.interns i where i.id = p_intern and (
      (public.is_intern() and (i.login_id = auth.uid() or i.login_id is null))
      or public.sees_all_interns()
      or i.supervisor_id = auth.uid()))
$$;
