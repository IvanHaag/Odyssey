import { useTranslation } from 'react-i18next'
import { AppHeader } from '../components/AppHeader'
import {
  REPLAY_DEFAULTS,
  REPLAY_LIMITS,
  resetReplaySettings,
  setReplaySettings,
  useReplaySettings,
  type ReplaySettings,
} from '../lib/replaySettings'

export function SettingsPage() {
  const { t } = useTranslation()
  const s = useReplaySettings()
  const changed = (Object.keys(REPLAY_DEFAULTS) as (keyof ReplaySettings)[]).some((k) => s[k] !== REPLAY_DEFAULTS[k])

  return (
    <div className="flex h-full flex-col">
      <AppHeader />
      <main className="mx-auto w-full max-w-2xl flex-1 space-y-6 overflow-y-auto p-4">
        <h1 className="text-lg font-semibold">{t('settings.title')}</h1>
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
          <Slider field="kmPerSecond" value={s.kmPerSecond} show={(v) => t('replay.kmPerSecond', { n: v })} />
          <Slider field="dayTripKmPerSecond" value={s.dayTripKmPerSecond} show={(v) => t('replay.kmPerSecond', { n: v })} />
          <Slider field="startKmPerSecond" value={s.startKmPerSecond} show={(v) => t('replay.kmPerSecond', { n: v })} />
          <Slider field="rampSeconds" value={s.rampSeconds} show={(v) => t('settings.seconds', { n: v })} />
          <Slider field="planePeak" value={s.planePeak} show={(v) => `×${v}`} />
          <Slider field="closeZoom" value={s.closeZoom} show={(v) => v.toFixed(1)} />
          <Slider field="zoomOut" value={s.zoomOut} show={(v) => `${Math.round(v * 100)}%`} />
          <Slider field="minZoom" value={s.minZoom} show={(v) => (v === 0 ? t('settings.replay.noLimit') : v.toFixed(1))} />
        </section>
      </main>
    </div>
  )
}

function Slider({ field, value, show }: { field: keyof ReplaySettings; value: number; show: (v: number) => string }) {
  const { t } = useTranslation()
  const { min, max, step } = REPLAY_LIMITS[field]
  const id = `replay-${field}`
  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between gap-4">
        <label htmlFor={id} className="text-sm font-medium">
          {t(`settings.replay.${field}`)}
        </label>
        <span className="text-sm tabular-nums text-slate-700">
          {show(value)}
          {value !== REPLAY_DEFAULTS[field] && (
            <span className="ml-2 text-xs text-slate-400">{t('settings.default', { value: show(REPLAY_DEFAULTS[field]) })}</span>
          )}
        </span>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => setReplaySettings({ [field]: Number(e.target.value) })}
        className="w-full accent-sky-700"
      />
      <p className="text-xs text-slate-500">{t(`settings.replay.${field}Help`)}</p>
    </div>
  )
}
