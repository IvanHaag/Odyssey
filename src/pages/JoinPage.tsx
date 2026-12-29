import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { AuthCard } from '../components/AuthCard'
import { useAuth } from '../lib/auth'
import { signUpWithInvite, useInviteInfo, type InviteInfo } from '../lib/invites'
import { MembersApiError } from '../lib/members'
import { supabase } from '../lib/supabase'

const MIN_LENGTH = 8

/** Where invite mails lead: create an account, or sign in to the one that exists. A group invite is then answered in the popup. */
export function JoinPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const code = params.get('code') ?? ''
  const { session, loading } = useAuth()
  const info = useInviteInfo(code)
  const gone = !code || (info.error instanceof MembersApiError && info.error.code === 'invite_not_available')

  if (loading || (code && info.isLoading)) return null

  if (!info.data) {
    // Someone who already used the link and is signed in just wants the app.
    if (gone && session) return <Navigate to="/" replace />
    return (
      <AuthCard>
        <p className="rounded bg-amber-50 p-3 text-sm text-amber-800">{t(gone ? 'invite.notAvailable' : 'invite.loadFailed')}</p>
        <Link to="/login" className="block text-center text-sm text-sky-700 hover:underline">{t('auth.backToSignIn')}</Link>
      </AuthCard>
    )
  }

  if (session?.user.email?.toLowerCase() === info.data.email) return <Navigate to="/" replace />
  if (session) {
    return (
      <AuthCard>
        <p className="text-sm">{t('invite.otherAccount', { current: session.user.email, email: info.data.email })}</p>
        <button onClick={() => void supabase.auth.signOut({ scope: 'local' })} className="w-full rounded bg-sky-700 py-2 font-medium text-white">
          {t('invite.switchAccount')}
        </button>
        <Link to="/" className="block text-center text-sm text-sky-700 hover:underline">{t('invite.stay')}</Link>
      </AuthCard>
    )
  }
  return <JoinForm code={code} info={info.data} onHasAccount={() => void info.refetch()} />
}

function JoinForm({ code, info, onHasAccount }: { code: string; info: InviteInfo; onHasAccount: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const isNew = !info.has_account

  async function join() {
    if (isNew) await signUpWithInvite({ code, name: name.trim(), password })
    const { error } = await supabase.auth.signInWithPassword({ email: info.email, password })
    if (error) throw error
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (isNew && password.length < MIN_LENGTH) return setError(t('auth.passwordTooShort', { count: MIN_LENGTH }))
    if (isNew && password !== confirm) return setError(t('auth.passwordMismatch'))
    setBusy(true)
    try {
      await join()
      navigate('/', { replace: true })
    } catch (err) {
      const errorCode = (err as { code?: string }).code
      if (errorCode === 'has_account') onHasAccount()
      setError(
        errorCode === 'invalid_credentials' ? t('auth.invalidCredentials')
        : errorCode === 'weak_password' ? t('auth.weakPassword')
        : errorCode === 'invite_not_available' ? t('invite.notAvailable')
        : errorCode === 'has_account' ? t('invite.hasAccount')
        : (err as Error).message,
      )
      setBusy(false)
    }
  }

  const input = 'mt-1 w-full rounded border border-slate-300 px-3 py-2'
  return (
    <AuthCard>
      <form onSubmit={onSubmit} className="space-y-4">
        <div className="space-y-1">
          <h2 className="font-medium">{t('auth.welcomeTitle')}</h2>
          <p className="text-sm break-words text-slate-600">
            {info.group ? t('invite.joinGroup', { inviter: info.inviter, group: info.group }) : t('invite.joinBeta', { inviter: info.inviter })}{' '}
            {t(isNew ? 'invite.createAccount' : 'invite.signIn')}
          </p>
        </div>
        <label className="block text-sm">
          {t('auth.email')}
          <input type="email" readOnly autoComplete="username" value={info.email} className={`${input} text-slate-500`} />
        </label>
        {isNew && (
          <label className="block text-sm">
            {t('group.yourName')}
            <input required maxLength={80} autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} className={input} />
          </label>
        )}
        <label className="block text-sm">
          {t('auth.password')}
          <input type="password" required minLength={isNew ? MIN_LENGTH : undefined} autoComplete={isNew ? 'new-password' : 'current-password'}
            value={password} onChange={(e) => setPassword(e.target.value)} className={input} />
        </label>
        {isNew && (
          <label className="block text-sm">
            {t('auth.confirmPassword')}
            <input type="password" required autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} className={input} />
          </label>
        )}
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button disabled={busy || (isNew && !name.trim())} className="w-full rounded bg-sky-700 py-2 font-medium text-white disabled:opacity-50">
          {t(isNew ? 'invite.createButton' : 'auth.submit')}
        </button>
        {!isNew && <Link to="/forgot-password" className="block text-center text-sm text-sky-700 hover:underline">{t('auth.forgot')}</Link>}
      </form>
    </AuthCard>
  )
}
