import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { LanguageToggle } from './LanguageToggle'
import { ThemeToggle } from './ThemeToggle'

/** The app's mark: a winding road in a tilted tile. */
export function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="6" cy="19" r="2.2" />
        <circle cx="18" cy="5" r="2.2" />
        <path d="M8.2 19H15a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h6.8" />
      </svg>
    </span>
  )
}

/** Top bar: brand, breadcrumbs (children), and the groups, settings, theme, language and sign-out links. */
export function AppHeader({ children }: { children?: ReactNode }) {
  const { t } = useTranslation()
  return (
    <header className="topbar relative z-50 flex h-[54px] shrink-0 items-center gap-3 px-3 md:gap-[22px] md:px-[18px]">
      <div className="flex min-w-0 items-center gap-3 md:gap-[22px]">
        <Link to="/" className="brand inline-flex shrink-0 items-center gap-[9px]">
          <BrandMark />
          {t('app.name')}
        </Link>
        {children && <nav className="hidden min-w-0 items-center gap-2.5 text-[13px] sm:flex">{children}</nav>}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1 md:gap-[7px]">
        <Link to="/group" className="top-link">{t('nav.group')}</Link>
        <Link to="/settings" className="top-link">{t('nav.settings')}</Link>
        <span className="top-divider mx-[3px] hidden md:block" />
        <ThemeToggle />
        <LanguageToggle />
        <button className="top-link" onClick={() => void supabase.auth.signOut()}>
          {t('nav.signOut')}
        </button>
      </div>
    </header>
  )
}
