import { useTranslation } from 'react-i18next'
import { languages } from '../i18n'

/** EN | ES switch: the current language is highlighted. */
export function LanguageToggle() {
  const { i18n, t } = useTranslation()
  return (
    <div role="group" aria-label={t('language')} className="lang-switch flex h-[30px] items-center gap-0.5 rounded-lg border p-[3px]">
      {languages.map((l) => {
        const active = i18n.resolvedLanguage === l
        return (
          <button
            key={l}
            type="button"
            aria-pressed={active}
            onClick={() => void i18n.changeLanguage(l)}
            className={`rounded-[5px] px-[5px] py-[3px] text-[10px] font-semibold ${active ? 'lang-active' : ''}`}
          >
            {l.toUpperCase()}
          </button>
        )
      })}
    </div>
  )
}
