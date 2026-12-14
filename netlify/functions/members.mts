// Family group members and invites. Needs SUPABASE_SERVICE_ROLE_KEY (server-side only).
//   GET  /api/members?group=<id>  -> { members: [{ user_id, role, display_name, email, status }] }   (any member)
//   POST /api/members  { group_id, email, display_name?, redirect_to }                                  (owner only)
//        Invites the email (Supabase sends the invite mail) and adds them to the group.
//        Someone who already has an account is just added. An invited person who never accepted gets a new mail.
//   Removing a member needs no function: the group_members RLS lets the owner delete rows.
import { adminClient, currentUser, json } from '../lib/http.mts'

type Admin = NonNullable<ReturnType<typeof adminClient>>
type Status = 'active' | 'invited'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

async function roleIn(admin: Admin, groupId: string, userId: string) {
  const { data } = await admin
    .from('group_members')
    .select('role')
    .eq('group_id', groupId)
    .eq('user_id', userId)
    .maybeSingle()
  return (data?.role as 'owner' | 'member' | undefined) ?? null
}

/** A family has a handful of accounts, so a scan of the user list is fine. */
async function findUserByEmail(admin: Admin, email: string) {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw error
    const hit = data.users.find((u) => u.email?.toLowerCase() === email)
    if (hit) return hit
    if (data.users.length < 200) return null
  }
  return null
}

export default async (req: Request) => {
  const user = await currentUser(req)
  if (!user) return json({ error: 'unauthorized' }, 401)
  const admin = adminClient()
  if (!admin) return json({ error: 'invites_not_configured' }, 503)

  if (req.method === 'GET') {
    const groupId = new URL(req.url).searchParams.get('group') ?? ''
    if (!(await roleIn(admin, groupId, user.id))) return json({ error: 'forbidden' }, 403)

    const { data: rows, error } = await admin
      .from('group_members')
      .select('user_id, role, created_at')
      .eq('group_id', groupId)
      .order('created_at')
    if (error) return json({ error: error.message }, 500)
    const { data: profiles } = await admin
      .from('profiles')
      .select('id, display_name')
      .in('id', rows.map((r) => r.user_id))
    const names = new Map((profiles ?? []).map((p) => [p.id as string, p.display_name as string | null]))

    const members = await Promise.all(
      rows.map(async (r) => {
        const { data } = await admin.auth.admin.getUserById(r.user_id)
        const u = data.user
        // An invited user has no confirmed email and has never signed in until they open the invite.
        const status: Status = u?.email_confirmed_at || u?.last_sign_in_at ? 'active' : 'invited'
        return { user_id: r.user_id, role: r.role, display_name: names.get(r.user_id) ?? null, email: u?.email ?? null, status }
      }),
    )
    return json({ members })
  }

  if (req.method === 'POST') {
    const body = (await req.json().catch(() => null)) as
      | { group_id?: string; email?: string; display_name?: string; redirect_to?: string }
      | null
    const groupId = body?.group_id ?? ''
    const email = body?.email?.trim().toLowerCase() ?? ''
    const displayName = body?.display_name?.trim().slice(0, 80) || undefined
    if (!EMAIL.test(email) || email.length > 254) return json({ error: 'bad_email' }, 400)
    if ((await roleIn(admin, groupId, user.id)) !== 'owner') return json({ error: 'forbidden' }, 403)

    // Supabase only follows redirect URLs on its allow list, so a bad value can't send the mail elsewhere.
    let redirectTo: string | undefined
    try {
      redirectTo = new URL('/set-password', body?.redirect_to).toString()
    } catch {
      redirectTo = undefined
    }

    let target = await findUserByEmail(admin, email)
    let invited = false
    if (!target || (!target.email_confirmed_at && !target.last_sign_in_at)) {
      // New person, or one whose invite was never opened: (re)send the invite mail.
      const { data, error } = await admin.auth.admin.inviteUserByEmail(email, {
        redirectTo,
        data: displayName ? { display_name: displayName } : undefined,
      })
      if (error) return json({ error: 'invite_failed', message: error.message }, 502)
      target = data.user
      invited = true
    }

    const existing = await roleIn(admin, groupId, target.id)
    if (existing && !invited) return json({ error: 'already_member' }, 409)
    if (!existing) {
      const { error } = await admin.from('group_members').insert({ group_id: groupId, user_id: target.id, role: 'member' })
      if (error) return json({ error: error.message }, 500)
    }
    if (displayName) await admin.from('profiles').update({ display_name: displayName }).eq('id', target.id)
    return json({ ok: true, invited })
  }

  return json({ error: 'method_not_allowed' }, 405)
}

export const config = { path: '/api/members' }
