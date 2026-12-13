-- M2: stops and POIs are written as plain lng/lat; geom is derived for spatial queries.
-- (Tables are still empty, so the columns can be replaced.)

alter table public.stops drop column geom;
alter table public.stops
  add column lng double precision not null check (lng between -180 and 180),
  add column lat double precision not null check (lat between -90 and 90),
  add column geom extensions.geography (Point, 4326)
    generated always as (extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography) stored;

alter table public.pois drop column geom;
alter table public.pois
  add column lng double precision not null check (lng between -180 and 180),
  add column lat double precision not null check (lat between -90 and 90),
  add column geom extensions.geography (Point, 4326)
    generated always as (extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326)::extensions.geography) stored;

-- Reorder all stops of a trip in one transaction (the (trip_id, position) unique
-- constraint is deferred, so positions can be swapped). Runs as the caller: RLS applies.
create function public.reorder_stops(p_trip_id uuid, p_stop_ids uuid[]) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  expected int;
begin
  select count(*) into expected from public.stops where trip_id = p_trip_id;
  if expected <> coalesce(array_length(p_stop_ids, 1), 0) then
    raise exception 'reorder_stops: expected % stop ids, got %', expected, coalesce(array_length(p_stop_ids, 1), 0);
  end if;

  update public.stops s
     set position = o.ord
    from unnest(p_stop_ids) with ordinality as o(id, ord)
   where s.id = o.id and s.trip_id = p_trip_id;

  if not found then
    raise exception 'reorder_stops: trip not found or not accessible';
  end if;
end;
$$;

revoke all on function public.reorder_stops(uuid, uuid[]) from public, anon;
grant execute on function public.reorder_stops(uuid, uuid[]) to authenticated;
