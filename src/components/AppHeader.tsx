import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { LanguageToggle } from './LanguageToggle'
import { ThemeToggle } from './ThemeToggle'

export function AppHeader({ children }: { children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <header className="flex items-center justify-between gap-4 border-b bg-surface px-4 py-2">
      <div className="flex min-w-0 items-center gap-3">
        <Link to="/" className="text-lg font-semibold">{t('app.name')}</Link>
        {children}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        <Link to="/group" className="text-sm text-slate-600 hover:underline">{t('nav.group')}</Link>
        <Link to="/settings" className="text-sm text-slate-600 hover:underline">{t('nav.settings')}</Link>
        <ThemeToggle />
        <LanguageToggle />
        <button className="text-sm text-slate-600 hover:underline" onClick={() => void supabase.auth.signOut()}>
          {t('nav.signOut')}
        </button>
      </div>
    </header>
  )
}
