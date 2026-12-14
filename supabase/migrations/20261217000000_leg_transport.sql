-- How each leg was travelled. Road transports are routed on roads (bike on the cycling network), a train on
-- the railways, a boat on ferry lines, a plane in an arc. Additive only: existing legs become 'car'.
alter table public.legs
  add column transport text not null default 'car'
    check (transport in ('car', 'bus', 'plane', 'motorcycle', 'bike', 'boat', 'train'));
