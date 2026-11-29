-- Same helper as in 20261129000014 (that file was fixed for fresh installs: categories
-- without a short code fall back to their initials, and numbering runs per code prefix).
-- This brings the helper to databases that ran the earlier version of 0014, and gives
-- any category still missing a short code its initials when they're free.
create or replace function public.name_initials(p_name text)
returns text language sql immutable as $$
  select case
    when w is null or cardinality(w) = 0 then 'XX'
    when cardinality(w) = 1 then rpad(left(w[1], 2), 2, 'X')
    else left(w[1], 1) || left(w[2], 1)
  end
  from (select array_remove(regexp_split_to_array(trim(regexp_replace(upper(coalesce(p_name, '')), '[^A-Z0-9 ]', ' ', 'g')), '\s+'), '') as w) x
$$;

update public.categories c set short_code = public.name_initials(c.name)
where c.short_code = ''
  and not exists (select 1 from public.categories o where upper(o.short_code) = public.name_initials(c.name))
  and (select count(*) from public.categories d where d.short_code = '' and public.name_initials(d.name) = public.name_initials(c.name)) = 1;
