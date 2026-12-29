// Invites by email, to a group or to the beta. Needs SUPABASE_SERVICE_ROLE_KEY and the SMTP_* variables.
//   GET  /api/invites?code=<code>  -> { email, inviter, group, has_account }          (public: the code is the key)
//   POST /api/invites { action: 'signup', code, name, password }                      (public)
//        Creates the account. Holding the mailed code proves the address, so no confirmation mail follows.
//        A group invite stays pending: the person accepts or declines it in the app (respond_to_invite).
//   POST /api/invites { action: 'send', group_id, email, lang }                       (owner of the group)
//        group_id null = invite to the beta (app_admins only). Sending again renews the invite and its link.
import { createHash, randomBytes } from 'node:crypto'
import { adminClient, currentUser, json } from '../lib/http.mts'
import { mailConfigured, sendInviteMail } from '../lib/mail.mts'
import { findUserByEmail, isActive, roleIn, type Admin } from '../lib/users.mts'

const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/
const DAYS = 14
const MAX_PER_DAY = 30
const RESEND_AFTER_MS = 2 * 60_000

const hashOf = (code: string) => createHash('sha256').update(code).digest('hex')
const oneLine = (s: string, max: number) => s.replace(/\s+/g, ' ').trim().slice(0, max)

type Invite = { id: string; group_id: string | null; email: string; invited_by: string }

async function pendingInvite(admin: Admin, code: string) {
  if (!code || code.length > 200) return null
  const { data, error } = await admin
    .from('invites')
    .select('id, group_id, email, invited_by')
    .eq('code_hash', hashOf(code))
    .eq('status', 'pending')
    .gt('expires_at', new Date().toISOString())
    .maybeSingle()
  if (error) throw error
  return data as Invite | null
}

async function displayName(admin: Admin, userId: string) {
  const { data } = await admin.from('profiles').select('display_name').eq('id', userId).maybeSingle()
  return oneLine((data?.display_name as string | null) ?? '', 80) || 'Odyssey'
}

async function groupName(admin: Admin, groupId: string | null) {
  if (!groupId) return null
  const { data } = await admin.from('groups').select('name').eq('id', groupId).maybeSingle()
  return oneLine((data?.name as string | undefined) ?? '', 80)
}

async function lookup(admin: Admin, code: string) {
  const invite = await pendingInvite(admin, code)
  if (!invite) return json({ error: 'invite_not_available' }, 404)
  const [account, inviter, group] = await Promise.all([
    findUserByEmail(admin, invite.email),
    displayName(admin, invite.invited_by),
    groupName(admin, invite.group_id),
  ])
  return json({ email: invite.email, inviter, group, has_account: isActive(account) })
}

async function signup(admin: Admin, body: Record<string, unknown>) {
  const invite = await pendingInvite(admin, String(body.code ?? ''))
  if (!invite) return json({ error: 'invite_not_available' }, 404)
  const name = oneLine(String(body.name ?? ''), 80)
  const password = String(body.password ?? '')
  if (!name || password.length < 8) return json({ error: 'bad_request' }, 400)

  const existing = await findUserByEmail(admin, invite.email)
  if (isActive(existing)) return json({ error: 'has_account' }, 409)
  const { data, error } = existing
    ? await admin.auth.admin.updateUserById(existing.id, { password, email_confirm: true })
    : await admin.auth.admin.createUser({
        email: invite.email,
        password,
        email_confirm: true,
        user_metadata: { display_name: name },
      })
  if (error || !data.user) {
    if (error?.code === 'weak_password') return json({ error: 'weak_password' }, 400)
    if (error?.code === 'email_exists') return json({ error: 'has_account' }, 409)
    return json({ error: 'signup_failed', message: error?.message }, 502)
  }
  if (existing) await admin.from('profiles').update({ display_name: name }).eq('id', existing.id)
  // Any beta invite for this address has done its job, whichever link was used.
  await admin.from('invites').update({ status: 'accepted' }).is('group_id', null).eq('email', invite.email).eq('status', 'pending')
  return json({ ok: true, email: invite.email })
}

async function send(admin: Admin, userId: string, origin: string, body: Record<string, unknown>) {
  const groupId = typeof body.group_id === 'string' ? body.group_id : null
  const email = String(body.email ?? '').trim().toLowerCase()
  if (!EMAIL.test(email) || email.length > 254) return json({ error: 'bad_email' }, 400)

  if (groupId) {
    if ((await roleIn(admin, groupId, userId)) !== 'owner') return json({ error: 'forbidden' }, 403)
  } else {
    const { data } = await admin.from('app_admins').select('user_id').eq('user_id', userId).maybeSingle()
    if (!data) return json({ error: 'forbidden' }, 403)
  }
  if (!mailConfigured()) return json({ error: 'mail_not_configured' }, 503)

  const account = await findUserByEmail(admin, email)
  if (groupId && account && isActive(account) && (await roleIn(admin, groupId, account.id))) return json({ error: 'already_member' }, 409)
  if (!groupId && isActive(account)) return json({ error: 'has_account' }, 409)

  const dayAgo = new Date(Date.now() - 86_400_000).toISOString()
  const recent = await admin
    .from('invites')
    .select('id', { count: 'exact', head: true })
    .eq('invited_by', userId)
    .gt('last_sent_at', dayAgo)
  if (recent.error) throw recent.error
  if ((recent.count ?? 0) >= MAX_PER_DAY) return json({ error: 'too_many_invites' }, 429)

  const same = admin.from('invites').select('*').eq('email', email)
  const { data: previous, error: previousError } = await (groupId ? same.eq('group_id', groupId) : same.is('group_id', null)).maybeSingle()
  if (previousError) throw previousError
  if (previous && Date.now() - Date.parse(previous.last_sent_at) < RESEND_AFTER_MS) return json({ error: 'sent_just_now' }, 429)

  const code = randomBytes(24).toString('base64url')
  const row = {
    group_id: groupId,
    email,
    invited_by: userId,
    code_hash: hashOf(code),
    status: 'pending',
    last_sent_at: new Date().toISOString(),
    expires_at: new Date(Date.now() + DAYS * 86_400_000).toISOString(),
  }
  const saved = previous
    ? await admin.from('invites').update(row).eq('id', previous.id).select('id').single()
    : await admin.from('invites').insert(row).select('id').single()
  if (saved.error) throw saved.error

  try {
    const [inviter, group] = await Promise.all([displayName(admin, userId), groupName(admin, groupId)])
    await sendInviteMail({ to: email, lang: body.lang === 'es' ? 'es' : 'en', link: `${origin}/join?code=${code}`, inviter, group, days: DAYS })
  } catch (err) {
    console.error('invite mail failed', err)
    // Nothing went out: put the earlier invite (and its working link) back, or drop the new one.
    if (previous) await admin.from('invites').update(previous).eq('id', previous.id)
    else await admin.from('invites').delete().eq('id', saved.data.id)
    return json({ error: 'mail_failed' }, 502)
  }
  return json({ ok: true })
}

export default async (req: Request) => {
  const admin = adminClient()
  if (!admin) return json({ error: 'invites_not_configured' }, 503)
  const url = new URL(req.url)
  try {
    if (req.method === 'GET') return await lookup(admin, url.searchParams.get('code') ?? '')
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405)

    const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
    if (body?.action === 'signup') return await signup(admin, body)
    if (body?.action === 'send') {
      const user = await currentUser(req)
      if (!user) return json({ error: 'unauthorized' }, 401)
      // The site's own address (set by Netlify), never one the caller chose: the link carries the code.
      return await send(admin, user.id, process.env.URL ?? url.origin, body)
    }
    return json({ error: 'bad_request' }, 400)
  } catch (err) {
    console.error('invites', err)
    return json({ error: 'server_error' }, 500)
  }
}

export const config = { path: '/api/invites' }
