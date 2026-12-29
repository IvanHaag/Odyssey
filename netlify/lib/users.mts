import type { adminClient } from './http.mts'

export type Admin = NonNullable<ReturnType<typeof adminClient>>

export async function roleIn(admin: Admin, groupId: string, userId: string) {
  const { data } = await admin
    .from('group_members')
    .select('role')
    .eq('group_id', groupId)
    .eq('user_id', userId)
    .maybeSingle()
  return (data?.role as 'owner' | 'member' | undefined) ?? null
}

/** The beta has a handful of accounts, so a scan of the user list is fine. */
export async function findUserByEmail(admin: Admin, email: string) {
  for (let page = 1; page <= 20; page++) {
    const { data, error } = await admin.auth.admin.listUsers({ page, perPage: 200 })
    if (error) throw error
    const hit = data.users.find((u) => u.email?.toLowerCase() === email)
    if (hit) return hit
    if (data.users.length < 200) return null
  }
  return null
}

/** False for accounts made by an old Supabase invite that was never opened. */
export const isActive = (u: { email_confirmed_at?: string; last_sign_in_at?: string } | null | undefined) =>
  Boolean(u?.email_confirmed_at || u?.last_sign_in_at)
