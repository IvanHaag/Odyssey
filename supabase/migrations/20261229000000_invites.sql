-- Invites with a code. group_id null = an invite to the beta (create an account, then your own groups);
-- otherwise an invite to that group, which the person accepts or declines inside the app.
-- Rows are written by /api/invites (service role) and by the functions below, never directly by clients.

create table public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);
alter table public.app_admins enable row level security;
revoke all on public.app_admins from anon, authenticated;
grant select on public.app_admins to authenticated;
grant all on public.app_admins to service_role;
create policy app_admins_select on public.app_admins for select to authenticated
  using (user_id = (select auth.uid()));

-- Whoever made the first group runs the beta.
insert into public.app_admins (user_id)
select created_by from public.groups order by created_at limit 1;

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  group_id uuid references public.groups (id) on delete cascade,
  email text not null check (email = lower(email)),
  invited_by uuid not null references auth.users (id) on delete cascade,
  code_hash text not null unique,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined', 'revoked')),
  last_sent_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  -- One invite per address and group; sending again renews it.
  unique nulls not distinct (group_id, email)
);
create index on public.invites (email);
create index on public.invites (invited_by, last_sent_at);

alter table public.invites enable row level security;
revoke all on public.invites from anon, authenticated;
grant select (id, group_id, email, invited_by, status, last_sent_at, expires_at, created_at) on public.invites to authenticated;
grant all on public.invites to service_role;
create policy invites_select on public.invites for select to authenticated using (
  case when group_id is null then invited_by = (select auth.uid()) else private.is_owner(group_id) end);

-- Joining a group now needs the person's consent, so owners can no longer write memberships directly.
-- (The group-creator trigger and respond_to_invite are security definer.)
drop policy members_insert on public.group_members;
drop policy members_update on public.group_members;

-- Group invites waiting for the signed-in person.
create function public.my_invites()
returns table (id uuid, group_name text, inviter_name text)
language sql stable security definer set search_path = '' as $$
  select i.id, g.name, p.display_name
  from public.invites i
  join auth.users u on u.id = (select auth.uid()) and lower(u.email) = i.email and u.email_confirmed_at is not null
  join public.groups g on g.id = i.group_id
  left join public.profiles p on p.id = i.invited_by
  where i.status = 'pending' and i.expires_at > now()
    and not exists (select 1 from public.group_members m where m.group_id = i.group_id and m.user_id = u.id)
  order by i.created_at;
$$;

create function public.respond_to_invite(invite_id uuid, accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  gid uuid;
begin
  update public.invites i
  set status = case when accept then 'accepted' else 'declined' end
  from auth.users u
  where i.id = invite_id and i.group_id is not null and i.status = 'pending' and i.expires_at > now()
    and u.id = (select auth.uid()) and lower(u.email) = i.email and u.email_confirmed_at is not null
  returning i.group_id into gid;
  if gid is null then raise exception 'invite_not_available'; end if;
  if accept then
    insert into public.group_members (group_id, user_id, role) values (gid, (select auth.uid()), 'member')
    on conflict do nothing;
  end if;
end;
$$;

create function public.revoke_invite(invite_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.invites i set status = 'revoked'
  where i.id = invite_id and i.status = 'pending'
    and case when i.group_id is null then i.invited_by = (select auth.uid()) else private.is_owner(i.group_id) end;
  if not found then raise exception 'invite_not_available'; end if;
end;
$$;

revoke all on function public.my_invites(), public.respond_to_invite(uuid, boolean), public.revoke_invite(uuid) from public, anon;
grant execute on function public.my_invites(), public.respond_to_invite(uuid, boolean), public.revoke_invite(uuid) to authenticated;
