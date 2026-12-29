// Group members. Needs SUPABASE_SERVICE_ROLE_KEY (server-side only), because emails live in auth.users.
//   GET  /api/members?group=<id>  -> { members: [{ user_id, role, display_name, email, status }] }   (any member)
//   Inviting is /api/invites. Removing a member needs no function: RLS lets the owner delete rows,
//   and members delete their own.
import { adminClient, currentUser, json } from '../lib/http.mts'
import { isActive, roleIn } from '../lib/users.mts'

type Status = 'active' | 'invited'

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
        // 'invited': added by the old invite flow and never opened the mail.
        const status: Status = isActive(u) ? 'active' : 'invited'
        return { user_id: r.user_id, role: r.role, display_name: names.get(r.user_id) ?? null, email: u?.email ?? null, status }
      }),
    )
    return json({ members })
  }

  return json({ error: 'method_not_allowed' }, 405)
}

export const config = { path: '/api/members' }
