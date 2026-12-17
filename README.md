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

`pnpm --filter @adnest/api sandbox:check` runs the sandbox check below once from the command
line (needs `DAYTONA_API_KEY`; add `-- --keep 300` to keep the sandbox five minutes and open its
preview).

## API

All routes are under `/api/v1`. Errors always look like
`{ "error": { "code": "...", "message": "..." } }`.

| Method   | Path                                        | Access    | Notes                                                                                                                              |
| -------- | ------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `GET`    | `/health`                                   | Public    |                                                                                                                                    |
| `GET`    | `/me`                                       | Signed in | Current user, role and organization                                                                                                |
| `GET`    | `/org`                                      | Signed in | The caller's own organization                                                                                                      |
| `GET`    | `/org/members`                              | Signed in | Everyone in the caller's organization. `?limit=&offset=`                                                                           |
| `POST`   | `/org/members/invite`                       | Owner     | Body: `{ "email": string, "full_name"?: string }`                                                                                  |
| `PATCH`  | `/org/members/:id`                          | Owner     | Body: `{ "org_role": "owner" \| "member" }`                                                                                        |
| `GET`    | `/org/activity`                             | Signed in | The caller's organization's audit history. `?limit=&offset=`                                                                       |
| `GET`    | `/org/budget`                               | Signed in | The caller's organization's budget settings                                                                                        |
| `PUT`    | `/org/budget`                               | Owner     | Body: `{ "currency", "monthly_budget_micros", "daily_cap_micros", "alert_thresholds" }`                                            |
| `PATCH`  | `/me`                                       | Signed in | Body: `{ "full_name": string }`                                                                                                    |
| `PATCH`  | `/org`                                      | Owner     | Body: `{ "name": string }`                                                                                                         |
| `DELETE` | `/org/members/:id`                          | Owner     | Takes someone out of the organization (not yourself)                                                                               |
| `GET`    | `/org/campaigns`                            | Signed in | The caller's organization's campaigns. `?limit=&offset=`                                                                           |
| `GET`    | `/org/campaigns/:id`                        | Signed in | One campaign                                                                                                                       |
| `GET`    | `/org/campaigns/:id/details`                | Signed in | The campaign plus what Google Ads reports right now (see "Campaign details")                                                       |
| `GET`    | `/org/approvals`                            | Signed in | `?state=pending\|decided&limit=&offset=`                                                                                           |
| `POST`   | `/org/approvals`                            | Signed in | Proposes a campaign change (see below)                                                                                             |
| `GET`    | `/org/approvals/suggest`                    | Signed in | Whether AI is set up, and which model                                                                                              |
| `POST`   | `/org/approvals/suggest`                    | Owner     | Asks the AI to review the campaigns. Returns `{ "summary", "created", "skipped" }`                                                 |
| `GET`    | `/org/ai-chats`                             | Owner     | The AI chats (archived ones too) and folders, and whether the AI remembers anything                                                |
| `POST`   | `/org/ai-chats`                             | Owner     | Body: `{ "message", "folder_id"? }`. Starts a chat named after the first line of `message`                                         |
| `GET`    | `/org/ai-chats/:id`                         | Owner     | The requests, answers and reviews of one chat                                                                                      |
| `PATCH`  | `/org/ai-chats/:id`                         | Owner     | Body: `{ "folder_id"?, "archived"? }`                                                                                              |
| `POST`   | `/org/ai-chat-folders`                      | Owner     | Body: `{ "name" }`                                                                                                                 |
| `PATCH`  | `/org/ai-chat-folders/:id`                  | Owner     | Body: `{ "name" }`                                                                                                                 |
| `DELETE` | `/org/ai-chat-folders/:id`                  | Owner     | Deletes the folder; its chats are kept                                                                                             |
| `PUT`    | `/org/ai-chat/settings`                     | Owner     | Body: `{ "separate_folders": boolean }`. Whether each folder has its own AI memory                                                 |
| `DELETE` | `/org/ai-chat/saved`                        | Owner     | The AI forgets everything said so far, in every chat                                                                               |
| `POST`   | `/org/approvals/ask`                        | Owner     | Body: `{ "message": string, "chat_id"? }` (up to 500 characters). Returns `{ "answer", "created", "skipped" }`                     |
| `POST`   | `/org/approvals/:id/decision`               | Owner     | Body: `{ "decision": "approve" \| "reject", "note"?: string }`                                                                     |
| `GET`    | `/org/connections`                          | Signed in | Linked accounts, never their credentials                                                                                           |
| `POST`   | `/org/connections/google_ads/start`         | Owner     | Returns `{ "url" }`: the Google page to send the browser to                                                                        |
| `PUT`    | `/org/connections/google_ads/account`       | Owner     | Body: `{ "customer_id": string }`, one of the reachable accounts                                                                   |
| `DELETE` | `/org/connections/google_ads`               | Owner     | Revokes the grant at Google and deletes the stored sign-in                                                                         |
| `POST`   | `/org/connections/google_ads/sync`          | Owner     | Copies the account's campaigns. Returns `{ "count" }`                                                                              |
| `GET`    | `/connections/google-ads/callback`          | Public    | Where Google redirects back to; trusts only its encrypted `state`                                                                  |
| `POST`   | `/org/connections/shopify/start`            | Owner     | Body: `{ "shop": string }`. Returns `{ "url" }`: the store page to send the browser to                                             |
| `POST`   | `/org/connections/shopify/sync`             | Owner     | Copies the store's products. Returns `{ "count" }`                                                                                 |
| `DELETE` | `/org/connections/shopify`                  | Owner     | Deletes the stored tokens and the copied products                                                                                  |
| `GET`    | `/connections/shopify/callback`             | Public    | Where Shopify redirects back to; stores nothing, hands the web app a ticket to finish signed in (`POST /org/connections/finish`)   |
| `GET`    | `/api/tiktok/connect`                       | Owner     | Returns `{ "url" }`: TikTok's authorization page to send the browser to (also `/api/v1/tiktok/connect`)                            |
| `GET`    | `/api/tiktok/callback`                      | Public    | Where TikTok redirects back to; trusts only its encrypted `state`, swaps the code for a token stored encrypted                     |
| `POST`   | `/api/tiktok/disconnect`                    | Owner     | Revokes the token at TikTok and deletes the stored one                                                                             |
| `GET`    | `/api/tiktok/status`                        | Signed in | The grant (who approved, permissions, expiry) and each ad account's status, last successful sync and last API error; never a token |
| `GET`    | `/api/integrations/stripe/connect`          | Owner     | Returns `{ "url" }`: Stripe's page to send the browser to (these also under `/api/v1/integrations/stripe`)                         |
| `GET`    | `/api/integrations/stripe/callback`         | Public    | Where Stripe redirects back to; stores nothing, hands the web app a ticket to finish signed in                                     |
| `POST`   | `/api/integrations/stripe/sync`             | Owner     | Copies the Stripe account's transactions and subscriptions. Returns `{ "count" }` (transactions read)                              |
| `POST`   | `/api/integrations/stripe/disconnect`       | Owner     | Deletes the stored tokens and everything copied; uninstalls the app at Stripe when `STRIPE_APP_ID` is set                          |
| `GET`    | `/api/integrations/stripe/revenue`          | Signed in | `?days=1-90` (default 30). Revenue, refunds, disputes, fees and net per currency and UTC day                                       |
| `POST`   | `/api/webhooks/stripe`                      | Public    | Stripe's events, trusted only through their signature; they bring the next sync forward and copy nothing                           |
| `GET`    | `/org/products`                             | Signed in | The caller's organization's products. `?limit=&offset=`                                                                            |
| `POST`   | `/admin/organizations/:id/sample-campaigns` | Admin     | Loads or resets the sample campaigns                                                                                               |
| `GET`    | `/admin/organizations`                      | Admin     | `?limit=&offset=`                                                                                                                  |
| `POST`   | `/admin/organizations`                      | Admin     | Body: `{ "name", "owner": { "email", "full_name"? } }`; invites the owner with it, returns `{ organization, owner }`               |
| `DELETE` | `/admin/organizations/:id`                  | Admin     | Only when the organization has no users (otherwise `409`)                                                                          |
| `GET`    | `/admin/users`                              | Admin     | `?limit=&offset=`                                                                                                                  |
| `POST`   | `/admin/users/invite`                       | Admin     | Body: `{ "email", "full_name"?, "organization_id" }`                                                                               |
| `PATCH`  | `/admin/users/:id`                          | Admin     | Body: `{ "role"?, "disabled"?, "org_role"? }`                                                                                      |
| `DELETE` | `/admin/users/:id`                          | Admin     | Deletes the account for good (204)                                                                                                 |
| `GET`    | `/admin/audit-log`                          | Admin     | `?limit=&offset=&by=admins\|customers` (`by` optional: only admins' or only customers' entries)                                    |
| `GET`    | `/admin/automatic-changes`                  | Admin     | `?limit=&offset=`; change requests no person made (Autopilot, the AI, AdNest's rules) or Autopilot applied                         |
| `POST`   | `/org/landing-pages/:id/preview`            | Owner     | Serves the draft from a temporary sandbox; returns `{ id, preview_url, expires_at }`                                               |
| `POST`   | `/admin/sandbox/preview-check`              | Admin     | Body: `{ "keep_seconds"?: 0-600 }`. Runs the sandbox check below (a real, billed sandbox)                                          |

`PATCH /admin/users/:id` writes one `audit_log` entry per actual change. Disabling a user bans
them in Supabase Auth and flags their profile, so tokens already issued stop working on the
next request. Admins cannot change their own role or access.

`DELETE /admin/users/:id` deletes the person's Supabase Auth user (the profile goes with it
through its foreign key) and their profile picture, and audits `user.deleted` with only the
role. Their organization and its data stay, and history keeps their id. Refused (409) for the
admin themselves and for the only owner of an organization that still has other people.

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

**AI suggestions.** The AI is a chat panel ("AdNest AI") on the Approvals page, shown to
owners beside the waiting list. In it an owner can press **Get AI suggestions**. The API
sends the organization's campaigns (name, status, daily budget, this month's spend, clicks and
conversions), its budget settings and up to 40 products to an AI model and asks for suggested
changes. The AI cannot change anything: it has no access to Google Ads or the database, and
what it returns is checked by code (`apps/api/src/ai/suggestionPolicy.ts`) before it is added
to the approval queue, marked "AI suggestion", with a reason and the numbers behind it. An
owner then approves or rejects each one like any other request.

The model explains; code calculates. Before the model is asked anything,
`apps/api/src/ai/suggestionMetrics.ts` works out each campaign's cost per conversion, cost per
click, conversion rate, share of spend, average daily spend and the lowest and highest daily
budget it may propose, plus the account's month-end projection against the monthly budget. The
model is told to use those figures and not to do arithmetic. The numbers shown beside a
suggestion are written by the same code from the stored figures, never taken from the model.
The model is also shown the owner's last ten decisions on its earlier suggestions, with any
note the owner left, so it can adapt.

The checks:

- only a new daily budget, pause or resume, on a campaign of the caller's own organization;
- a new daily budget within 20% of the current one;
- at most ten suggestions per press, one per campaign, none for a campaign that already has a
  request waiting;
- increases and resumed campaigns must keep the total of enabled campaigns' daily budgets inside
  the daily cap, and that total × 30.4 inside the monthly budget, when those are set (requests
  already waiting are counted).

This is the first place the budget settings are enforced. Suggestions that fail a check are
listed under "left out" with the reason. Each press is one request to the model and is
recorded in table `ai_runs` (model, tokens, how many suggestions were added or left out, never
the account data sent to the model) and in the audit log. With `AI_CONTEXT_RECORDING=true`, the
prompt and the model's raw answer of every AI call (chat, reviews, the second check, ad ideas,
landing pages, campaign plans) are also saved to the admin-only table `ai_contexts`, linked to
the run, with a prompt version (`AI_PROMPT_VERSION` in `billing/aiContextRecording.ts`); each
AI proposal carries `approval_requests.ai_run_id`. Kept 395 days (the worker's daily
housekeeping), deleted with the organization; an admin can opt one organization out (Admin >
Organizations > Plan, "AI context recording", audited). Off by default. The review's summary and its "left out" list are
kept there too, so its chat shows the review again after a reload, with when it
ran and which model answered. The AI sees month-to-date totals only: no daily trend, revenue
or profit.

The button shows which model it uses, counts the seconds while the model works, and is
disabled with an explanation when the server has no model configured.

### Ask the AI

In the same chat, an owner can also type a request or a question ("lower the Summer sale
budget by 10%", "why is Summer sale expensive?"). The model gets the same account data plus the
owner's words, and returns an answer and, if a change was asked for, proposals. Those pass
exactly the same checks as a review: typing a request does not widen any limit, so "double the
budget" is left out with the reason. What passes joins the approval queue as an AI suggestion
with the owner's request shown beside it (stored in the request's `note`), and still needs
approving. The AI cannot create campaigns, ads or keywords, and cannot change anything in
Shopify; it is told to say so.

When a typed request leads to proposals, the reply the owner sees is written by code
(`ai/outcome.ts`) from the requests that were really queued: "Nothing has changed yet. Waiting
for your approval: …", or "Applied by Autopilot, within your limits: …" for what Autopilot
applied (the reply waits for it). A model asked to change something tends to answer "done"
even when the change was refused or only waits for approval, so its own sentence is shown only
for questions and for full reviews.

Each request is read on its own: the model does not see earlier messages, only the owner's past
decisions. The request and the answer are saved in `ai_runs` (purpose `owner_request`), so the
page shows the last ten again after a reload. The account data sent to the model is never
stored. Audit action: `ai.request_sent`.

**Creating.** The Create page was removed. Landing pages are made from AdNest AI (the chat),
and new campaigns are planned there too. Ad ideas have no page: Autopilot can still write them,
and what it writes arrives in the approval list on the Campaigns page. With Autopilot on, it
writes after a sync whenever no ad, or no campaign, of its own is waiting (on by default, up to
seven of each a week; `autopilot/writer.ts` has the order).

The model is chosen in `apps/api/.env`, and the feature is off until one is set:

- **OpenRouter.** Set `OPENROUTER_API_KEY`. `OPENROUTER_MODEL` is optional and defaults to
  `openai/gpt-oss-120b`; any model name from openrouter.ai works. Paid per request. AdNest
  asks OpenRouter to use only hosts that honour the JSON shape and do not store the data.
- **Local, free: Ollama.** Install [Ollama](https://ollama.com), download a model
  (`ollama pull llama3.1:8b`) and set `OLLAMA_MODEL` to its name. `OLLAMA_BASE_URL` is only
  needed when Ollama is not on `http://localhost:11434`. Nothing leaves the machine. A 7–9B
  model is slower and less careful with numbers than Claude; the checks above apply either way.
  A hosted AdNest needs a server that runs Ollama.
- **Anthropic.** Set `ANTHROPIC_API_KEY`; `ANTHROPIC_MODEL` is optional (default
  `claude-opus-5-5`). Each press is one paid request.
- **Anything else: an OpenAI-compatible server.** Set `OPENAI_MODEL`, and `OPENAI_BASE_URL`
  and `OPENAI_API_KEY` as that server needs. This covers OpenAI, Groq, Gemini's
  compatibility endpoint, and local servers such as LM Studio or llama.cpp. The server must
  accept `response_format` of type `json_schema`, or at least answer with JSON when shown the
  schema in the prompt.

`AI_PROVIDER` (`openrouter`, `ollama`, `anthropic` or `openai_compatible`) names which one
to use. Left
empty, the first one that is filled in is used, in that order. If it names a provider whose
settings are missing, the server refuses to start and says so.

**Swapping the model.** Changing to another model of a provider above is an edit to
`apps/api/.env` and a restart. A provider with its own API is one new file:
`apps/api/src/lib/ai/client.ts` defines the contract (`AiClient`: one prompt in, JSON in a given
shape out, six kinds of failure), each provider in `lib/ai/` implements it, and the list in
`lib/ai/index.ts` is the only place that names them. Prompts, checks, services, the database
and the web app know nothing about which model answers; a test fails if code outside
`lib/ai` imports a provider.

**Keyword changes.** Besides a campaign's budget and status, the AI can propose four changes
to keywords, on campaigns synced from Google Ads: pause or resume a keyword, change a
keyword's bid, add a keyword to an ad group, and add a negative keyword to a campaign. They
go through the same queue and the same rule: nothing reaches Google until an owner approves.

When a suggestion is asked for, the API reads the account's keywords, ad groups, negative
keywords and the last 30 days of search terms from Google (five read-only queries; nothing is
stored) and shows them to the model. `ai/suggestionPolicy.ts` then checks every keyword
proposal against that same data:

- the keyword or ad group must be one Google reports for the organization's own campaign (the
  campaign is worked out from the keyword, never taken from the model);
- pause only a running keyword, resume only a paused one;
- a bid only where the campaign bids by hand (`MANUAL_CPC`), within 20% of the current bid, in
  whole cents;
- a new keyword must be exact or phrase match (never broad), at most 80 characters and 10
  words, only letters, digits, spaces and `. ' & / + # -`, not already in the ad group, and
  not blocked by one of the campaign's negative keywords; at most 5 per request;
- a negative keyword must not block one of the campaign's own keywords and must not already
  exist; at most 5 per request;
- the same keyword change is never queued twice.

On approval `pushKeywordChange` sends one call to `adGroupCriteria:mutate` or
`campaignCriteria:mutate`; a refusal by Google leaves the request waiting. A keyword request
keeps the keyword inside `proposed.keyword`, so the table has no new column; migration
`20261128000001_keyword_changes.sql` only widens the checks on `kind` and `proposed`.
Only the AI proposes keyword changes for now: there is no form for a person to.

**Pausing and resuming ads** (`ad.set_status`, 2026-12-14). The API also reads the account's
responsive search ads and their last 30 days from Google when a suggestion is asked for (two
read-only queries; nothing stored) and shows the costliest 40 to the model with their Ad
Strength. The policy takes a pause only for a running ad, a resume only for a paused one,
never the only running ad in its ad group, and never one already waiting. On approval the ad
is read from Google (gone from the campaign, or its status changed since: refused; already
there: recorded, nothing sent), dry-run, sent to `adGroupAds:mutate`, and read back. Approving
it changes the ad only, never the campaign's status in AdNest.

**Pausing and resuming ad groups** (`ad_group.set_status`, 2026-12-15, migration
`20270114000001_ad_group_status_changes.sql`). The same live read also asks for each ad
group's status and last 30 days (two more queries), shown to the model beside the ad groups.
The policy takes a pause only for a running ad group, a resume only for a paused one, never
the only running ad group in its campaign (pausing the campaign says that), and never one
already waiting. On approval the ad group is read, dry-run, sent to `adGroups:mutate`, and
read back; the campaign's status in AdNest is not touched. Adding ad groups is not built.

**Rewriting an ad** (2026-12-14, the owner's choice over editing in place: Google's docs do not
say whether an edited ad keeps its statistics or goes back to review). Ad text is never
changed in place. Asked in the chat, the model names the ad (`rewrite_ad`, one per typed
request); `adDraftService.rewrite` checks the plan (Creative Studio and Google Ads write),
meters one creative generation, and runs the ad writer for that ad's group and page with the
old text as `replacing` (a guide to topic only: its claims are not in the allowed facts). The
first draft that passes the copy checks is proposed as `ad.create_rsa`, created paused. The
swap is two more approvals the owner asks for: resume the new ad, pause the old one.

**Campaign details.** "Details" on a row of the Campaigns page opens a side panel. It shows
what AdNest has stored and, for a campaign synced from Google Ads, what Google reports at that
moment: its type, bidding strategy, delivery status and dates; the last 30 days in total and
day by day (spend, impressions, clicks, conversions, conversion value); and its ad groups with
their last 30 days. Any member of the organization may open it. Nothing is stored and nothing
is changed in Google: each open is four read-only queries, and the web app keeps the answer
for five minutes. The ratios (click rate, cost per click, cost per conversion) are worked out
on the page from the totals. If Google refuses one of the four queries, that part says so and
the rest still shows; if access has expired, the panel says so and shows only the stored
figures. Sample campaigns show the stored figures only. Test accounts report no activity, so
their figures are all zero.

**The site around the app.** `/` is a landing page for visitors (what AdNest does, how it
works, the limits on the AI, common questions); someone already signed in is sent to their
app instead. Pages outside the app share a header (About, Contact, Sign in,
Get started) and a footer (About, Privacy, Terms, Contact): `/about`, `/privacy`, `/terms`,
`/contact`, the sign-in pages and "page not found". The same footer sits under every page
inside the app. The Privacy Policy and Terms describe what the product actually does
(what is collected, the AI, the other companies involved, Google's Limited Use commitment);
they are a draft and need a lawyer's review before launch. They give
contact@adnesthub.com as the contact address (`lib/site.ts`; `VITE_SUPPORT_EMAIL` overrides it).
`public/robots.txt` keeps `/app` and `/admin` out of search engines. Settings is reached
from the account button at the bottom of the navigation rail, next to Sign out.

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

**Stripe.** An owner can connect the organization's own Stripe account, read only; it has nothing
to do with billing AdNest's customers. Stripe refuses Connect OAuth with `read_only` access to new
platforms, so AdNest needs a Stripe App whose manifest has `stripe_api_access_type` `"oauth"`,
`distribution_type` `"public"`, the callback in `allowed_redirect_uris` and only read permissions
(listed in `apps/api/.env.example`). A sync copies Stripe's ledger (balance transactions: payments,
refunds, disputes and fees; 90 days the first time) into `stripe_transactions` and the current
subscriptions into `stripe_subscriptions`: amounts, dates, statuses and Stripe's own ids, never
names, emails or card details. Amounts are in the currency's smallest unit (`_minor`), not micros,
and currencies are never added together. Both tables are readable by the API only. It runs with
the button, every 6 hours (`STRIPE_SYNC_INTERVAL_MINUTES`), and soon after a webhook. The Overview
shows the last 30 days, apart from Shopify sales. Connecting again, or disconnecting, deletes
everything copied. Connecting is off until the API has `STRIPE_CLIENT_ID`, `STRIPE_SECRET_KEY` and
`CONNECTIONS_ENCRYPTION_KEY`.

**Account.** People can change their own name (Settings). Owners can rename their organization
and remove people from it; a removed person keeps their account but belongs to no organization.
Inviting the email of someone who already has an account and is in no organization adds them
straight away, with no email; someone in another organization is never moved.
Nobody can remove themselves, so an organization always keeps an owner. Admins have their own
Settings page.

**Budget (no page).** The Budget page was removed from the web app on 2026-11-27: the owner
asks the AI for budget changes instead. The API endpoints and the table remain, and the AI's
checks still honour a daily cap or monthly budget that was saved earlier; there is currently
no screen to change them. Each organization has one set of budget settings (table `budget_settings`): a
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

### Sandboxes (Daytona)

Temporary, isolated machines for running generated code: the planned use is building and
previewing landing page drafts before anything is published. They are not used for ordinary AI
calls. Switched on by `DAYTONA_API_KEY`; without it the route answers `409`.

- `apps/api/src/lib/sandbox/` is the provider contract (`types.ts`) and Daytona
  (`daytona.ts`, the only file that imports `@daytona/sdk`; a test enforces it). The rest of
  AdNest imports `lib/sandbox` only.
- `apps/api/src/services/sandboxService.ts` creates sandboxes, runs work in them and deletes
  them: when the work ends or fails, when a requested hold ends, on shutdown, and in any case
  Daytona deletes each one `SANDBOX_MAX_MINUTES` after creation (set on the sandbox itself, so
  it holds after a crash). At most two run at once (`429` beyond that); one piece of work may
  take three minutes. Creation, commands, previews, failures and deletions are logged.
- `previewSite` serves any static site (an `index.html` and other plain files, safe relative
  names only) and checks the served page contains the expected text. One preview is kept per
  scope (an organization): a new one deletes the previous one first.
- **Landing page drafts** (`POST /org/landing-pages/:id/preview`, owners, `LANDING_PAGE_BUILDER`;
  "Preview in a sandbox" on a landing page made from AdNest AI): the page AdNest already builds and escapes
  is served from a sandbox for 10 minutes (capped by `SANDBOX_MAX_MINUTES`), so the owner can
  open the real page in any browser or on a phone. The product's other drafts (up to four in
  all) are served from the same sandbox, each at `/p/<id>/`, with a side-by-side page at the
  root (`compare_url`), so the variants can be compared from one link. Nothing reaches the store; nothing in
  AdNest's data changes (logged, not audited; not metered). A failure answers `409` with a
  plain sentence; the detail is in the server log. Browsers first see Daytona's preview warning
  page ("I Understand, Continue"); Daytona removes it only for higher-tier organizations or a
  custom preview proxy.
- `POST /admin/sandbox/preview-check` creates a sandbox, runs `python3 --version`, writes an
  `index.html`, starts `python3 -m http.server 8080`, waits until it answers, asks Daytona for a
  signed preview address, fetches the page through it from the API, and deletes the sandbox.
  The answer lists each step with its time. With `keep_seconds` the sandbox stays that long and
  `preview_url` opens the page; the address carries an access token until it expires, and is
  never logged.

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
