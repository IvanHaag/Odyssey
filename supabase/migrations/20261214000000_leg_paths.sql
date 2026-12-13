-- M3: legs store their route as GeoJSON (easy to read/write through the API);
-- the spatial geom column is filled from it by a trigger. Additive only.

alter table public.legs
  add column path jsonb,
  add column error text;

comment on column public.legs.path is 'GeoJSON LineString of the route, as stored when computed';
comment on column public.legs.error is 'Why routing failed (e.g. no road connection); null when ok';

create function public.legs_set_geom() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.path is null then
    new.geom := null;
  elsif tg_op = 'INSERT' or new.path is distinct from old.path then
    new.geom := extensions.st_geomfromgeojson(new.path::text)::extensions.geography;
  end if;
  return new;
end;
$$;

revoke all on function public.legs_set_geom() from public, anon, authenticated;

create trigger legs_set_geom before insert or update on public.legs
  for each row execute function public.legs_set_geom();
