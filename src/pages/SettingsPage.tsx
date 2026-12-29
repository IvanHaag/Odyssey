import { useTranslation } from 'react-i18next'
import { AppHeader } from '../components/AppHeader'
import { ReplaySlider } from '../components/ReplaySlider'
import { REPLAY_DEFAULTS, REPLAY_FIELDS, resetReplaySettings, setReplaySettings, useReplaySettings, type ReplaySettings } from '../lib/replaySettings'
import { useGoBack } from '../lib/goBack'

const ORDER: (keyof ReplaySettings)[] = [
  'kmPerSecond', 'dayTripKmPerSecond', 'startKmPerSecond', 'rampSeconds', 'planePeak', 'closeZoom', 'zoomOut', 'minZoom',
]

export function SettingsPage() {
  const { t } = useTranslation()
  const s = useReplaySettings()
  const close = useGoBack()
  const changed = REPLAY_FIELDS.some((k) => s[k] !== REPLAY_DEFAULTS[k])

  return (
    <div className="flex h-full flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-6 overflow-y-auto p-4">
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-lg font-semibold">{t('settings.title')}</h1>
          <button type="button" onClick={close} className="shrink-0 rounded border border-slate-300 bg-surface px-3 py-1 text-sm hover:bg-slate-100">
            ✕ {t('common.close')}
          </button>
        </div>
        <section className="space-y-4 rounded-lg border bg-surface p-4">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-medium">{t('settings.replay.title')}</h2>
              <p className="text-sm text-slate-500">{t('settings.replay.about')}</p>
            </div>
            <button
              type="button"
              onClick={resetReplaySettings}
              disabled={!changed}
              className="shrink-0 rounded border border-slate-300 px-2 py-1 text-sm hover:bg-slate-100 disabled:opacity-40"
            >
              {t('settings.reset')}
            </button>
          </div>
          {ORDER.map((f) => <ReplaySlider key={f} field={f} value={s[f]} defaultValue={REPLAY_DEFAULTS[f]} onChange={setReplaySettings} />)}
        </section>
      </main>
    </div>
  )
}
