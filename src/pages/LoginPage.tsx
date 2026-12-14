import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate } from 'react-router-dom'
import { AuthCard } from '../components/AuthCard'
import { useAuth } from '../lib/auth'
import { supabase, supabaseConfigured } from '../lib/supabase'

export function LoginPage() {
  const { t } = useTranslation()
  const { session } = useAuth()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  if (session) return <Navigate to="/" replace />

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    setBusy(false)
    if (error) setError(error.code === 'invalid_credentials' ? t('auth.invalidCredentials') : error.message)
  }

  return (
    <AuthCard>
      <form onSubmit={onSubmit} className="space-y-4">
        {!supabaseConfigured && <p className="rounded bg-amber-50 p-3 text-sm text-amber-800">{t('auth.notConfigured')}</p>}
        <label className="block text-sm">
          {t('auth.email')}
          <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm">
          {t('auth.password')}
          <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button disabled={busy || !supabaseConfigured} className="w-full rounded bg-sky-700 py-2 font-medium text-white disabled:opacity-50">
          {t('auth.submit')}
        </button>
        <Link to="/forgot-password" className="block text-center text-sm text-sky-700 hover:underline">{t('auth.forgot')}</Link>
        <p className="text-center text-xs text-slate-500">{t('auth.inviteOnly')}</p>
      </form>
    </AuthCard>
  )
}
