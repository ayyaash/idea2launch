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

-- Renumber every existing project, in the order the projects were added.
with numbered as (
  select p.id,
    'RD-' || to_char(coalesce(p.start_date, p.created_at::date), 'YY') || '-'
      || coalesce(nullif(upper(c.short_code), ''), 'XX') || '-'
      || lpad(row_number() over (
           partition by p.category_id, to_char(coalesce(p.start_date, p.created_at::date), 'YY')
           order by p.created_at, p.id)::text, 2, '0') as new_code
  from public.projects p
  left join public.categories c on c.id = p.category_id
)
update public.projects p set code = n.new_code
from numbered n where n.id = p.id and p.code <> n.new_code;
