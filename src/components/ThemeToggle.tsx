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
      className="icon-button flex h-[34px] w-[34px] items-center justify-center rounded-lg text-base leading-none text-slate-600 hover:bg-slate-100"
    >
      {ICON[choice]}
    </button>
  )
}
