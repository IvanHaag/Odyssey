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
| `service_role` / secret key | `SUPABASE_SERVICE_ROLE_KEY` (server-side only) |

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
3. **Emails → SMTP settings:** turn on custom SMTP with the same account as in "Invite emails" below. Supabase only sends the "Forgot password?" mails; its built-in sender allows a few an hour and only delivers to members of your Supabase organisation, so testers would never get theirs.

### Create yourself and the first group (once)
1. **Authentication → Users → Add user → Create new user**: your email + a password, with **Auto Confirm User** checked.
2. **SQL Editor**, run (replace the email):

```sql
with me as (select id from auth.users where email = 'you@example.com')
insert into public.groups (name, created_by)
select 'My group', id from me;
```

The trigger makes you the group's owner. Do this before pushing `20261229000000_invites.sql`: that migration makes the creator of the first group the beta admin (table `app_admins`). If you pushed it earlier, add yourself: `insert into public.app_admins select id from auth.users where email = 'you@example.com';`. Then sign in at http://localhost:5173.

Everyone else joins by invite, from **Groups** (top bar):

- **Invite to the beta** (admin only): the person gets an account and creates their own groups. They don't join any of yours.
- **Invite to this group** (the group's owner): the person creates an account or signs in, then a popup asks whether they want to join.
- **Beta log** (admin only): how many people have an account, and the invites other people have sent.

Links go to `/join?code=…`, work for 14 days, and can be sent again or withdrawn. "Forgot password?" sends a reset link to `/set-password`, which only works if the site's URL is in **Redirect URLs** (above).

### Invite emails
`/api/invites` sends the invites over SMTP. A Gmail account works without owning a domain (about 500 mails a day):

1. Turn on 2-Step Verification for the Google account, then create an app password at https://myaccount.google.com/apppasswords.
2. Set `SMTP_HOST=smtp.gmail.com`, `SMTP_PORT=465`, `SMTP_USER=<the address>` and `SMTP_PASS=<the app password, without spaces>` in `.env` and in Netlify. `MAIL_FROM` is optional (default `Odyssey <SMTP_USER>`).

Recipients see that address as the sender.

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
   | `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` | see "Invite emails" above | Functions (mark `SMTP_PASS` **secret**) |

   The functions check the caller's Supabase session with the two `VITE_` values, so those must reach Functions too: with Builds only, every `/api/*` call answers 401. The service role key lets `/api/members` list emails and `/api/invites` create accounts; it bypasses RLS, so it must stay server-side.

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
