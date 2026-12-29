import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useMyInvites, useRespondToInvite } from '../lib/invites'

/** Shown over any page while a group invite waits for an answer; several are asked one after another. */
export function InvitePopup() {
  const { t } = useTranslation()
  const invites = useMyInvites()
  const respond = useRespondToInvite()
  const dialog = useRef<HTMLDialogElement>(null)
  const invite = invites.data?.[0]
  const id = invite?.id

  useEffect(() => {
    if (id && !dialog.current?.open) dialog.current?.showModal()
  }, [id])

  if (!invite) return null
  const answer = (accept: boolean) => respond.mutate({ id: invite.id, accept })

  return (
    // Escape closes it without answering: it asks again on the next visit.
    <dialog
      ref={dialog}
      aria-labelledby="invite-title"
      className="m-auto w-[calc(100%-2rem)] max-w-sm space-y-4 rounded-xl bg-surface p-6 text-slate-800 shadow-xl backdrop:bg-black/50"
    >
      <h2 id="invite-title" className="trip-title !text-[24px]">{t('invite.popupTitle')}</h2>
      <p className="text-sm break-words">
        {t('invite.popupText', { inviter: invite.inviter_name ?? t('invite.someone'), group: invite.group_name })}
      </p>
      <p className="text-xs text-slate-500">{t('invite.popupNote')}</p>
      {respond.error && <p className="text-sm text-red-600">{t('invite.respondFailed')}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" disabled={respond.isPending} onClick={() => answer(false)}
          className="rounded border border-slate-300 px-4 py-2 text-sm disabled:opacity-50">
          {t('invite.decline')}
        </button>
        <button type="button" disabled={respond.isPending} onClick={() => answer(true)}
          className="rounded bg-sky-700 px-4 py-2 text-sm font-medium text-white disabled:opacity-50">
          {t('invite.accept')}
        </button>
      </div>
    </dialog>
  )
}
