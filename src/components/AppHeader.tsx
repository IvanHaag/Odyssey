import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import { useGoBack } from '../lib/goBack'
import { supabase } from '../lib/supabase'
import { LanguageToggle } from './LanguageToggle'
import { ThemeToggle } from './ThemeToggle'

/** The app's logo on its own white disc, so it reads on the navy bar and in dark mode. Decorative: the name is always next to it. */
export function BrandMark({ className }: { className: string }) {
  return <img src="/logo.png" alt="" width={256} height={256} className={`shrink-0 ${className}`} />
}

/** Top bar: brand, breadcrumbs (children), and the groups, settings, theme, language and sign-out links. */
export function AppHeader({ children }: { children?: ReactNode }) {
  const { t } = useTranslation()
  const inSettings = useLocation().pathname === '/settings'
  const goBack = useGoBack()
  return (
    <header className="topbar relative z-50 flex h-[54px] shrink-0 items-center gap-3 px-3 md:gap-[22px] md:px-[18px]">
      <div className="flex min-w-0 items-center gap-3 md:gap-[22px]">
        <Link to="/" className="brand inline-flex shrink-0 items-center gap-[9px]">
          <BrandMark className="h-10 w-10" />
          {/* Phones have no room for the name beside the links; signing out shrinks to an icon there too. */}
          <span className="max-sm:sr-only">{t('app.name')}</span>
        </Link>
        {children && <nav className="hidden min-w-0 items-center gap-2.5 text-[13px] sm:flex">{children}</nav>}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-1 md:gap-[7px]">
        <Link to="/group" className="top-link">{t('nav.group')}</Link>
        {/* On the settings page the same button closes it. */}
        {inSettings ? (
          <button type="button" aria-pressed onClick={goBack} className="top-link">{t('nav.settings')}</button>
        ) : (
          <Link to="/settings" className="top-link">{t('nav.settings')}</Link>
        )}
        <span className="top-divider mx-[3px] hidden md:block" />
        <ThemeToggle />
        <LanguageToggle />
        <button className="top-link" title={t('nav.signOut')} onClick={() => void supabase.auth.signOut()}>
          <span className="max-sm:sr-only">{t('nav.signOut')}</span>
          <svg aria-hidden viewBox="0 0 24 24" className="h-[18px] w-[18px] sm:hidden" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9" />
          </svg>
        </button>
      </div>
    </header>
  )
}
