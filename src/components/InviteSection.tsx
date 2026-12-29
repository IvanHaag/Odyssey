import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useRevokeInvite, useSendInvite, useSentInvites, type SentInvite } from '../lib/invites'
import { MembersApiError } from '../lib/members'

const KNOWN_ERRORS = [
  'invites_not_configured', 'mail_not_configured', 'mail_failed', 'already_member', 'has_account', 'bad_email',
  'too_many_invites', 'sent_just_now', 'forbidden',
]

/** Invite by email and follow up on what was sent: to a group, or to the beta when groupId is null. */
export function InviteSection({ groupId }: { groupId: string | null }) {
  const { t } = useTranslation()
  const send = useSendInvite(groupId)
  const sent = useSentInvites(groupId)
  const [email, setEmail] = useState('')

  function onSubmit(e: FormEvent) {
    e.preventDefault()
    send.mutate(email.trim(), { onSuccess: () => setEmail('') })
  }

  const error = send.error
  const errorText = error && (error instanceof MembersApiError && KNOWN_ERRORS.includes(error.code) ? t(`invite.errors.${error.code}`) : error.message)
  // Someone who joined a group is in its member list already.
  const rows = (sent.data ?? []).filter((i) => !groupId || i.status !== 'accepted')

  return (
    <section className="space-y-2">
      <h2 className="font-medium">{t(groupId ? 'invite.groupTitle' : 'invite.betaTitle')}</h2>
      <p className="text-sm text-slate-600">{t(groupId ? 'invite.groupIntro' : 'invite.betaIntro')}</p>
      <form onSubmit={onSubmit} className="flex gap-2">
        <input type="email" required aria-label={t('auth.email')} placeholder={t('auth.email')} value={email} onChange={(e) => setEmail(e.target.value)}
          className="min-w-0 flex-1 rounded border border-slate-300 bg-surface px-3 py-2 text-sm" />
        <button disabled={!email.trim() || send.isPending}
          className="shrink-0 rounded bg-sky-700 px-3 py-2 text-sm font-medium text-white disabled:opacity-50">
          {t(send.isPending ? 'invite.sending' : 'invite.send')}
        </button>
      </form>
      {errorText && <p className="text-sm text-red-600">{errorText}</p>}
      {send.isSuccess && <p className="text-sm text-emerald-700">{t('invite.sent', { email: send.variables })}</p>}
      {sent.error && <p className="text-sm text-red-600">{sent.error.message}</p>}
      {rows.length > 0 && (
        <ul className="divide-y rounded-lg border bg-surface">
          {rows.map((i) => (
            <InviteRow key={i.id} invite={i} groupId={groupId} busy={send.isPending} onResend={() => send.mutate(i.email)} />
          ))}
        </ul>
      )}
    </section>
  )
}

function InviteRow({ invite, groupId, busy, onResend }: { invite: SentInvite; groupId: string | null; busy: boolean; onResend: () => void }) {
  const { t } = useTranslation()
  const revoke = useRevokeInvite(groupId)
  const { status } = invite

  return (
    <li className="flex items-center gap-3 px-3 py-2 text-sm">
      <span className="min-w-0 flex-1 truncate">{invite.email}</span>
      <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{t(`invite.status.${status}`)}</span>
      {status !== 'accepted' && (
        <button className="text-xs text-sky-700 hover:underline disabled:opacity-50" disabled={busy} onClick={onResend}>{t('invite.resend')}</button>
      )}
      {status === 'pending' && (
        <button className="text-xs text-slate-600 hover:underline disabled:opacity-50" disabled={revoke.isPending} onClick={() => revoke.mutate(invite.id)}>
          {t('invite.revoke')}
        </button>
      )}
    </li>
  )
}
