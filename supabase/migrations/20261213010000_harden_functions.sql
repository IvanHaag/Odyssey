-- Fixes from the Supabase advisors after the init migration.

-- 1. RLS helpers move out of the API-exposed schema. Policies reference them by OID, so they keep working.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

alter function public.is_member(uuid) set schema private;
alter function public.is_owner(uuid) set schema private;
alter function public.can_access_trip(uuid) set schema private;

-- Function bodies are resolved at run time, so the ones naming each other are recreated.
create or replace function private.is_member(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members m
                 where m.group_id = gid and m.user_id = (select auth.uid()));
$$;

create or replace function private.is_owner(gid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.group_members m
                 where m.group_id = gid and m.user_id = (select auth.uid()) and m.role = 'owner');
$$;

create or replace function private.can_access_trip(tid uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.trips t where t.id = tid and private.is_member(t.group_id));
$$;

revoke all on function private.is_member(uuid), private.is_owner(uuid), private.can_access_trip(uuid) from public, anon;
grant execute on function private.is_member(uuid), private.is_owner(uuid), private.can_access_trip(uuid) to authenticated;

-- 2. Trigger functions are not meant to be called through the API (triggers still fire).
revoke all on function public.handle_new_user(), public.handle_new_group() from public, anon, authenticated;

-- 3. Pin search_path on the remaining function.
alter function public.touch_updated_at() set search_path = '';

-- 4. Evaluate auth.uid() once per query, not once per row.
drop policy profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated using (
  id = (select auth.uid()) or exists (
    select 1 from public.group_members a join public.group_members b on a.group_id = b.group_id
    where a.user_id = (select auth.uid()) and b.user_id = profiles.id));

drop policy profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

drop policy groups_insert on public.groups;
create policy groups_insert on public.groups for insert to authenticated
  with check (created_by = (select auth.uid()));

drop policy members_delete on public.group_members;
create policy members_delete on public.group_members for delete to authenticated
  using (private.is_owner(group_id) or user_id = (select auth.uid()));
