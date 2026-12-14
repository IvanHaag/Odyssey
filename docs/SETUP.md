# Setup

## 1. Supabase

### Create the project
1. Sign in at https://supabase.com/dashboard and click **New project**.
2. Name it `odyssey`, set a strong **database password** and keep it in your password manager (the CLI asks for it), and pick the region closest to you (e.g. Frankfurt or Paris for Europe). Use the Free plan.
3. Wait about a minute for the project to start.

### Copy the keys
Go to **Project Settings → API** (or **Connect → App Frameworks**):

| Value | Goes into |
|---|---|
| Project URL (`https://<ref>.supabase.co`, **without** `/rest/v1/`) | `VITE_SUPABASE_URL` |
| `anon` / publishable key | `VITE_SUPABASE_ANON_KEY` |
| `service_role` / secret key | Not needed yet: nothing uses it. Keep it out of `.env` and Netlify until a feature does. |

The `<ref>` in the URL is the **project ref**, which you need for the next step.

Locally: copy `.env.example` to `.env` and fill in the values. `.env` is git-ignored.

### Push the database schema
From the repo root (run `link` there: it saves the link in `./supabase/.temp`):

```sh
npx supabase login                          # opens the browser once
npx supabase link --project-ref <ref>       # asks for the database password
npx supabase db push --remote               # applies supabase/migrations/* (CLI v3 targets local without --remote)
```

Check in **Table Editor** that `profiles`, `groups`, `trips`, `stops`, `legs`, `pois`, `photos` and `imports` exist and show **RLS enabled**.

### Auth settings (invite-only)
In **Authentication**:

1. **Sign In / Providers → Email:** enabled. Turn **off** "Allow new users to sign up". Invites still work.
2. **URL Configuration:**
   - Site URL: your Netlify URL (e.g. `https://odyssey-family.netlify.app`). Use `http://localhost:5173` until the site exists.
   - Redirect URLs: add `http://localhost:5173/**` and `https://<your-site>.netlify.app/**`.
3. **Emails:** the built-in sender is limited to a few emails an hour. That's enough for a family PoC; add custom SMTP later if invites get stuck.

### Create yourself and the family group (once)
1. **Authentication → Users → Add user → Create new user**: your email + a password, with **Auto Confirm User** checked.
2. **SQL Editor**, run (replace the email):

```sql
with me as (select id from auth.users where email = 'you@example.com')
insert into public.groups (name, created_by)
select 'Family', id from me;
```

The trigger makes you the group's owner. Then sign in at http://localhost:5173.

Everyone else joins by invite: **Family** (top bar) → **Invite someone**. They get a Supabase email, open the link and choose a name and password on `/set-password`. "Forgot password?" on the sign-in page sends a reset link to the same page. Both links only work if the site's URL is in **Redirect URLs** (above).

### Free-plan note
A free project **pauses after about a week without activity**. Restore it from the dashboard; no data is lost.

## 2. OpenRouteService key (place search, later routing)

OpenRouteService is run by HeiGIT. Since November 2026 its API is at `api.heigit.org` (the old `api.openrouteservice.org` returns 410 Gone).

1. Create a free account at https://account.heigit.org/ and confirm your email.
2. In the account dashboard, create an API key (token) on the free **Standard** plan. Quotas: https://account.heigit.org/info/plans
3. Put it in `.env` as `ORS_API_KEY=...` (and later in Netlify). Restart `npm run dev`.

The key is only read by the `/api/geocode` function (`netlify/functions/geocode.mts`), which also runs under `npm run dev`; the browser never sees it. Without a key, stops can still be added by clicking on the map.

Category search on the map (fuel, food, lodging…) needs no key. At street level (zoom 14+) it reads the places already in the map tiles. Further out it asks the public OpenStreetMap Overpass servers through `/api/pois`, along the route in view, up to 400 km. Those servers are free but sometimes busy; the app then says so and suggests zooming in.

## 3. Netlify

1. **Add new site → Import an existing project → GitHub →** `IvanHaag/Odyssey`, branch `main`.
2. Leave the build settings empty: Netlify reads them from `netlify.toml` (`npm run build`, publish `dist`, functions in `netlify/functions`). Node is pinned to 24 by `.nvmrc`.
3. **Site configuration → Environment variables**, before the first deploy (the `VITE_` values are baked into the build, so changing them later needs a new deploy):

   | Variable | Value | Scope |
   |---|---|---|
   | `VITE_SUPABASE_URL` | `https://<ref>.supabase.co` | **All scopes** (Builds and Functions) |
   | `VITE_SUPABASE_ANON_KEY` | the anon / publishable key | **All scopes** (Builds and Functions) |
   | `ORS_API_KEY` | the HeiGIT key | Functions (mark it **secret**) |
   | `SUPABASE_SERVICE_ROLE_KEY` | Supabase **Settings → API → service_role** key | Functions (mark it **secret**) |

   The functions check the caller's Supabase session with the two `VITE_` values, so those must reach Functions too: with Builds only, every `/api/*` call answers 401. The service role key lets `/api/members` send invites; it bypasses RLS, so it must stay server-side.

   Never give `ORS_API_KEY` or `SUPABASE_SERVICE_ROLE_KEY` a `VITE_` prefix: that would put it in the public JavaScript.
4. **Deploy site.** Optionally rename it under **Site configuration → Site details** (e.g. `odyssey-family`).
5. In Supabase, **Authentication → URL Configuration**: set **Site URL** to the Netlify URL and add `https://<your-site>.netlify.app/**` to **Redirect URLs** (keep the localhost one for development).
6. Check it: sign in, open a trip, add a stop by search (uses `/api/geocode`), and look for road routes (`/api/route`).

Every push to `main` deploys again. The functions run on Netlify's free tier; each call has a 10 s limit, which is why `/api/pois` gives up after about 8.5 s and says the servers are busy.

## 4. Local development

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + production build
```
