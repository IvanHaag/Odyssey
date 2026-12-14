import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { supabase } from './supabase'

export type Member = {
  user_id: string
  role: 'owner' | 'member'
  display_name: string | null
  email: string | null
  status: 'active' | 'invited'
}

export class MembersApiError extends Error {
  code: string
  constructor(code: string, message?: string) {
    super(message ?? code)
    this.code = code
  }
}

async function call<T>(init: RequestInit & { query?: string } = {}): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const res = await fetch(`/api/members${init.query ?? ''}`, {
    ...init,
    headers: { authorization: `Bearer ${data.session?.access_token ?? ''}`, 'content-type': 'application/json' },
  })
  const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string }
  if (!res.ok) throw new MembersApiError(body.error ?? `http_${res.status}`, body.message)
  return body as T
}

const membersKey = (groupId: string) => ['members', groupId] as const

export function useMembers(groupId: string | undefined) {
  return useQuery({
    queryKey: membersKey(groupId ?? ''),
    enabled: Boolean(groupId),
    queryFn: async () => (await call<{ members: Member[] }>({ query: `?group=${groupId}` })).members,
  })
}

export function useInvite(groupId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (input: { email: string; display_name?: string }) =>
      call<{ ok: true; invited: boolean }>({
        method: 'POST',
        body: JSON.stringify({ group_id: groupId, ...input, redirect_to: window.location.origin }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: membersKey(groupId) }),
  })
}

/** Owners remove anyone; RLS also lets a member remove themselves. */
export function useRemoveMember(groupId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await supabase.from('group_members').delete().eq('group_id', groupId).eq('user_id', userId)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: membersKey(groupId) }),
  })
}

export function useRenameGroup(groupId: string) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (name: string) => {
      const { error } = await supabase.from('groups').update({ name }).eq('id', groupId)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['groups'] }),
  })
}

export function useMyProfile(userId: string | undefined) {
  return useQuery({
    queryKey: ['profile', userId],
    enabled: Boolean(userId),
    queryFn: async () => {
      const { data, error } = await supabase.from('profiles').select('id, display_name').eq('id', userId!).single()
      if (error) throw new Error(error.message)
      return data as { id: string; display_name: string | null }
    },
  })
}

export function useUpdateDisplayName(userId: string | undefined) {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (display_name: string) => {
      const { error } = await supabase.from('profiles').update({ display_name }).eq('id', userId!)
      if (error) throw new Error(error.message)
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['profile', userId] })
      void qc.invalidateQueries({ queryKey: ['members'] })
    },
  })
}
