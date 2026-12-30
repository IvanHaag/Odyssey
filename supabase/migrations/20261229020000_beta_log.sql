-- Lets the people running the beta follow it: how many accounts there are, and every invite sent, by anyone.
-- Both answer nothing to everybody else. Group names stay out: the log only says an invite was to a group.

create function public.beta_counts() returns table (accounts bigint, waiting bigint)
language sql stable security definer set search_path = '' as $$
  with active as (
    select lower(u.email) as email from auth.users u
    where u.email_confirmed_at is not null or u.last_sign_in_at is not null
  )
  select
    (select count(*) from active),
    -- People, not invites: someone may have several.
    (select count(distinct i.email) from public.invites i
     where i.status = 'pending' and i.expires_at > now() and i.email not in (select a.email from active a where a.email is not null))
  where exists (select 1 from public.app_admins a where a.user_id = (select auth.uid()));
$$;

create function public.beta_log()
returns table (id uuid, email text, inviter_name text, to_group boolean, mine boolean, status text, sent_at timestamptz, has_account boolean)
language sql stable security definer set search_path = '' as $$
  select i.id, i.email, p.display_name, i.group_id is not null, i.invited_by = (select auth.uid()),
    case when i.status = 'pending' and i.expires_at <= now() then 'expired' else i.status end,
    i.last_sent_at,
    exists (select 1 from auth.users u
            where lower(u.email) = i.email and (u.email_confirmed_at is not null or u.last_sign_in_at is not null))
  from public.invites i
  left join public.profiles p on p.id = i.invited_by
  where exists (select 1 from public.app_admins a where a.user_id = (select auth.uid()))
  order by i.last_sent_at desc;
$$;

revoke all on function public.beta_counts(), public.beta_log() from public, anon;
grant execute on function public.beta_counts(), public.beta_log() to authenticated;
