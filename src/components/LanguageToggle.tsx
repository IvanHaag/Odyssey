import { useTranslation } from 'react-i18next'
import { languages } from '../i18n'

export function LanguageToggle() {
  const { i18n, t } = useTranslation()
  return (
    <label className="flex items-center gap-2 text-sm">
      <span className="sr-only">{t('language')}</span>
      <select
        className="rounded border border-slate-300 bg-surface px-2 py-1"
        value={i18n.resolvedLanguage}
        onChange={(e) => void i18n.changeLanguage(e.target.value)}
      >
        {languages.map((l) => (
          <option key={l} value={l}>{l.toUpperCase()}</option>
        ))}
      </select>
    </label>
  )
}
