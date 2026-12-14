import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const supabaseConfigured = Boolean(url && anonKey)

// Invite and password-reset mails land with the session in the URL hash (#access_token…&type=invite|recovery),
// or with #error=…&error_code=otp_expired when the link is used up. supabase-js clears the hash once it has read
// it, so it is read first: the app then sends the person to /set-password whatever page the link opened.
const hash = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.hash.slice(1))
const linkType = hash.get('type')
export const authLink = {
  needsPassword: linkType === 'invite' || linkType === 'recovery',
  kind: linkType === 'invite' ? ('invite' as const) : ('recovery' as const),
  error: hash.get('error_code') ?? hash.get('error'),
}

export const supabase = createClient(
  url ?? 'http://localhost:54321',
  anonKey ?? 'missing-anon-key',
)
