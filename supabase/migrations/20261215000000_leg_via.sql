-- M4: route control per leg. A 'custom' leg is routed through user-picked via points ([lng, lat] pairs);
-- a 'drawn' leg stores the user's own line in path. Additive only.
alter table public.legs
  add column via jsonb check (via is null or jsonb_typeof(via) = 'array');
