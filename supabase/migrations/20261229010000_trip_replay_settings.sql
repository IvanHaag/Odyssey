-- Replay tuning of one trip (src/lib/replaySettings.ts). A new trip gets a copy of its creator's general
-- settings; null (trips from before this) = follow the viewer's general settings.
alter table public.trips add column replay_settings jsonb
  check (replay_settings is null or jsonb_typeof(replay_settings) = 'object');
