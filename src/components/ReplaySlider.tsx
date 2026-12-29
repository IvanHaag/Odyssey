import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { REPLAY_LIMITS, type ReplaySettings } from '../lib/replaySettings'

type Props = {
  field: keyof ReplaySettings
  value: number
  /** Shown next to the value when it differs. */
  defaultValue: number
  onChange: (patch: Partial<ReplaySettings>) => void
  /** Without the explanation (it becomes the tooltip). */
  compact?: boolean
}

export function ReplaySlider({ field, value, defaultValue, onChange, compact }: Props) {
  const { t } = useTranslation()
  const { min, max, step } = REPLAY_LIMITS[field]
  const id = useId()
  const help = t(`settings.replay.${field}Help`)

  function show(v: number) {
    switch (field) {
      case 'rampSeconds': return t('settings.seconds', { n: v })
      case 'planePeak': return `×${v}`
      case 'closeZoom': return v.toFixed(1)
      case 'zoomOut': return `${Math.round(v * 100)}%`
      case 'minZoom': return v === 0 ? t('settings.replay.noLimit') : v.toFixed(1)
      default: return t('replay.kmPerSecond', { n: v })
    }
  }

  return (
    <div className={compact ? '' : 'space-y-1'} title={compact ? help : undefined}>
      <div className="flex items-baseline justify-between gap-4">
        <label htmlFor={id} className={compact ? 'text-xs font-medium' : 'text-sm font-medium'}>{t(`settings.replay.${field}`)}</label>
        <span className={`${compact ? 'text-xs' : 'text-sm'} tabular-nums text-slate-700`}>
          {show(value)}
          {value !== defaultValue && <span className="ml-2 text-xs text-slate-400">{t('settings.default', { value: show(defaultValue) })}</span>}
        </span>
      </div>
      <input id={id} type="range" min={min} max={max} step={step} value={value}
        onChange={(e) => onChange({ [field]: Number(e.target.value) })} className="w-full accent-sky-700" />
      {!compact && <p className="text-xs text-slate-500">{help}</p>}
    </div>
  )
}
