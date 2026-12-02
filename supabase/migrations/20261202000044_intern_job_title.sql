-- Intern logins get the job title "R&D Intern" unless someone types another one.
create or replace function public.intern_default_title()
returns trigger language plpgsql as $$
begin
  if new.role::text = 'intern' and btrim(coalesce(new.job_title, '')) = '' then
    new.job_title := 'R&D Intern';
  end if;
  return new;
end $$;
drop trigger if exists profiles_intern_title on public.profiles;
create trigger profiles_intern_title before insert or update of role, job_title on public.profiles
  for each row execute function public.intern_default_title();

update public.profiles set job_title = 'R&D Intern' where role::text = 'intern' and btrim(job_title) = '';
