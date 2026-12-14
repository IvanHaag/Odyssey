import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { AuthCard } from '../components/AuthCard'
import { supabase } from '../lib/supabase'

export function ForgotPasswordPage() {
  const { t } = useTranslation()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: `${window.location.origin}/set-password`,
    })
    setBusy(false)
    // Same answer whether or not the address has an account, so the form can't be used to probe for members.
    if (error && error.status !== 400) setError(error.message)
    else setSent(true)
  }

  return (
    <AuthCard>
      <h2 className="font-medium">{t('auth.resetTitle')}</h2>
      {sent ? (
        <p className="rounded bg-emerald-50 p-3 text-sm text-emerald-800">{t('auth.resetSent')}</p>
      ) : (
        <form onSubmit={onSubmit} className="space-y-4">
          <p className="text-sm text-slate-600">{t('auth.resetIntro')}</p>
          <label className="block text-sm">
            {t('auth.email')}
            <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
          </label>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <button disabled={busy} className="w-full rounded bg-sky-700 py-2 font-medium text-white disabled:opacity-50">
            {t('auth.resetSend')}
          </button>
        </form>
      )}
      <Link to="/login" className="block text-center text-sm text-sky-700 hover:underline">{t('auth.backToSignIn')}</Link>
    </AuthCard>
  )
}
