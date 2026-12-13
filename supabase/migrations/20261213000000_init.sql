-- Odyssey M0: schema + row-level security
create extension if not exists postgis with schema extensions;

-- ---------- Types ----------
create type public.member_role as enum ('owner', 'member');
create type public.trip_visibility as enum ('private', 'group', 'public');
create type public.stop_kind as enum ('start', 'pass', 'overnight', 'end');
create type public.route_mode as enum ('fastest', 'no_highways', 'custom', 'drawn', 'imported');
create type public.import_source as enum ('google_timeline', 'gpx');

-- ---------- Tables ----------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  display_name text,
  locale text not null default 'en' check (locale in ('en', 'es')),
  created_at timestamptz not null default now()
);

create table public.groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create table public.group_members (
  group_id uuid not null references public.groups (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role public.member_role not null default 'member',
  created_at timestamptz not null default now(),
  primary key (group_id, user_id)
);

create table public.trips (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.groups (id) on delete cascade,
  title text not null,
  description text,
  start_date date,
  end_date date,
  visibility public.trip_visibility not null default 'group',
  cover_photo_id uuid,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.stops (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  position integer not null,
  name text not null,
  place_label text,
  geom extensions.geography (Point, 4326) not null,
  kind public.stop_kind not null default 'pass',
  nights integer not null default 0 check (nights >= 0),
  arrive_at timestamptz,
  depart_at timestamptz,
  notes text,
  unique (trip_id, position) deferrable initially deferred
);

create table public.legs (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  from_stop_id uuid not null references public.stops (id) on delete cascade,
  to_stop_id uuid not null references public.stops (id) on delete cascade,
  route_mode public.route_mode not null default 'fastest',
  waypoints jsonb not null default '[]'::jsonb,
  geom extensions.geography (LineString, 4326),
  distance_m double precision,
  duration_s double precision,
  provider text,
  computed_at timestamptz,
  notes text,
  unique (from_stop_id, to_stop_id)
);

create table public.pois (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  leg_id uuid references public.legs (id) on delete set null,
  stop_id uuid references public.stops (id) on delete set null,
  name text not null,
  category text,
  geom extensions.geography (Point, 4326) not null,
  visited_at timestamptz,
  notes text
);

-- Created now, unused until the photos stage.
create table public.photos (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  poi_id uuid references public.pois (id) on delete set null,
  source text not null,
  uri text not null,
  taken_at timestamptz,
  geom extensions.geography (Point, 4326)
);

alter table public.trips
  add constraint trips_cover_photo_fk foreign key (cover_photo_id) references public.photos (id) on delete set null;

-- Metadata only; the raw history file is never stored.
create table public.imports (
  id uuid primary key default gen_random_uuid(),
  trip_id uuid not null references public.trips (id) on delete cascade,
  source public.import_source not null,
  filename text,
  created_by uuid not null default auth.uid() references auth.users (id),
  created_at timestamptz not null default now()
);

create index on public.group_members (user_id);
create index on public.trips (group_id);
create index on public.stops (trip_id, position);
create index on public.legs (trip_id);
create index on public.pois (trip_id);
create index on public.photos (trip_id);
create index on public.imports (trip_id);

-- ---------- Helpers ----------
-- security definer so policies can check membership without recursing into group_members RLS.
create function public.is_member(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members m where m.group_id = gid and m.user_id = auth.uid());
$$;

create function public.is_owner(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members m
                 where m.group_id = gid and m.user_id = auth.uid() and m.role = 'owner');
$$;

create function public.can_access_trip(tid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.trips t where t.id = tid and public.is_member(t.group_id));
$$;

-- New auth user -> profile row.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data ->> 'display_name', split_part(new.email, '@', 1)));
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Group creator becomes its owner.
create function public.handle_new_group() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.group_members (group_id, user_id, role) values (new.id, new.created_by, 'owner');
  return new;
end;
$$;
create trigger on_group_created after insert on public.groups
  for each row execute function public.handle_new_group();

create function public.touch_updated_at() returns trigger
language plpgsql as $$
begin new.updated_at = now(); return new; end;
$$;
create trigger trips_touch before update on public.trips
  for each row execute function public.touch_updated_at();

-- ---------- Row-level security ----------
alter table public.profiles enable row level security;
alter table public.groups enable row level security;
alter table public.group_members enable row level security;
alter table public.trips enable row level security;
alter table public.stops enable row level security;
alter table public.legs enable row level security;
alter table public.pois enable row level security;
alter table public.photos enable row level security;
alter table public.imports enable row level security;

-- Profiles: yourself, plus anyone you share a group with.
create policy profiles_select on public.profiles for select to authenticated using (
  id = auth.uid() or exists (
    select 1 from public.group_members a join public.group_members b on a.group_id = b.group_id
    where a.user_id = auth.uid() and b.user_id = profiles.id));
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Groups
create policy groups_select on public.groups for select to authenticated using (public.is_member(id));
create policy groups_insert on public.groups for insert to authenticated with check (created_by = auth.uid());
create policy groups_update on public.groups for update to authenticated using (public.is_owner(id));
create policy groups_delete on public.groups for delete to authenticated using (public.is_owner(id));

-- Members: everyone sees the roster; only owners manage it (invites go through a Netlify Function).
create policy members_select on public.group_members for select to authenticated using (public.is_member(group_id));
create policy members_insert on public.group_members for insert to authenticated with check (public.is_owner(group_id));
create policy members_update on public.group_members for update to authenticated using (public.is_owner(group_id));
create policy members_delete on public.group_members for delete to authenticated
  using (public.is_owner(group_id) or user_id = auth.uid());

-- Trips: every member can edit (no viewer role yet).
create policy trips_all on public.trips for all to authenticated
  using (public.is_member(group_id)) with check (public.is_member(group_id));

-- Child tables go through their trip.
create policy stops_all on public.stops for all to authenticated
  using (public.can_access_trip(trip_id)) with check (public.can_access_trip(trip_id));
create policy legs_all on public.legs for all to authenticated
  using (public.can_access_trip(trip_id)) with check (public.can_access_trip(trip_id));
create policy pois_all on public.pois for all to authenticated
  using (public.can_access_trip(trip_id)) with check (public.can_access_trip(trip_id));
create policy photos_all on public.photos for all to authenticated
  using (public.can_access_trip(trip_id)) with check (public.can_access_trip(trip_id));
create policy imports_all on public.imports for all to authenticated
  using (public.can_access_trip(trip_id)) with check (public.can_access_trip(trip_id));
