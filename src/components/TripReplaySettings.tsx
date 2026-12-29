import { useTranslation } from 'react-i18next'
import { REPLAY_FIELDS, type ReplaySettings } from '../lib/replaySettings'
import { ReplaySlider } from './ReplaySlider'

const MAIN: (keyof ReplaySettings)[] = ['kmPerSecond', 'dayTripKmPerSecond', 'closeZoom', 'zoomOut']
const MORE = REPLAY_FIELDS.filter((f) => !MAIN.includes(f))

type Props = {
  settings: ReplaySettings
  general: ReplaySettings
  error: Error | null
  onChange: (patch: Partial<ReplaySettings>) => void
  onClose: () => void
}

/** The small panel under the Replay button: this trip's replay only. */
export function TripReplaySettings({ settings, general, error, onChange, onClose }: Props) {
  const { t } = useTranslation()
  const changed = REPLAY_FIELDS.some((f) => settings[f] !== general[f])
  const slider = (f: keyof ReplaySettings) => (
    <ReplaySlider key={f} compact field={f} value={settings[f]} defaultValue={general[f]} onChange={onChange} />
  )

  return (
    <section id="trip-replay-settings" aria-label={t('replay.tripSettings')} className="space-y-2.5 border-b border-slate-200 bg-surface px-[18px] py-3 md:px-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-[13px] font-semibold">{t('replay.tripSettings')}</h2>
          <p className="text-[11px] text-slate-500">{t('replay.tripSettingsAbout')}</p>
        </div>
        <button type="button" onClick={onClose} aria-label={t('common.close')} title={t('common.close')}
          className="-mr-2 shrink-0 rounded px-2 py-0.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800">
          ✕
        </button>
      </div>
      {MAIN.map(slider)}
      <details>
        <summary className="cursor-pointer text-xs text-sky-700">{t('replay.moreSettings')}</summary>
        <div className="mt-2 space-y-2.5">{MORE.map(slider)}</div>
      </details>
      {error && <p className="text-xs text-red-600">{error.message}</p>}
      <button type="button" disabled={!changed} onClick={() => onChange(general)} className="text-xs text-sky-700 hover:underline disabled:text-slate-400 disabled:no-underline">
        {t('replay.useGeneral')}
      </button>
    </section>
  )
}
