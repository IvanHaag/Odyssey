import { useTranslation } from 'react-i18next'
import { setTheme, useTheme, type ThemeChoice } from '../lib/theme'

const NEXT: Record<ThemeChoice, ThemeChoice> = { system: 'light', light: 'dark', dark: 'system' }
const ICON: Record<ThemeChoice, string> = { system: '◐', light: '☀', dark: '☾' }

/** One button that cycles device setting → light → dark. */
export function ThemeToggle() {
  const { t } = useTranslation()
  const { choice } = useTheme()
  const label = `${t('theme.label')}: ${t(`theme.${choice}`)}`
  return (
    <button
      type="button"
      onClick={() => setTheme(NEXT[choice])}
      aria-label={label}
      title={label}
      className="flex h-8 w-8 items-center justify-center rounded border border-slate-300 bg-surface text-base leading-none text-slate-700 hover:bg-slate-100"
    >
      {ICON[choice]}
    </button>
  )
}
