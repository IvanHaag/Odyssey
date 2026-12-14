import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { AuthCard } from '../components/AuthCard'
import { useAuth } from '../lib/auth'
import { useMyProfile, useUpdateDisplayName } from '../lib/members'
import { authLink, supabase } from '../lib/supabase'

const MIN_LENGTH = 8

/** Reached from an invite mail (first password + name) or a reset mail (new password). Signed-in users can use it too. */
export function SetPasswordPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const { session, loading } = useAuth()
  const isInvite = authLink.needsPassword && authLink.kind === 'invite'
  const profile = useMyProfile(session?.user.id)
  const updateName = useUpdateDisplayName(session?.user.id)
  const [typedName, setName] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const name = typedName ?? profile.data?.display_name ?? ''

  if (loading) return null

  if (!session) {
    return (
      <AuthCard>
        <p className="rounded bg-amber-50 p-3 text-sm text-amber-800">
          {authLink.error === 'otp_expired' ? t('auth.linkExpired') : t('auth.linkInvalid')}
        </p>
        <Link to="/forgot-password" className="block text-center text-sm text-sky-700 hover:underline">{t('auth.resetSend')}</Link>
        <Link to="/login" className="block text-center text-sm text-sky-700 hover:underline">{t('auth.backToSignIn')}</Link>
      </AuthCard>
    )
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (password.length < MIN_LENGTH) return setError(t('auth.passwordTooShort', { count: MIN_LENGTH }))
    if (password !== confirm) return setError(t('auth.passwordMismatch'))
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password })
    if (!error && isInvite && name.trim() && name.trim() !== profile.data?.display_name) {
      await updateName.mutateAsync(name.trim()).catch(() => undefined)
    }
    setBusy(false)
    if (error) {
      setError(error.code === 'same_password' ? t('auth.samePassword') : error.code === 'weak_password' ? t('auth.weakPassword') : error.message)
      return
    }
    authLink.needsPassword = false
    navigate('/', { replace: true })
  }

  return (
    <AuthCard>
      <form onSubmit={onSubmit} className="space-y-4">
        <div>
          <h2 className="font-medium">{isInvite ? t('auth.welcomeTitle') : t('auth.newPasswordTitle')}</h2>
          <p className="text-sm text-slate-600">
            {isInvite ? t('auth.welcomeIntro', { email: session.user.email }) : session.user.email}
          </p>
        </div>
        {isInvite && (
          <label className="block text-sm">
            {t('group.yourName')}
            <input required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)}
              className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
          </label>
        )}
        <label className="block text-sm">
          {t('auth.newPassword')}
          <input type="password" required minLength={MIN_LENGTH} autoComplete="new-password" value={password}
            onChange={(e) => setPassword(e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
        </label>
        <label className="block text-sm">
          {t('auth.confirmPassword')}
          <input type="password" required autoComplete="new-password" value={confirm}
            onChange={(e) => setConfirm(e.target.value)} className="mt-1 w-full rounded border border-slate-300 px-3 py-2" />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button disabled={busy} className="w-full rounded bg-sky-700 py-2 font-medium text-white disabled:opacity-50">
          {t('auth.savePassword')}
        </button>
      </form>
    </AuthCard>
  )
}
