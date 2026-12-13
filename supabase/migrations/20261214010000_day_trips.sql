-- Day trips: outings from a base stop (base -> A -> B -> base), shown as a group under the base.
-- Stops are either on the main route (day_trip_id null) or inside a day trip.
-- No data is removed: existing stops stay on the main route.

create table public.day_trips (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  base_stop_id uuid not null references public.stops (id) on delete cascade,
  position integer not null,
  title text,
  day date,
  notes text,
  created_at timestamptz not null default now(),
  unique (base_stop_id, position) deferrable initially deferred
);
create index on public.day_trips (trip_id);

alter table public.day_trips enable row level security;
create policy day_trips_all on public.day_trips for all to authenticated
  using (private.can_access_trip(trip_id)) with check (private.can_access_trip(trip_id));

alter table public.stops
  add column day_trip_id uuid references public.day_trips (id) on delete cascade;
create index on public.stops (day_trip_id);

-- Positions now count within their own list (main route, or one day trip).
alter table public.stops drop constraint stops_trip_id_position_key;
alter table public.stops add constraint stops_list_position_key
  unique nulls not distinct (trip_id, day_trip_id, position) deferrable initially deferred;

-- ---------- Helpers (run as the caller, so RLS applies) ----------

-- Renumber one list 1..n in its current order.
create function private.renumber_stops(p_trip_id uuid, p_day_trip_id uuid) returns void
language sql security invoker set search_path = '' as $$
  update public.stops s set position = o.rn
    from (select id, row_number() over (order by position, id) rn
            from public.stops
           where trip_id = p_trip_id and day_trip_id is not distinct from p_day_trip_id) o
   where s.id = o.id and s.position <> o.rn;
$$;

create function private.renumber_day_trips(p_base_stop_id uuid) returns void
language sql security invoker set search_path = '' as $$
  update public.day_trips d set position = o.rn
    from (select id, row_number() over (order by position, id) rn
            from public.day_trips where base_stop_id = p_base_stop_id) o
   where d.id = o.id and d.position <> o.rn;
$$;

grant usage on schema private to authenticated;
revoke all on function private.renumber_stops(uuid, uuid), private.renumber_day_trips(uuid) from public, anon;
grant execute on function private.renumber_stops(uuid, uuid), private.renumber_day_trips(uuid) to authenticated;

-- ---------- API ----------

-- Reorder one list (main route when p_day_trip_id is null).
drop function public.reorder_stops(uuid, uuid[]);
create function public.reorder_stops(p_trip_id uuid, p_stop_ids uuid[], p_day_trip_id uuid default null) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  expected int;
begin
  select count(*) into expected from public.stops
   where trip_id = p_trip_id and day_trip_id is not distinct from p_day_trip_id;
  if expected <> coalesce(array_length(p_stop_ids, 1), 0) then
    raise exception 'reorder_stops: expected % stop ids, got %', expected, coalesce(array_length(p_stop_ids, 1), 0);
  end if;

  update public.stops s
     set position = o.ord
    from unnest(p_stop_ids) with ordinality as o(id, ord)
   where s.id = o.id and s.trip_id = p_trip_id and s.day_trip_id is not distinct from p_day_trip_id;

  if not found then
    raise exception 'reorder_stops: trip not found or not accessible';
  end if;
end;
$$;

-- Move a stop into a list (main route when p_day_trip_id is null) at a 0-based index.
-- Removes a day trip that becomes empty.
create function public.move_stop(p_stop_id uuid, p_day_trip_id uuid, p_index integer) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  s public.stops;
  target public.day_trips;
  ids uuid[];
  idx int;
begin
  select * into s from public.stops where id = p_stop_id;
  if not found then raise exception 'move_stop: stop not found'; end if;

  if p_day_trip_id is not null then
    select * into target from public.day_trips where id = p_day_trip_id;
    if not found or target.trip_id <> s.trip_id then raise exception 'move_stop: day trip not found in this trip'; end if;
    if target.base_stop_id = s.id then raise exception 'move_stop: a stop cannot be a day trip from itself'; end if;
    if exists (select 1 from public.day_trips where base_stop_id = s.id) then
      raise exception 'move_stop: this stop is a base for day trips and must stay on the main route';
    end if;
  end if;

  -- Target list without the stop, then insert it at the index.
  select coalesce(array_agg(id order by position), '{}') into ids
    from public.stops
   where trip_id = s.trip_id and day_trip_id is not distinct from p_day_trip_id and id <> s.id;
  idx := greatest(0, least(coalesce(p_index, cardinality(ids)), cardinality(ids)));
  ids := ids[1:idx] || s.id || ids[idx + 1:];

  update public.stops set day_trip_id = p_day_trip_id where id = s.id;
  update public.stops st set position = o.ord
    from unnest(ids) with ordinality as o(id, ord)
   where st.id = o.id and st.position <> o.ord;

  -- Tidy the list it came from.
  if s.day_trip_id is distinct from p_day_trip_id then
    if s.day_trip_id is not null and not exists (select 1 from public.stops where day_trip_id = s.day_trip_id) then
      delete from public.day_trips where id = s.day_trip_id
        returning base_stop_id into target.base_stop_id;
      perform private.renumber_day_trips(target.base_stop_id);
    else
      perform private.renumber_stops(s.trip_id, s.day_trip_id);
    end if;
  end if;
end;
$$;

-- Start a new day trip from a base (a main-route stop) containing one stop. Returns its id.
create function public.create_day_trip(p_base_stop_id uuid, p_stop_id uuid) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare
  base public.stops;
  new_id uuid;
begin
  select * into base from public.stops where id = p_base_stop_id;
  if not found then raise exception 'create_day_trip: base stop not found'; end if;
  if base.day_trip_id is not null then raise exception 'create_day_trip: the base must be on the main route'; end if;

  insert into public.day_trips (trip_id, base_stop_id, position)
  values (base.trip_id, base.id,
          coalesce((select max(position) from public.day_trips where base_stop_id = base.id), 0) + 1)
  returning id into new_id;

  perform public.move_stop(p_stop_id, new_id, 0);
  return new_id;
end;
$$;

revoke all on function public.reorder_stops(uuid, uuid[], uuid), public.move_stop(uuid, uuid, integer),
  public.create_day_trip(uuid, uuid) from public, anon;
grant execute on function public.reorder_stops(uuid, uuid[], uuid), public.move_stop(uuid, uuid, integer),
  public.create_day_trip(uuid, uuid) to authenticated;
