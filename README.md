# AdNest

Foundation for an AI-powered Google Ads management platform: authentication, users,
organizations, roles, the app shell and the API. There are no Google Ads, Shopify or AI
features yet.

- **`apps/web`** — React + Vite dashboard (React Router, TanStack Query, Tailwind, shadcn/ui)
- **`apps/api`** — Express API (zod, helmet, cors, rate limiting, pino)
- **`packages/shared`** — zod schemas and TypeScript types used by both apps
- **`supabase/migrations`** — Postgres schema, Row Level Security and triggers

## Shopify setup status

AdNest's Shopify developer app has been registered. See the
[Shopify developer handoff](docs/shopify-setup.md) for its dashboard link, current
configuration, and remaining integration work. Registration does not connect stores;
the Connections page is still a placeholder.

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

| Method   | Path                       | Access    | Notes                                                                                   |
| -------- | -------------------------- | --------- | --------------------------------------------------------------------------------------- |
| `GET`    | `/health`                  | Public    |                                                                                         |
| `GET`    | `/me`                      | Signed in | Current user, role and organization                                                     |
| `GET`    | `/org`                     | Signed in | The caller's own organization                                                           |
| `GET`    | `/org/members`             | Signed in | Everyone in the caller's organization. `?limit=&offset=`                                |
| `POST`   | `/org/members/invite`      | Owner     | Body: `{ "email": string, "full_name"?: string }`                                       |
| `PATCH`  | `/org/members/:id`         | Owner     | Body: `{ "org_role": "owner" \| "member" }`                                             |
| `GET`    | `/org/activity`            | Signed in | The caller's organization's audit history. `?limit=&offset=`                            |
| `GET`    | `/org/budget`              | Signed in | The caller's organization's budget settings                                             |
| `PUT`    | `/org/budget`              | Owner     | Body: `{ "currency", "monthly_budget_micros", "daily_cap_micros", "alert_thresholds" }` |
| `GET`    | `/admin/organizations`     | Admin     | `?limit=&offset=`                                                                       |
| `POST`   | `/admin/organizations`     | Admin     | Body: `{ "name": string }`                                                              |
| `DELETE` | `/admin/organizations/:id` | Admin     | Only when the organization has no users (otherwise `409`)                               |
| `GET`    | `/admin/users`             | Admin     | `?limit=&offset=`                                                                       |
| `POST`   | `/admin/users/invite`      | Admin     | Body: `{ "email", "full_name"?, "organization_id" }`                                    |
| `PATCH`  | `/admin/users/:id`         | Admin     | Body: `{ "role"?, "disabled"?, "org_role"? }`                                           |
| `GET`    | `/admin/audit-log`         | Admin     | `?limit=&offset=`                                                                       |

`PATCH /admin/users/:id` writes one `audit_log` entry per actual change. Disabling a user bans
them in Supabase Auth and flags their profile, so tokens already issued stop working on the
next request. Admins cannot change their own role or access.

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
