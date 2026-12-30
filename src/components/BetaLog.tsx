import { useTranslation } from 'react-i18next'
import { useBetaLog } from '../lib/invites'

/** For the beta admin: how many people are in, and the invites everyone else has sent. */
export function BetaLog() {
  const { t, i18n } = useTranslation()
  const log = useBetaLog()
  const fmt = (d: string) => new Date(d).toLocaleDateString(i18n.resolvedLanguage, { dateStyle: 'medium' })
  // The admin's own invites are listed where they were sent from.
  const rows = log.data?.invites.filter((i) => !i.mine) ?? []

  return (
    <section className="space-y-2">
      <h2 className="font-medium">{t('betaLog.title')}</h2>
      {log.isLoading && <p className="text-sm text-slate-500">{t('common.loading')}</p>}
      {log.error && <p className="text-sm text-red-600">{log.error.message}</p>}
      {log.data && (
        <>
          <p className="text-sm text-slate-600">
            {t('betaLog.accounts', { count: log.data.accounts })} · {t('betaLog.waiting', { count: log.data.waiting })}
          </p>
          <h3 className="pt-1 text-sm font-medium">{t('betaLog.others')}</h3>
          {rows.length === 0 && <p className="text-sm text-slate-500">{t('betaLog.none')}</p>}
          {rows.length > 0 && (
            <ul className="max-h-96 divide-y overflow-y-auto rounded-lg border bg-surface">
              {rows.map((i) => (
                <li key={i.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate">{i.email}</p>
                    <p className="text-xs break-words text-slate-500">
                      {t(i.to_group ? 'betaLog.toGroup' : 'betaLog.toBeta', { inviter: i.inviter_name ?? t('invite.someone') })} · {fmt(i.sent_at)}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center">
                    {/* "Joined" says it already. */}
                    {i.has_account && i.status !== 'accepted' && (
                      <span className="rounded bg-sky-100 px-2 py-0.5 text-xs text-sky-800">{t('betaLog.hasAccount')}</span>
                    )}
                    <span className="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{t(`invite.status.${i.status}`)}</span>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
