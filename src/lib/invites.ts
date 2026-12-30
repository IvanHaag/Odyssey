import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import i18n from '../i18n'
import { keys } from './api'
import { useAuth } from './auth'
import { MembersApiError } from './members'
import { supabase } from './supabase'

/** What an invite link says about itself, before signing in. */
export type InviteInfo = { email: string; inviter: string; group: string | null; has_account: boolean }
/** A group invite waiting for the signed-in person's answer. */
export type MyInvite = { id: string; group_name: string; inviter_name: string | null }
export type SentInvite = {
  id: string
  email: string
  status: 'pending' | 'accepted' | 'declined' | 'expired'
}

async function api<T>(query: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api/invites${query}`, init)
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
  if (!res.ok) throw new MembersApiError(body.error ?? `http_${res.status}`, body.message)
  return body as T
}

const post = (body: unknown, token?: string): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
})

export function useInviteInfo(code: string) {
  return useQuery({
    queryKey: ['inviteInfo', code],
    enabled: Boolean(code),
    retry: (n, err) => n < 2 && !(err instanceof MembersApiError && err.code === 'invite_not_available'),
    refetchOnWindowFocus: false,
    queryFn: () => api<InviteInfo>(`?code=${encodeURIComponent(code)}`),
  })
}

export const signUpWithInvite = (input: { code: string; name: string; password: string }) =>
  api<{ ok: true }>('', post({ action: 'signup', ...input }))

const betaLogKey = ['betaLog'] as const
const sentKey = (groupId: string | null) => ['sentInvites', groupId] as const

/** Invites sent for a group, or to the beta when groupId is null. */
export function useSentInvites(groupId: string | null) {
  return useQuery({
    queryKey: sentKey(groupId),
    queryFn: async () => {
      const query = supabase.from('invites').select('id, email, status, expires_at').neq('status', 'revoked')
      const { data, error } = await (groupId ? query.eq('group_id', groupId) : query.is('group_id', null)).order('created_at')
      if (error) throw new Error(error.message)
      return data.map(({ expires_at, ...i }) => ({
        ...i,
        status: i.status === 'pending' && Date.parse(expires_at) < Date.now() ? 'expired' : i.status,
      })) as SentInvite[]
    },
  })
}

export function useSendInvite(groupId: string | null) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (email: string) => {
      const { data } = await supabase.auth.getSession()
      return api<{ ok: true }>('', post({ action: 'send', group_id: groupId, email, lang: i18n.resolvedLanguage }, data.session?.access_token))
    },
    onSuccess: () =>
      Promise.all([qc.invalidateQueries({ queryKey: sentKey(groupId) }), qc.invalidateQueries({ queryKey: betaLogKey })]),
  })
}

export function useRevokeInvite(groupId: string | null) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc('revoke_invite', { invite_id: id })
      if (error) throw new Error(error.message)
    },
    onSettled: () =>
      Promise.all([qc.invalidateQueries({ queryKey: sentKey(groupId) }), qc.invalidateQueries({ queryKey: betaLogKey })]),
  })
}

export function useMyInvites() {
  const { session } = useAuth()
  return useQuery({
    queryKey: ['myInvites', session?.user.id],
    enabled: Boolean(session),
    queryFn: async () => {
      const { data, error } = await supabase.rpc('my_invites')
      if (error) throw new Error(error.message)
      return data as MyInvite[]
    },
  })
}

export function useRespondToInvite() {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async ({ id, accept }: { id: string; accept: boolean }) => {
      const { error } = await supabase.rpc('respond_to_invite', { invite_id: id, accept })
      if (error) throw new Error(error.message)
    },
    onSuccess: () =>
      Promise.all([
        qc.invalidateQueries({ queryKey: ['myInvites'] }),
        qc.invalidateQueries({ queryKey: keys.groups }),
        qc.invalidateQueries({ queryKey: keys.trips }),
        qc.invalidateQueries({ queryKey: ['members'] }),
      ]),
  })
}

export type LoggedInvite = {
  id: string
  email: string
  inviter_name: string | null
  to_group: boolean
  mine: boolean
  status: SentInvite['status'] | 'revoked'
  sent_at: string
  has_account: boolean
}

/** Everyone's invites and the number of accounts. Empty for anyone but the beta admins. */
export function useBetaLog() {
  return useQuery({
    queryKey: betaLogKey,
    queryFn: async () => {
      const [counts, invites] = await Promise.all([supabase.rpc('beta_counts'), supabase.rpc('beta_log')])
      const error = counts.error ?? invites.error
      if (error) throw new Error(error.message)
      const { accounts, waiting } = (counts.data as { accounts: number; waiting: number }[])[0] ?? { accounts: 0, waiting: 0 }
      return { accounts, waiting, invites: invites.data as LoggedInvite[] }
    },
  })
}

/** Only the people running the beta can invite someone without a group. */
export function useIsBetaAdmin() {
  const { session } = useAuth()
  return useQuery({
    queryKey: ['betaAdmin', session?.user.id],
    enabled: Boolean(session),
    queryFn: async () => {
      const { data, error } = await supabase.from('app_admins').select('user_id').maybeSingle()
      if (error) throw new Error(error.message)
      return Boolean(data)
    },
  })
}
