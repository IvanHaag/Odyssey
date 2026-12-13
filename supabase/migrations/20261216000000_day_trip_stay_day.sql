-- Day-by-day view: which day of the stay at its base a day trip happens on
-- (0 = the arrival day, 1 = the next day…). Null = placed automatically. Additive only.
alter table public.day_trips
  add column stay_day smallint check (stay_day is null or stay_day between 0 and 365);
