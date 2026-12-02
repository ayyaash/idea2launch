-- Happy-birthday popup shows once per birthday: when the person closes it ("Thank you!"),
-- we store which birthday they were celebrating, so it stays closed on every device until next year.
alter table public.profiles add column if not exists birthday_thanked_on date;
