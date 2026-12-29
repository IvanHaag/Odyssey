import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BrandMark } from './AppHeader'
import { LanguageToggle } from './LanguageToggle'
import { ThemeToggle } from './ThemeToggle'

/** The centered card shared by sign-in, password reset and set-password. */
export function AuthCard({ children }: { children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <main className="flex min-h-full items-center justify-center bg-slate-100 p-4">
      <div className="w-full max-w-sm space-y-4 rounded-xl bg-surface p-6 shadow">
        <div className="flex items-start justify-between">
          <BrandMark className="h-20 w-20" />
          <div className="flex items-center gap-2">
            <ThemeToggle />
            <LanguageToggle />
          </div>
        </div>
        <div>
          <h1 className="text-2xl font-semibold">{t('app.name')}</h1>
          <p className="text-sm text-slate-500">{t('app.tagline')}</p>
        </div>
        {children}
      </div>
    </main>
  )
}
