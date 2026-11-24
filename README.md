# AdNest

Foundation for an AI-powered Google Ads management platform: authentication, users,
organizations, roles, the app shell and the API. There are no Google Ads, Shopify or AI
features yet.

- **`apps/web`** — React + Vite dashboard (React Router, TanStack Query, Tailwind, shadcn/ui)
- **`apps/api`** — Express API (zod, helmet, cors, rate limiting, pino)
- **`packages/shared`** — zod schemas and TypeScript types used by both apps
- **`supabase/migrations`** — Postgres schema, Row Level Security and triggers

## How it fits together

```
Browser ──(anon key)──▶ Supabase Auth        sign in, get an access token
Browser ──(Bearer token)──▶ Express API ──(service-role key)──▶ Postgres
```

1. The web app signs in with Supabase Auth using the **anon key only**.
2. It calls the API with `Authorization: Bearer <access token>`.
3. The API verifies the token against the project's public signing keys, loads the user's
   profile and role from the database, rejects disabled users, and attaches the user to `req`.
4. The API reads and writes with the **service-role key**, scoping every query by the caller's
   organization. Row Level Security is a second layer in case anyone bypasses the API.

The service-role key lives only in `apps/api/.env`. The web build fails if the key's name, a
privileged key, or the configured key value appears in `apps/web` source or the built bundle
(`scripts/check-no-service-role.mjs`).

## Prerequisites

- Node.js 22.13 or newer
- pnpm (`npm install -g pnpm`)
- A Supabase account

## Setup

### 1. Install

```bash
pnpm install
```

### 2. Create the Supabase project

1. Go to <https://supabase.com/dashboard> and create a new project. Save the database
   password; you need it once, when linking.
2. **Authentication → Sign In / Providers → Email**: keep Email enabled and leave "Allow new
   users to sign up" **on**. Anyone can register at `/signup`; each sign-up creates a new
   organization. "Confirm email" can be on or off: with it on, new users must open the link in
   the confirmation email before they can sign in.
3. **Authentication → URL Configuration**:
   - Site URL: `http://localhost:5173`
   - Redirect URLs: add `http://localhost:5173/auth/callback` and
     `http://localhost:5173/reset-password`
4. **Project Settings → JWT Keys**: confirm the project uses asymmetric signing keys (the
   default for new projects). The API only accepts ES256, RS256 or EdDSA tokens. If the
   project still uses the legacy shared JWT secret, migrate to signing keys on this page first.

Dashboard labels move around occasionally; if a name above does not match exactly, look for
the closest equivalent in the same section.

### 3. Environment variables

Copy the examples and fill them in. Real `.env` files are git-ignored; never commit them.

```bash
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
```

**`apps/api/.env`**

| Variable                    | Where it comes from                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------ |
| `PORT`                      | Your choice. Default `4000`.                                                                           |
| `NODE_ENV`                  | `development`, `test` or `production`.                                                                 |
| `SUPABASE_URL`              | Project Settings → Data API → Project URL                                                              |
| `SUPABASE_SERVICE_ROLE_KEY` | Project Settings → API Keys → the secret key (`sb_secret_…`) or legacy `service_role` key. **Secret.** |
| `CORS_ORIGIN`               | The web app's origin, e.g. `http://localhost:5173`. Comma-separate several.                            |
| `SEED_ADMIN_PASSWORD`       | Your choice (8+ characters). Only used by `pnpm db:seed`.                                              |
| `SEED_ADMIN_EMAIL`          | Optional. Default `admin@adnest.test`.                                                                 |

`SUPABASE_JWT_SECRET` is not used. Tokens are verified with the public keys published at
`<SUPABASE_URL>/auth/v1/.well-known/jwks.json`, so the API holds no signing secret.

**`apps/web/.env`** — everything here is public and is bundled into the browser.

| Variable                 | Where it comes from                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------- |
| `VITE_SUPABASE_URL`      | Project Settings → Data API → Project URL                                                   |
| `VITE_SUPABASE_ANON_KEY` | Project Settings → API Keys → the publishable key (`sb_publishable_…`) or legacy `anon` key |
| `VITE_API_URL`           | The API's base URL without `/api/v1`, e.g. `http://localhost:4000`                          |

Both apps validate their environment at startup and stop with a message naming each missing
or invalid variable.

### 4. Run the migrations

Link the repo to your project once, then push the migrations:

```bash
pnpm exec supabase login
pnpm exec supabase link --project-ref <your-project-ref>
pnpm db:migrate
```

The project ref is the `abc123` part of `https://abc123.supabase.co`. `pnpm db:migrate` runs
`supabase db push --remote`, which applies any migration in `supabase/migrations` that the
project has not seen yet.

### 5. Seed

```bash
pnpm db:seed
```

Creates the first admin, using the `SEED_ADMIN_*` values from `apps/api/.env`. It is safe to run
again; an existing admin is reused. Customers register themselves at `/signup`, but the seed is
the only way to create the first admin. After that, an admin can promote other users from the
Users page.

The default admin email is not a real inbox, so that account can only sign in with a password.
To use magic links and password resets for it, set `SEED_ADMIN_EMAIL` to an address you can
read before seeding.

### 6. Run locally

```bash
pnpm dev
```

- Web: <http://localhost:5173>
- API: <http://localhost:4000/api/v1/health>

Sign in as the seeded admin to reach `/admin`, or create an account at `/signup` to reach `/app`.

## Scripts

| Command           | What it does                                              |
| ----------------- | --------------------------------------------------------- |
| `pnpm dev`        | Runs the web app and the API together with reload         |
| `pnpm build`      | Builds both apps, including the service-role bundle check |
| `pnpm test`       | Runs all Vitest suites                                    |
| `pnpm lint`       | ESLint and a Prettier check                               |
| `pnpm typecheck`  | TypeScript in every package                               |
| `pnpm format`     | Formats the repo with Prettier                            |
| `pnpm db:migrate` | Applies migrations to the linked Supabase project         |
| `pnpm test:db`    | Runs the database rule tests (pgTAP)                      |
| `pnpm db:seed`    | Creates the first admin user                              |

## API

All routes are under `/api/v1`. Errors always look like
`{ "error": { "code": "...", "message": "..." } }`.

| Method   | Path                                        | Access    | Notes                                                                                   |
| -------- | ------------------------------------------- | --------- | --------------------------------------------------------------------------------------- |
| `GET`    | `/health`                                   | Public    |                                                                                         |
| `GET`    | `/me`                                       | Signed in | Current user, role and organization                                                     |
| `GET`    | `/org`                                      | Signed in | The caller's own organization                                                           |
| `GET`    | `/org/members`                              | Signed in | Everyone in the caller's organization. `?limit=&offset=`                                |
| `POST`   | `/org/members/invite`                       | Owner     | Body: `{ "email": string, "full_name"?: string }`                                       |
| `PATCH`  | `/org/members/:id`                          | Owner     | Body: `{ "org_role": "owner" \| "member" }`                                             |
| `GET`    | `/org/activity`                             | Signed in | The caller's organization's audit history. `?limit=&offset=`                            |
| `GET`    | `/org/budget`                               | Signed in | The caller's organization's budget settings                                             |
| `PUT`    | `/org/budget`                               | Owner     | Body: `{ "currency", "monthly_budget_micros", "daily_cap_micros", "alert_thresholds" }` |
| `PATCH`  | `/me`                                       | Signed in | Body: `{ "full_name": string }`                                                         |
| `PATCH`  | `/org`                                      | Owner     | Body: `{ "name": string }`                                                              |
| `DELETE` | `/org/members/:id`                          | Owner     | Takes someone out of the organization (not yourself)                                    |
| `GET`    | `/org/campaigns`                            | Signed in | The caller's organization's campaigns. `?limit=&offset=`                                |
| `GET`    | `/org/campaigns/:id`                        | Signed in | One campaign                                                                            |
| `GET`    | `/org/approvals`                            | Signed in | `?state=pending\|decided&limit=&offset=`                                                |
| `POST`   | `/org/approvals`                            | Signed in | Proposes a campaign change (see below)                                                  |
| `POST`   | `/org/approvals/:id/decision`               | Owner     | Body: `{ "decision": "approve" \| "reject", "note"?: string }`                          |
| `GET`    | `/org/connections`                          | Signed in | Linked accounts, never their credentials                                                |
| `POST`   | `/org/connections/google_ads/start`         | Owner     | Returns `{ "url" }`: the Google page to send the browser to                             |
| `PUT`    | `/org/connections/google_ads/account`       | Owner     | Body: `{ "customer_id": string }`, one of the reachable accounts                        |
| `DELETE` | `/org/connections/google_ads`               | Owner     | Revokes the grant at Google and deletes the stored sign-in                              |
| `POST`   | `/org/connections/google_ads/sync`          | Owner     | Copies the account's campaigns. Returns `{ "count" }`                                   |
| `GET`    | `/connections/google-ads/callback`          | Public    | Where Google redirects back to; trusts only its encrypted `state`                       |
| `POST`   | `/org/connections/shopify/start`            | Owner     | Body: `{ "shop": string }`. Returns `{ "url" }`: the store page to send the browser to  |
| `POST`   | `/org/connections/shopify/sync`             | Owner     | Copies the store's products. Returns `{ "count" }`                                      |
| `DELETE` | `/org/connections/shopify`                  | Owner     | Deletes the stored tokens and the copied products                                       |
| `GET`    | `/connections/shopify/callback`             | Public    | Where Shopify redirects back to; needs Shopify's signature and our encrypted `state`    |
| `GET`    | `/org/products`                             | Signed in | The caller's organization's products. `?limit=&offset=`                                 |
| `POST`   | `/admin/organizations/:id/sample-campaigns` | Admin     | Loads or resets the sample campaigns                                                    |
| `GET`    | `/admin/organizations`                      | Admin     | `?limit=&offset=`                                                                       |
| `POST`   | `/admin/organizations`                      | Admin     | Body: `{ "name": string }`                                                              |
| `DELETE` | `/admin/organizations/:id`                  | Admin     | Only when the organization has no users (otherwise `409`)                               |
| `GET`    | `/admin/users`                              | Admin     | `?limit=&offset=`                                                                       |
| `POST`   | `/admin/users/invite`                       | Admin     | Body: `{ "email", "full_name"?, "organization_id" }`                                    |
| `PATCH`  | `/admin/users/:id`                          | Admin     | Body: `{ "role"?, "disabled"?, "org_role"? }`                                           |
| `GET`    | `/admin/audit-log`                          | Admin     | `?limit=&offset=`                                                                       |

`PATCH /admin/users/:id` writes one `audit_log` entry per actual change. Disabling a user bans
them in Supabase Auth and flags their profile, so tokens already issued stop working on the
next request. Admins cannot change their own role or access.

**Campaigns.** Table `campaigns` is AdNest's own copy of an organization's campaigns.
`source` + `external_id` identify a campaign where it came from, so loading it again updates
the row. No ad account can be connected yet, so the only source is `sample`: an admin can load
four made-up campaigns into an organization from the Organizations page (customers see them
marked "Sample"). A real sync will later fill the same table.

**Approvals.** Any member can propose a change to a campaign from the Campaigns page: a new
daily budget (`{ "kind": "campaign.set_daily_budget", "campaign_id", "daily_budget_micros" }`)
or pausing / resuming it (`{ "kind": "campaign.set_status", "campaign_id", "status" }`), with an
optional `note`. Nothing changes until an owner approves it on the Approvals page; approving
applies the change to the campaign row, rejecting leaves it alone. A request can be decided
once, and proposing, approving and rejecting are all written to the audit log. Today "applying"
only changes AdNest's own record; pushing the change to an ad platform comes with the connection.

**Connections.** Table `connections` holds one linked account per organization and provider
(`google_ads`, `shopify`). Credentials are stored in `credentials_encrypted`, encrypted by the
API with AES-256-GCM (`apps/api/src/lib/secretBox.ts`, key in `CONNECTIONS_ENCRYPTION_KEY`).
Signed-in users have no database permission to read that column, and the API never returns it.

**Connecting Google Ads.** An owner clicks Connect, is sent to Google to grant access, and
Google redirects back to the API, which stores the refresh token encrypted and lists the
Google Ads accounts that sign-in can reach. With one account it is chosen automatically; with
several the owner picks one on the Connections page. Disconnecting revokes the grant at Google
and deletes the stored sign-in. Connecting, choosing and disconnecting are audit-logged.

Connecting is off until the API has all three of `GOOGLE_ADS_CLIENT_ID`,
`GOOGLE_ADS_CLIENT_SECRET` and `CONNECTIONS_ENCRYPTION_KEY` (see `apps/api/.env.example`). To
get the first two, in Google Cloud:

1. Create (or choose) a project and enable **Google Ads API** for it.
2. Configure the OAuth consent screen, adding the scope `https://www.googleapis.com/auth/adwords`.
3. Create an **OAuth client ID** of type _Web application_ with the authorized redirect URI
   `http://localhost:4000/api/v1/connections/google-ads/callback` (your real API address in
   production, and set `API_PUBLIC_URL` to match).

Google retired developer tokens in September 2026: access to the Google Ads API now belongs to
the Cloud project that owns the OAuth client. A new project has **Test** access, which only
reaches Google Ads _test accounts_; apply for Explorer, Basic or Standard access on the Google
Ads API page of the Cloud Console to reach real accounts. The API version in use is set in
`apps/api/src/lib/googleAds.ts` (`v26`); Google retires each version about a year after release.

**Syncing campaigns and applying changes.** A Google sign-in often reaches a manager account;
AdNest lists the client accounts inside it and remembers the manager each is reached through
(sent to Google as `login-customer-id`). **Sync now** copies the chosen account's campaigns into
table `campaigns` with source `google_ads`: name, status, daily budget and this month's spend,
clicks and conversions. Campaigns removed in Google Ads disappear on the next sync; sample
campaigns are left alone. Approving a change to a Google Ads campaign is sent to Google Ads
first (pause/resume on the campaign, a new amount on its budget) and AdNest's record is only
updated if Google accepts it; if Google refuses, the request stays pending. A campaign that
shares its budget with other campaigns changes that shared budget. Google Ads campaigns are not
yet synced automatically, only with the button.

**Connecting Shopify and syncing products.** An owner enters their store address
(`my-store.myshopify.com`), approves read-only access to products in their store, and Shopify
redirects back to the API. The redirect is accepted only with Shopify's HMAC signature and
AdNest's own encrypted, expiring `state` for that same store. Tokens are stored encrypted;
Shopify's access tokens last an hour, so the API refreshes them when needed and stores the
replacement refresh token each time. If Shopify stops accepting the refresh token (after 90
days without use, or when the app is uninstalled from the store) the connection shows "Needs
attention" and the owner connects again.

**Sync now** on the Connections page copies the store's products into table `products`
(title, status, lowest price, stock): new ones are added, existing ones updated, and ones no
longer in the store removed. Every member can see them on the Products page. The sync is
one-way: nothing is written to Shopify, and orders and customers are not read. Besides the
button, the API syncs every connected store automatically every 6 hours
(`SHOPIFY_SYNC_INTERVAL_MINUTES`, 0 to turn it off); automatic runs are logged, not audit-logged.
Disconnecting deletes the tokens and the copied products; the app stays installed on the store
until its owner uninstalls it in the Shopify admin.

Connecting is off until the API has `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET` and
`CONNECTIONS_ENCRYPTION_KEY`. Create the app in Shopify's Dev Dashboard with the access scope
`read_products` and the redirect URL
`http://localhost:4000/api/v1/connections/shopify/callback` (your real API address in
production, with `API_PUBLIC_URL` set to match); the client ID and secret are under the app's
Settings. The Admin API version in use is set in `apps/api/src/lib/shopify.ts` (`2026-10`);
Shopify retires each version about a year after release.

**Account.** People can change their own name (Settings). Owners can rename their organization
and remove people from it; a removed person keeps their account but belongs to no organization.
Inviting the email of someone who already has an account and is in no organization adds them
straight away, with no email; someone in another organization is never moved.
Nobody can remove themselves, so an organization always keeps an owner. Admins have their own
Settings page.

**Budget.** Each organization has one set of budget settings (table `budget_settings`): a
currency, an optional monthly budget, an optional daily cap, and up to five alert levels
(percentages of the monthly budget). Amounts are integers in micros (1,000,000 = one unit of
the currency) and `null` means no limit. Every member can read them; only an owner can change
them, and each change writes a `budget.updated` audit entry with the before and after values.
Nothing enforces these limits yet, because no ad account can be connected yet.

**Owners and members.** Besides the platform role (`customer` / `admin`), every profile has
an `org_role` that applies inside its organization:

- **Owner** — can invite people and make other people owners or members.
- **Member** — can use the organization but not manage its people.

Whoever creates an organization by signing up is its owner. Invited people join as members,
except the first person invited into an organization that has no owner (for example one an
admin just created), who becomes its owner. An organization's last active owner cannot be
demoted, by anyone; make someone else an owner first. Admins can change `org_role` through
`PATCH /admin/users/:id`.

**Invitations.** An invitation creates the account, places it in the organization and emails
a link that opens `/reset-password` in the web app, where the person chooses a password. An
owner can only invite into their own organization (it is read from their profile, never
from the request); an admin can invite into any. Invited users are always customers. Two
things to know:

- The link points at the first origin in `CORS_ORIGIN`, so list the web app's address first.
- Supabase's built-in email service only sends a few emails per hour. Set up your own SMTP
  provider under **Authentication → Emails** before inviting real users. When the limit is
  hit the API answers `429`.

Every write (role change, access change, invitation, organization created or deleted) adds an
`audit_log` entry.

## Database

- **`organizations`** — the tenant.
- **`profiles`** — one row per auth user (`id` = `auth.users.id`). Adds `email`,
  `disabled_at` and `org_role` (owner / member) to the columns in the original brief. `organization_id` is null for admins.
- **`audit_log`** — append-only. A trigger rejects `UPDATE`, `DELETE` and `TRUNCATE` for every
  role, including the service role.
- **Signup trigger** — creates a `profiles` row for each new auth user, always as `customer`.
  A person who registers at `/signup` gets a brand-new organization named from the form. Joining
  an _existing_ organization only happens through an invitation: the API places the new
  profile in the organization itself, using the service role, so nobody can sign themselves
  into another tenant. (Supabase Auth applies `app_metadata` after the row is inserted, so the
  trigger cannot be used for this.) Admins are never created by
  sign-up; the seed script or another admin promotes them.
- **Row Level Security** — enabled on all three tables. Signed-in users can read their own
  organization, the profiles in it and its audit entries; admins can read everything; nobody
  but the service role can write. Disabled users can read nothing but their own profile.
- **Deleting organizations** — `audit_log.organization_id` has no foreign key, so an
  organization's history is kept after the organization itself is deleted.

## Project structure

```
apps/api/src
  config/        env validation
  lib/           errors, logger, Supabase client, token verification, org scoping
  middleware/    auth, requireRole, rate limit, error handler
  routes/        wiring only  →  controllers/  →  services/  →  repositories/
  __tests__/
apps/web/src
  config/        env validation
  auth/          session provider and route guards
  lib/           API client, Supabase client, query client
  layouts/       public, customer and admin shells
  pages/         public | customer | admin
  components/    shared UI; components/ui is generated by shadcn
packages/shared/src/schemas
supabase/migrations
supabase/tests            database rule tests (pgTAP)
scripts/check-no-service-role.mjs
.github/workflows/ci.yml
```

## Tests

`pnpm test` covers the auth middleware (valid, invalid, expired, wrong issuer, missing token,
disabled user), the role guard, organization scoping (customer A cannot read organization B),
audit logging, the error format, env validation in both apps, the web API client and the web
route guards. Supabase is replaced by in-memory fakes; token verification runs for real against
a locally generated key pair.

**Database rules.** `supabase/tests/rls.test.sql` is a pgTAP suite for the parts Vitest cannot
reach: the sign-up trigger, Row Level Security (customer A cannot read organization B, nobody
can write directly, disabled and anonymous users see nothing) and the append-only audit log.
It runs inside one transaction that is rolled back, so it leaves no data behind.

```bash
pnpm test:db              # local database; needs Docker and `pnpm exec supabase db start`
pnpm test:db --remote     # the linked Supabase project
```

## Continuous integration

`.github/workflows/ci.yml` runs on every push to `main` and on every pull request:

- **Lint, typecheck, test, build** — including the check that fails the build if the
  service-role key reaches the web app.
- **Database rules** — starts a throwaway Postgres, applies every migration and runs the
  pgTAP suite.

No secrets are needed; the build uses placeholder values.

## Version notes

Three packages are held one major version behind the latest so the repo works on Node 22.13:
TypeScript 6 (typescript-eslint does not support 7 yet), React Router 7 and jsdom 29 (their
newest majors need Node 22.22+). Upgrade Node first, then bump them.
