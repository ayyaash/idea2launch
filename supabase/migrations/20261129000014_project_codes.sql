-- Project codes RD-YY-CC-NN: two-digit start year, category short code, number from 01
-- within each category and year (Yash, 2026-11-29).
alter table public.categories add column if not exists short_code text not null default '';
create unique index if not exists categories_short_code_key
  on public.categories (upper(short_code)) where short_code <> '';

update public.categories c set short_code = v.code
from (values
  ('Pens', 'PN'), ('Back to School', 'BS'), ('Edu Toy', 'ET'), ('Books', 'BK'),
  ('Office & Others', 'OF'), ('Colours', 'CL'), ('Customized orders', 'CO'), ('Bag', 'BG'),
  ('5s Related', '5S'), ('R&D other', 'RO'), ('Growth', 'GR')
) as v(name, code)
where c.name = v.name and c.short_code = '';

-- Two letters from a name, like the app's initials(): first letters of the first two words,
-- or the first two letters of a single word.
create or replace function public.name_initials(p_name text)
returns text language sql immutable as $$
  select case
    when w is null or cardinality(w) = 0 then 'XX'
    when cardinality(w) = 1 then rpad(left(w[1], 2), 2, 'X')
    else left(w[1], 1) || left(w[2], 1)
  end
  from (select array_remove(regexp_split_to_array(trim(regexp_replace(upper(coalesce(p_name, '')), '[^A-Z0-9 ]', ' ', 'g')), '\s+'), '') as w) x
$$;

-- Renumber every existing project, in the order the projects were added.
-- A category with no short code falls back to the initials of its name (as the app does),
-- and numbering runs per code prefix, so categories that end up with the same letters
-- never produce the same project code.
with coded as (
  select p.id, p.created_at,
    'RD-' || to_char(coalesce(p.start_date, p.created_at::date), 'YY') || '-'
      || coalesce(nullif(upper(c.short_code), ''), public.name_initials(c.name), 'XX') || '-' as prefix
  from public.projects p
  left join public.categories c on c.id = p.category_id
), numbered as (
  select id, prefix || lpad(row_number() over (partition by prefix order by created_at, id)::text, 2, '0') as new_code
  from coded
)
update public.projects p set code = n.new_code
from numbered n where n.id = p.id and p.code <> n.new_code;
