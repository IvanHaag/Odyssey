// Shared by Netlify Functions (not a function itself: lives outside netlify/functions).
import { createClient } from '@supabase/supabase-js'

export const HEIGIT = 'https://api.heigit.org'

export function json(body: unknown, status = 200, cacheSeconds = 0) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': status === 200 && cacheSeconds > 0 ? `private, max-age=${cacheSeconds}` : 'no-store',
    },
  })
}

/** True when the request carries a valid Supabase session token. */
export async function isSignedIn(req: Request) {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_ANON_KEY
  if (!token || !url || !key) return false
  const { data, error } = await createClient(url, key).auth.getUser(token)
  return !error && Boolean(data.user)
}

/** The signed-in user behind the request's Supabase token, or null. */
export async function currentUser(req: Request) {
  const token = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '')
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.VITE_SUPABASE_ANON_KEY
  if (!token || !url || !key) return null
  const { data, error } = await createClient(url, key).auth.getUser(token)
  return error ? null : data.user
}

/** Service-role client: bypasses RLS, can invite users. Server-side only; null when the key is missing. */
export function adminClient() {
  const url = process.env.VITE_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) return null
  return createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } })
}
