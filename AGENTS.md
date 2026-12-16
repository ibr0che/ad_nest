# AdNest

An AI-assisted Google Ads management platform for small businesses. Customers connect Google
Ads and Shopify; Meta ad accounts can be connected and read (read only); TikTok ad accounts can
be linked (nothing is read from them); Zapier sends business events in and reads what happened.
Changes are proposed (by a person, the AI or AdNest's rules), approved by an owner (or, on Pro,
applied by Autopilot within the owner's limits), then applied and verified. The AI also audits
the account, plans Search campaigns and drafts ads and landing pages (previewable in a temporary
Daytona sandbox). The AI only proposes or drafts; it never applies or approves. Plans (Starter /
Growth / Pro / Agency) decide what AdNest does and how much; an admin sets them (online billing
was removed). The owner's chosen launch model (2026-11-30) is invite-only and high-touch
(consultation, configuration, private onboarding, premium subscription), not self-service
sign-up; it is not built.

`README.md` is the detailed reference. `docs/DEPLOYMENT.md` is the deployment checklist
(deleted in commit `bb4611f`, restored unchanged 2026-12-10 at the owner's request; not yet
committed, and its last content is from 2026-12-04). `docs/AI_EXPERT_PLAN.md` (the Google Ads
expert audit and plan, 2026-11-28) and `docs/AGENT_BUILD_PLAN.md` (the original phase plan and
the first customer's goals) were deleted in the same commit and left in history on purpose:
read them with `git show bb4611f^:docs/<name>.md`. This file is the working context, kept out
of git (`.gitignore`); `/context` refactors it.

## Rules from the owner (binding)

- **Never read, load, print or run anything with the `.env` files** (`apps/api/.env`,
  `apps/web/.env`), including commands that load them (`--env-file-if-exists=.env`), such as
  `pnpm --filter @adnest/api sandbox:check` and `pnpm db:seed`: the owner runs those. A
  recursive `grep` over `apps` reads them too: search with `git grep` (`--untracked` for new
  files) or the Grep tool. Only `.env.example` files may be read. One exception:
  `apps/api/.env.local` holds a test customer's email and password and may be read to sign in
  for testing; never print the password. In practice the owner signs in themselves in the
  built-in browser pane (Codex types no password into Supabase's hosted sign-in or anywhere
  else), then Codex looks at the pages.
- **Codex does not run the dev servers.** The owner runs `pnpm dev` (API :4000, web :5173)
  and, for automatic syncs, `pnpm dev:worker`. If they are not running, say so and ask. Never
  start a copy with placeholder env values (one once held port 4000 and broke real sign-ins).
  `pnpm dev` reads `apps/api/.env` only at start; after the owner changes it they restart it.
- **The owner applies migrations** (`pnpm db:migrate` pushes to the live Supabase project;
  `pnpm exec supabase migration up` for the local stack) **and makes every commit and push.
  Codex never commits or pushes**, even when a step says "commit" or the owner says to do that
  step (2026-11-29): name the files and stop. Do not migrate unless asked.
  `pnpm exec supabase migration list --remote` is read-only and fine; after the owner says a
  migration is applied, check it there (once it was not).
- **Do not substitute the tech stack without asking.**
- **Secrets stay in `apps/api`.** The service-role key, OAuth client secrets, the Daytona,
  TikTok, Meta and Zapier secrets and the encryption key are never imported into the web app;
  the web build runs `scripts/check-no-service-role.mjs` and fails if the service-role key
  leaks. Only `.env.example` files are committed, with placeholders and comments.
- **Run lint, typecheck, tests and the build before saying something is done**, and fix
  failures.
- Check installed package versions and current vendor docs instead of trusting memory.
- Work one feature at a time, finish it, test at each stage. Build only what is needed now and
  improves the experience (2026-11-30), not features waiting on prerequisites.
- Approving a change that writes to Google Ads is the owner's decision. Codex may propose and
  write drafts; it presses Approve (or switches Autopilot on) only when the owner explicitly
  asks it to test that. Rejecting is the owner's too.

## Stack and commands

pnpm 12 workspaces (12.21 installed), Node 22 (`>=22`; this PC has 22.13), TypeScript, on
Windows (Git Bash and PowerShell).

- `apps/web`: React 19, Vite 8, React Router 7, TanStack Query 5, Tailwind 4, shadcn/ui,
  react-hook-form + zod 4, Recharts 3.11.3 (pinned); fonts from
  `@fontsource-variable/*` (see Decisions); icons from `react-icons/pi`.
- `apps/api`: Express 5, zod 4, helmet, cors, rate limiting, pino; Supabase JWTs verified with
  `jose` (JWKS, ES256). Resend, TikTok, Meta and the other vendors are called with `fetch` (no
  vendor library). Daytona through `@daytona/sdk` 2.3.0 (pinned).
- `packages/shared`: zod schemas and types used by both (consumed as source; no build step).
- `supabase/`: migrations, RLS, pgTAP tests (`supabase/tests/rls.test.sql`), auth email
  templates (`supabase/templates/`, wired in `config.toml`).
- `integrations/zapier/`: the private Zapier integration (Zapier Platform CLI). **Not part of
  the pnpm workspace**; its own `package.json`, installed with `npm`; its `README.md` marks
  what is unverified.
- Vitest + Supertest, ESLint, Prettier. CI in `.github/workflows/ci.yml`. Hosting in
  `render.yaml` and `Dockerfile`.

Root scripts: `pnpm lint` (`eslint .` and `prettier --check .`), `pnpm typecheck`,
`pnpm test`, `pnpm build`, `pnpm format`, `pnpm test:db` (`supabase test db`, needs Docker),
`pnpm db:migrate` (`supabase db push --remote`), `pnpm db:seed` (loads `.env`: owner only),
`pnpm dev`, `pnpm dev:worker`. In `apps/api`: `pnpm --filter @adnest/api knowledge:check`
lists Google facts due for re-checking (exits 1 when one is overdue);
`sandbox:check [-- --keep 300]` (loads `.env`: owner only). A local web build needs
placeholders:
`VITE_SUPABASE_URL=https://example.supabase.co VITE_SUPABASE_ANON_KEY=public-anon-placeholder VITE_API_URL=http://localhost:4000 pnpm build`

## How the code is organized

**API** (`apps/api/src`), routes → controllers → services → repositories.

- `app.ts`: `createApp(...)`, all I/O injected so tests replace it. The Shopify webhook route
  is mounted before the rate limiter and `express.json`; `/api/v1/zapier/` and
  `/api/v1/oauth/` skip the general limiter and have their own. The entitlement service is
  created here. Unversioned aliases into the v1 router: `/api/tiktok/*`,
  `/api/integrations/*`, `/api/meta/*`.
- `routes/index.ts`: all `/api/v1` routes and service wiring (including binding the Autopilot
  runner after the approval service). `repositories/types.ts`: interfaces; `supabase.ts`
  implements them.
- `__tests__/helpers.ts`: in-memory fake repositories and `createTestContext()` (options
  include `ai`, `sandboxes`, `tiktok`, `meta`; stores such as `approvals` (a Map), `aiRuns`,
  `auditEntries`, `campaignPlans`, `keywordStore`, `signalStore`, `subscriptions`,
  `usageEvents`, `metaGrants`). Test organizations start on Agency. **Every repository method
  added must also be added to the fakes.**
- `lib/`: `googleAds.ts`, `shopify.ts`, `tiktok.ts`, `meta.ts` (vendor clients, `fetch`
  injectable), `secretBox.ts` (AES-256-GCM), `orgScope.ts`, `errors.ts` (errors are always
  `{ "error": { "code", "message" } }`; throw these helpers, incl. `notEntitled` /
  `limitReached`, both 403; codes in shared `ERROR_CODES`), `profileCache.ts`, `imageType.ts`.
- `lib/email/`: contract (`types.ts`), Resend (`resend.ts`), `index.ts`; import only from
  `lib/email` (a comment says so; no test enforces it). `email/approvalSummary.ts` (pure)
  builds the approval email.
- `lib/ai/`: model providers. `client.ts` (`AiClient`, `AiError`, `modelFor`), `models.ts`
  (`selectModel`, `resolveModels`), `ollama.ts`, `anthropic.ts`, `openaiCompatible.ts`,
  `openrouter.ts`, `index.ts` (`createAiClientFromEnv`). **Import only from `lib/ai`; nothing
  outside imports a provider** (a test enforces it).
- `lib/sandbox/`: contract (`types.ts`), Daytona (`daytona.ts`, **the only file that imports
  `@daytona/sdk`**), `index.ts` (`createSandboxProviderFromEnv`). Import only from
  `lib/sandbox`; tests enforce it and that the web app never mentions Daytona.
- `ai/`: prompts and checks on answers: `suggestionPrompt.ts` (chat and review prompt,
  `knowledgeSignals`, `savedChatsBlock`), `suggestionPolicy.ts` (AI-only rules; calls the
  shared policy), `suggestionMetrics.ts` (every ratio the model sees is computed in code),
  `productSelection.ts`, `keywords.ts` (`keywordTextProblem`, `negativeBlocks`), `outcome.ts`
  (the reply after a request is written by code from what was really queued),
  `taskRouting.ts`, `proposalReview.ts`, `adConcepts.ts`, `adConceptPrompt.ts`,
  `campaignPlanPrompt.ts`, `adCopyRules.ts` (`textProblem`, `ownerLineCheck`,
  `personalKnowledgeProblem`).
- `knowledge/`: Google Ads knowledge (`entries.ts`), schema (`types.ts`), selection
  (`index.ts`: `selectKnowledge`, `overdueFacts`, `knowledgeForPrompt`).
- `policy/changePolicy.ts`: the one policy every change passes (also `createdByAdNest`,
  `adNestPlanFor`, `launchProblem`).
- `planning/` (pure): `searchPlan.ts`, `editPlan.ts`, `landingPage.ts`
  (`fallbackLandingPage`).
- `metrics/` (pure): `periods.ts`, `business.ts`, `productMapping.ts`, `attention.ts`,
  `funds.ts`, `aiUsage.ts`, `accountSignals.ts`, `accountAudit.ts`, `performance.ts`,
  `samplePerformance.ts`. `rules/` (pure): `stockAndContribution.ts`, `creativeSignals.ts`,
  `wastefulCampaigns.ts`. `landing/landingPage.ts` (pure): page checks, `renderPage`,
  `renderComparePage`, prompt.
- `entitlements/`: `plans.ts` (**the only place plan contents live**: capabilities, limits,
  taglines, display prices, `APPROVAL_CAPABILITIES`, `FEATURE_LIMITS`, `planRank`),
  `resolve.ts` (pure), `service.ts` (checks, route guards, metering, `describe`),
  `adminService.ts`, `catalog.ts` (`operatingMode`, `planCatalog`).
- `billing/`: `aiMetering.ts`, `aiContextRecording.ts` (also holds `AI_PROMPT_VERSION`),
  `adSpend.ts`, `planChanges.ts`, `overview.ts` (admin billing view).
- `autopilot/`: `policy.ts` (pure budget decision), `service.ts` (settings, runner),
  `writer.ts` (pure `chooseWork`), `writerService.ts`, `stack.ts` (`createWriterStack`: same
  wiring for API and worker), `caller.ts` (`WorkCaller`: a person or Autopilot).
- `zapier/`: `oauth.ts` (AdNest as OAuth server for Zapier), `tokens.ts`, `auth.ts`
  (`requireScope`, grant rate limiter), `normalize.ts` (inbound events), `outbound.ts`
  (triggers, pure), `summary.ts` (pure), `service.ts`.
- `services/`: `googleAds*.ts` pure helpers (`googleAdsKeywordData.ts`,
  `googleAdsAccountSignals.ts`, `googleAdsCampaignCreate.ts`); `googleAdsSyncService.ts` does
  the I/O; `connectTicket.ts`; `sandboxService.ts`; `approvalEmailService.ts`;
  `campaignRemoval.ts`; `launchReadiness.ts`; `tiktokConnectService.ts`,
  `tiktokAccountService.ts`; `metaService.ts`; and one service per feature below.
- `worker/`: `runner.ts` claims due `jobs` rows through `claim_jobs` (`for update skip
  locked`; a crashed worker's lock expires after 10 min), retries after 1, 5 and 30 min, gives
  up after 5 until the next regular run, schedules a job per connection every 5 min (a job not
  retrying and due more than one interval away moves to last sync + interval, so a shortened
  interval applies at once), daily removes sync history over 90 days (keeping each
  connection's latest run) and AI contexts past retention, and hourly sends due approval emails
  (only when email is configured). `jobs.ts`: `google_ads.sync` and `shopify.sync` (it builds
  its own approval service so Autopilot runs after the rules, then the writer). Runs as its own
  process (`src/worker.ts`) or inside the API with `RUN_WORKER_IN_API=true`. `src/deps.ts`
  builds the I/O for both; each connector exists only when its env settings are complete.

**Web** (`apps/web/src`): `lib/api.ts` (typed client, zod-validated responses),
`hooks/queries.ts` (all TanStack hooks; mutations call `refreshOrg`, which leaves the AI chat
and live campaign details alone unless named; `usePlanAllows`), `lib/plan.ts` (`usageColor`,
`usageLevel`), `lib/features.ts` (`FEATURE_LABELS`, `RESERVED_LABELS`), `pages/customer`,
`pages/admin`, `pages/public`, `pages/settings`, `components/`, `layouts/`
(`CustomerLayout`, `AdminLayout`, `PublicLayout`). Use `DataState` (`components/states.tsx`)
for loading / error / empty. Page titles via `hooks/usePageTitle.ts`; `<CardTitle>` is an h2
(`as="h1"` where the card is the page). Admin pages, public content pages and Settings load
on demand (`page()` in `routes.tsx`).

**Money** is integers in **micros** (1,000,000 = one unit), as Google uses.
`apps/web/src/lib/money.ts` converts typed amounts without floating point.

## Features and how they work

### Navigation and pages

- Customer rail (`layouts/CustomerLayout.tsx`): Overview, AdNest AI (owners; its icon is
  AdNest's logo), Campaigns, Activity, and the Settings gear. Admin: Organizations, Users,
  Audits, AI usage, Billing.
- **Campaigns** (`/app/campaigns`, page file still `AdsAndProductsPage.tsx`; 2026-12-03 and
  tabs 2026-12-04, the owner's requests): no tiles; two tabs with counts
  (`lib/campaignViews.ts`). "In Google Ads" opens first: the "Already in Google Ads" rows under
  "Running" and "Paused", each paged on its own; removed campaigns are not listed; every
  campaign is read (`useCampaignsBeyond` past the first 100). "Awaiting approval"
  (`?view=waiting`): the first two groups below, or "Nothing is awaiting approval". Links meant
  for approvals or plans (bell, attention and audit cards, Overview, AI chat's `PLANS_PATH`, the
  old `/app/approvals` address) open `?view=waiting`. Each row short and in plain words:
  - "Ready to approve": waiting requests (`WaitingApprovals` in
    `pages/customer/ApprovalLists.tsx`: numbered, description, reason, evidence, Approve /
    Reject for owners), then draft plans with nothing missing. A plan waiting for approval is
    shown inside its request's card (`PlanRow bare`), not twice.
  - "Needs attention before approving": draft plans with a blocker or warning, saying what to
    fix (`lib/planGroups.ts`, `planStanding`).
  - "Already in Google Ads": synced campaigns, plus created plans no sync has copied yet, each
    with a Delete button. `PlanRow` / `PlanDetails` (`CampaignPlansPanel.tsx`) keep a plan's
    jargon behind "View plan". `CampaignDetailsSheet.tsx` shows a campaign's live Google
    details.
- **No Approvals page** (2026-12-03, the owner's decision): `/app/approvals` redirects to
  `/app/campaigns` with its query (`OldApprovalsRedirect`), so the approval email's and
  Zapier's links (still `/app/approvals`) work. The decided list (`ApprovalHistory`) is
  Activity's "Approval history" tab (`/app/activity?view=approvals`).
- **The products list is not shown "for now"** (API, sync, `ProductsPage.tsx` and its tests
  kept); `/app/products` and `?view=products` open Campaigns; product attention and audit
  items link to Campaigns.
- **No Create page** (removed 2026-12-10, the owner's request; no redirect, `/app/create` is
  Not found; uncommitted). Landing pages are written and new campaigns planned from the AI
  chat; ad ideas have no page (the API stays: Autopilot writes them into the approval list;
  attention and audit "ideas" links open Campaigns). The plan form and the web's ad-draft hooks
  and client calls are gone.
- **Settings** (`/settings`, `pages/settings/`: `SettingsLayout` with `ShellHeader`, a section
  list from `md` up and a tab row on phones, the footer; sections in `sections.ts`, pages in
  `SettingsPages.tsx`). Your account: Profile, Appearance, Security. Organization (customers
  only; an admin opening one is sent to Profile): Organization & team, Connections
  (`CONNECTIONS_PATH`), Business, Autopilot (with the approval emails card). No Plan & usage
  section (removed 2026-12-10; `/settings/plan` falls through to Profile). `/app/connections`,
  `/app/settings`, `/admin/settings` redirect (`OldSettingsRedirect`: always Profile). The Overview shows `ConnectionsNote` while nothing is connected.
- **Connections** (`pages/customer/ConnectionsPage.tsx`): a card per provider in
  `CONNECTION_OPTIONS`; TikTok and Meta (`OPTIONAL_PROVIDERS`) show only when the server can
  connect them or one is connected. Outcomes come back as `?<provider>=<outcome>`. Provider
  logos in `components/BrandLogos.tsx` (see Decisions).
- Changing email asks Supabase to send its change emails and shows it waiting (refused without
  asking when the address is the current one); `AuthCallbackPage` shows Supabase's note after
  the first link. Changing the password sends a code when Supabase asks for reauthentication
  (`components/AccountCards.tsx`, `NewPasswordForm.tsx`). The account button
  (`components/AccountButtons.tsx`) opens `/settings/profile`.
- On phones a table (`components/ui/table.tsx`) shows each row as a card, cells labelled from
  the headings (`stack={false}` opts out). The team card lists owners first (bold), with name
  and email ("No name yet").
- **Public site** (`layouts/PublicLayout.tsx`, facts and footer links in `lib/site.ts`):
  landing page at `/` (visitors only; `VisitorsOnly` sends signed-in people to `/home`), About,
  Privacy, Terms, Contact (the footer's `SITE_LINKS`), the Data deletion page
  (`/data-deletion`; **not in the footer since `bb4611f`**, linked from the Privacy page), and
  `OAuthAuthorizePage` (Zapier consent). The landing page describes what is built, no plans or
  prices, plus "Coming later" for YouTube, TikTok and Instagram ads, marked Planned with no
  dates (2026-11-30); it names Meta Ads (read only) and Zapier (by invitation); managing Instagram ads is planned. Contact contact@adnesthub.com (`VITE_SUPPORT_EMAIL` overrides). `/pricing`
  redirects to `/`. `SITE_LINKS` keeps unused `visitorsOnly` support. Each policy has its own
  date (`PRIVACY_UPDATED` and `TERMS_UPDATED` December 10, 2026: plans and payment wording
  removed); a
  `ContentSection` can carry an `id` anchor (`/privacy#delete-your-data`). **The policies are
  Codex's drafts, never legally reviewed** (rewritten in `299a553`; Meta and data deletion
  added in `2adacd8`). The Privacy page promises deletion within 30 days of an emailed request
  and gives a Facebook menu path from memory: both unconfirmed with the owner.

### Syncs

- **Google Ads**, each part its own step (a part failing after the main copy is a failed run
  with a sentence; what was copied stays): campaigns; daily figures into `metrics_daily`
  (impressions, clicks, cost, conversions, value; 90 days first time, then 14);
  `shopping_performance_view` into `product_metrics_daily`; ad final URLs into
  `campaign_landing_pages`; ad groups, keywords and negatives (ad group and campaign level)
  into `google_ad_groups` / `google_keywords`; per-day keyword figures into
  `keyword_metrics_daily` and search terms into `search_term_metrics_daily` (30 days first, then
  14; only terms with a click or cost; ≤20,000 term rows a sync; older than 90 days removed);
  type, bidding, serving status and reasons into `google_campaign_states`; conversion actions
  (last conversion and tag-signal dates) into `google_conversion_actions`; open recommendations
  into `google_recommendations`; account status and account budget into
  `google_account_status`. The last four are read separately; one Google refuses is kept as it
  was and named, with Google's reason, in the sync history; the account queries never fail a
  sync. Reach and phone calls are not read.
- After every Google sync (button or worker): AdNest's rules, the ad-spend threshold check,
  Autopilot, then Autopilot's writer. Rules, Autopilot and the writer also run after a Shopify
  sync.
- **Shopify**: products (handle, plain-text description, `online_store_url`), variants (SKU,
  price, stock, unit cost), 60 days of orders with lines; no customer field is queried. Later
  syncs read orders changed since the newest stored one, and all 60 days again once a stored
  order has gone 7 days without a re-read. A 401/403 on a button sync answers 409
  `SHOPIFY_ACCESS_REFUSED`.
- Button or worker (default every 6 h: `GOOGLE_ADS_SYNC_INTERVAL_MINUTES` /
  `SHOPIFY_SYNC_INTERVAL_MINUTES`, 360). Every sync is a `sync_runs` row whose `error` shows on
  Connections. **Disconnecting Google Ads deletes the copied campaigns and with them their ad
  drafts, product links, figures, keywords, search terms and statuses; conversion actions and
  recommendations go with the connection.** One connection per provider per organization (a
  unique pair). TikTok and Meta have no sync jobs or runs.
- **Shopify webhooks** (`services/shopifyWebhooks.ts`, `POST /api/v1/webhooks/shopify`): raw
  body, base64 HMAC with the client secret, 401 when wrong. orders/create|updated bring the
  sync job forward to within 60 s (the worker must run); orders/delete removes the order;
  app/uninstalled marks the connection `error`; customers/\* acknowledged (no customer data
  stored); shop/redact deletes the store's data and connection unless reconnected. Stores are
  subscribed on connect and every sync when `WEBHOOK_PUBLIC_URL` (or an https `API_PUBLIC_URL`)
  is set; the three privacy webhooks are set in Shopify's Dev Dashboard.

### Other connections

- **TikTok ads** (`lib/tiktok.ts`, `services/tiktokConnectService.ts`,
  `tiktokAccountService.ts`; provider `tiktok_ads`; tables `tiktok_grants`,
  `tiktok_ad_accounts`). Owners link through TikTok's advertiser authorization page
  (`TIKTOK_APP_ID`, `TIKTOK_APP_SECRET`, `TIKTOK_AUTHORIZATION_URL`); the code becomes a
  long-term token stored encrypted in the connection. Routes `GET /tiktok/connect` (answers
  with TikTok's page; the web opens it), `GET /tiktok/status` (any member: permissions, expiry,
  each ad account's status, last sync, last error; never a token), `POST /tiktok/disconnect`;
  callback at `/api/tiktok/callback` (registered with TikTok) and
  `/connections/tiktok/callback`, returning to `/settings/connections?tiktok=<outcome>`.
  **Nothing is read from TikTok.**
- **Meta Ads, read only** (2026-12-04, the owner's request; `lib/meta.ts`,
  `services/metaService.ts`, `components/MetaConnection.tsx`, shared `schemas/meta.ts`;
  provider `meta_ads`; tables `meta_grants`, `meta_data_deletion_requests`). Card name "Meta
  Ads", button "Connect Meta Ads".
  - Connecting (owners): Facebook Login for Business (`config_id`, no `scope`); code → short
    token → long-lived token (~60 days; expiry stored). **Only `ads_read` is required**
    (2026-12-04; without it nothing is stored and the access is withdrawn at Meta;
    `ads_management` and `business_management` are not needed until Meta changes are built,
    and granting them too refuses nothing). `GET /me` for the app-scoped Meta user id (kept in
    `meta_grants.meta_user_id`); `/me/adaccounts`. The only active account is chosen
    automatically, else the owner picks (active accounts only, list read live only when asked);
    reconnecting keeps the choice while it is still active. Every token call carries
    `appsecret_proof`; paging follows cursors, never Meta's `next` address. Outcomes:
    connected, choose_account, denied, missing_permissions, no_accounts (access withdrawn),
    failed.
  - Routes (also under `/api/v1`): `GET /api/integrations/meta/connect|callback|status|accounts`,
    `POST …/select-account`, `DELETE …/disconnect` (withdraws access at Meta, deletes token and
    grant), `GET /api/meta/campaigns` and `/api/meta/insights` (live reads, any member; success
    sets `last_synced_at`; insights by preset or `since`/`until` within 37 months, `level`,
    `daily`). **POST/PATCH/DELETE `/api/meta/campaigns` answer 501.**
  - Errors: `meta_token_expired` (409; marks the connection `error`; also when the stored expiry
    passed, without calling Meta), `meta_permission_missing` (403, names the permission),
    `meta_account_unavailable` (409; a permission refusal with all permissions granted means the
    account was lost; also no account chosen), `rate_limited` (429), `meta_api_failed` (502).
  - Spend → micros; campaign budgets passed through as Meta's text (unit not confirmed). No plan
    check. Connecting, choosing an account and disconnecting are audited; reads are not. Meta
    data does not reach the AI.
  - **Data deletion callback**: `POST /api/meta/data-deletion` (also `/api/v1/…`; form body,
    10 kB) checks Meta's `signed_request` (`parseSignedRequest`: HMAC-SHA256 with the app secret,
    timing-safe), deletes every Meta connection that Meta user id made in any organization
    (`findByMetaUserId`), records a row (random confirmation code, times, count; no user id or
    organization) and answers `{ url, confirmation_code }` pointing at
    `<first CORS_ORIGIN>/data-deletion?code=…`. `GET /api/meta/data-deletion/:code` (public)
    gives the status; `pages/public/DataDeletionPage.tsx` shows it and the ways to delete data.
    Logged with the count only, not audited.
  - Env `META_APP_ID`, `META_APP_SECRET`, `META_LOGIN_CONFIG_ID`, `META_REDIRECT_URI` (https, or
    http on localhost, ending `/meta/callback`), `META_API_VERSION` (default v27.0). Redirects:
    `http://localhost:4000/api/integrations/meta/callback`,
    `https://api.adnesthub.com/api/integrations/meta/callback` (or `adnest-api.onrender.com`).
- **Zapier** (`zapier/`, `integrations/zapier/`, `components/ZapierCard.tsx` on Connections;
  tables `external_events`, `oauth_grants`, `oauth_authorization_codes`, `oauth_tokens`; the
  `api_keys` table from the first migration was replaced by OAuth and never deployed). It only
  reports: nothing in Zapier can approve, apply or change a campaign.
  - Connecting: OAuth 2.0 authorization code with refresh tokens; AdNest is the server for one
    client set by `ZAPIER_OAUTH_CLIENT_ID` / `_SECRET` / `_REDIRECT_URIS`. An owner allows it on
    `OAuthAuthorizePage`; `/api/v1/oauth/token` and revoke. Codes and tokens stored as SHA-256
    hashes; a code is used once (a second use ends the connection); a used refresh token works
    for a short grace time, later use ends the connection. Ended connections are kept.
  - Actions (`POST /api/v1/zapier/events`, scope `events:write`): lead, sale, conversion,
    revenue, expense, booking, customer, inventory. One row per sending tool and its id; the
    customer reference only as a salted hash; tied to a campaign only when the Google campaign
    id sent is the organization's (`attribution`: campaign / click_id / utm / none), never by
    guessing. Members read events without the hash or click id (`GET /org/zapier/events`).
  - Triggers (`GET /api/v1/zapier/triggers/:type`, `events:read`; worked out from what AdNest
    already recorded, at most 50): campaign created, paused or resumed, budget changed,
    performance alert, new recommendation waiting. `GET /zapier/me`.
  - The AI gets a 30-day summary of the events by type and currency (`summary.ts`; currencies
    never added together).
  - Owners: `GET /org/zapier`, `DELETE /org/zapier/grants/:id`, `DELETE /org/zapier`. Rate
    limit per grant (`ZAPIER_RATE_LIMIT_PER_MINUTE`).

### The owner's business

- **Business summary** (`GET /org/business`, Overview card): product sales, cost of goods
  (today's unit costs), Google spend, "estimated contribution" before and after ads (never
  "profit"), best sellers, stock running out within 14 days, products confirmed advertised with
  their own spend, every campaign-to-product link. Unknown is null with `unknown_because`,
  never 0; a failed store sync says the orders could not be read, not "no orders". The AI gets
  the same summary.
- **Business profile** (`/settings/business`; `GET`/`PUT /org/business-profile`;
  `services/businessProfileService.ts`; `business_profiles`): type, goal, industry, website,
  what they sell, customers, what counts as a result, locations, currency, monthly ad budget,
  order value, margin, lifetime value, seasonality, competitors. Members read, owners save
  (audited `business_profile.updated` with only the changed answers' names). Code works out
  order value and margin from the store (`storeFigures`) and lists only missing answers that
  would change the advice (`missingAnswers`). Nothing in it is specific to insurance or other
  regulated businesses.
- **Product mapping** (`services/productMappingService.ts`, after every sync,
  `product_mappings` with evidence). `confirmed`: a Google product id
  `shopify_<cc>_<productId>_<variantId>` whose product and variant are both this store's (the
  form is not in Shopify's docs, so both numbers must match), or exactly one store SKU.
  `likely`: an ad's final URL is `/products/<handle>`, or the id names the product with an
  unknown variant. `uncertain`: the campaign name contains the title. **Only confirmed links
  carry money.** Not read: Performance Max asset-group URLs, `shopping_product`.

### Overview

- **Attention card** (`GET /org/attention`, `AttentionCard`): "N things need your attention",
  most important first, each with a Review link: connection needs reconnecting (any provider,
  Meta included), then the funds items, last sync failed, sold out, changes waiting, running
  low, no conversions in 30 days (once for the account), a campaign with ≥20 clicks and no
  conversions over 7 complete days, `fresh_creative` (→ Campaigns). The ad-spend-over-plan item
  was removed (2026-12-10; still a `limit_events` row for admins). It does not yet leave out
  campaigns set up without conversion tracking.
- **Funds warnings** (`metrics/funds.ts`, pure, from `google_account_status`):
  `google_account_stopped` (SUSPENDED or CANCELED; CLOSED ignored because test accounts are
  CLOSED), `account_budget_used_up`, `account_budget_low` (≤7 days of last week's spend, or
  ≤10%, left), `ads_stopped_showing` (switched-on campaigns with ≥100 views on ≥5 of 7 days,
  then none for 2 complete days, figures synced today). Google reports no prepaid balance or
  declined payment, so it says what happened and "check Billing", never "out of funds".
- **Account audit** (`GET /org/audit`, `metrics/accountAudit.ts`, `services/auditService.ts`;
  Google Ads only; code only, not metered). Last 30 complete days. 16 kinds: tracking not set up
  / never recorded / silent 30+ days; campaign not serving or under review; spend without
  conversions (≥30 clicks); wasted search terms (≥3 clicks, no conversions); keywords without
  conversions (≥20 clicks); cost per conversion up ≥30% week on week (≥5 conversions each
  week); budget-limited good performers (opportunity); budgets over the monthly plan (daily ×
  30.4); products losing money after ads; ads for sold-out products; nothing running; figures
  over a day old; Google's recommendations. Spend checks need working tracking. Ranked
  high/medium/low then money; top 8 shown; a note under 100 clicks in 30 days. The AI gets the
  top 5. Campaigns without conversion tracking are not left out yet.
- **Graphs**: small charts in `components/charts.tsx` (`Sparkline`, `SegmentedBar`,
  `ChartLegend`; colours `--series-1..5` and `--series-other` in `index.css`, in that order;
  never write a chart colour in a component). Axis graphs use Recharts in
  `components/PerformanceGraphs.tsx`, **the only file that imports `recharts`**, always loaded
  with `lazy()` (126 kB gzipped). "Spend history" (`SpendHistoryCard`, six months) and
  "Campaign performance" (stacked by campaign; Spend / Clicks / Conversions; column or arrows
  choose the bucket) read `GET /org/performance?period=day|week|month` (GOOGLE_ADS_ANALYSIS; 30
  days, 12 weeks from Monday or 6 months, oldest first, the last still running; from
  `metrics_daily` only; `metrics/performance.ts`, `services/performanceService.ts`). Each
  campaign carries `created_by_adnest`; AdNest's conversions are shown apart. **Sample
  campaigns get made-up daily figures there only** (`metrics/samplePerformance.ts`, per
  request, never stored, flagged `includes_samples`; a test fails if anything but
  `performanceService.ts` reads them).
- **"What's new" pop-up** (`lib/releaseNotes.ts`, `components/WhatsNew.tsx`, in
  `RequireAuth`): once, every note in `RELEASE_NOTES` newer than the last one closed (newest
  first; notes dated on or before account creation skipped; `for` limits to customers or
  admins). Seen id in Supabase `user_metadata.whats_new_seen` (read fresh once per visit) with a
  `localStorage` copy. Newest note `2026-12-12-new-design` (uncommitted; it replaced `2026-12-10-zz-new-look`), then
  `2026-12-10-no-conversion-tracking`, `2026-12-10-landing-pages-in-ai`,
  `2026-12-10-ai-saved-chats` (committed in `4f4f96a`). Ids must sort as text, newest first (a
  test checks). There is no note for Meta.

### Approvals

- Any member proposes a budget change, pause/resume or campaign deletion; owners propose
  putting an ad draft live or creating a campaign plan; the AI proposes campaign and keyword
  changes; AdNest's rules propose budget cuts. Sources `person`, `ai`, `rule`. All proposals
  go into `approval_requests`, never a second queue. An owner approves or rejects, optionally
  with a note the AI reads; Autopilot may approve some. Lists carry `attempts` and
  `required_capabilities` (from `APPROVAL_CAPABILITIES`). History columns include "Decided by",
  "Mode" (Copilot, or Autopilot with its limit and change) and "In Google Ads"; a waiting
  request whose approval failed says why. `reason` and the `ai_review` note are shown.
- **Approval emails** (`services/approvalEmailService.ts`, `email/approvalSummary.ts`;
  `approval_email_settings`; `GET`/`PUT /org/approval-emails`, owners save, audited
  `approval_emails.updated`; card under Settings → Autopilot, every plan). On only with
  `RESEND_API_KEY` and `EMAIL_FROM` (both or neither, checked at start-up). Hourly, for
  organizations with waiting requests: one summary to the owners (not disabled, ≤50, one `to`
  list, so they see each other's addresses) when the setting is on (default with no row), a
  request is newer than the last email and 24 h have passed. `last_sent_at` is claimed before
  sending (conditional update, restored on failure); Resend gets an idempotency key per
  organization and day. HTML (escaped) and text, up to 10 requests, who proposed each, a button
  to `/app/approvals`, a switch-off link; no approve links. Links use the first `CORS_ORIGIN`.
  Includes requests Autopilot wrote; not changes it applied. Logged, not audited; addresses
  never logged.

### AI

- **AI chat** (`components/AiAssistant.tsx` on `/app/assistant`, `AssistantPage.tsx`, named
  AdNest AI; owners; members get no nav item and a note). "Get AI suggestions" reviews every
  campaign; a typed request goes through the same checks. AI changes: daily budget (±20%, only
  with ≥30 clicks in 14 days), pause, resume, remove (see Deleting campaigns); keyword pause,
  resume, bid (manual bidding only), add (exact/phrase, ≤5), add negative (≤5, never blocking an
  own keyword); ≤10 per request. After the AI
  queues changes, Autopilot runs in the background.
- **Saved chats** (2026-12-10, the owner's request; **uncommitted, migration
  `20270106000001_ai_saved_chats.sql` not applied**; tables `ai_saved_chats`, `ai_chat_state`;
  `repos.aiChat`). The chat page is rebuilt from `ai_runs` since the chat was last cleared.
  Owners: "Save context" (`POST /org/ai-chat/save`) copies the conversation (≤50 exchanges) into
  a saved chat and clears the chat; "Clear chat" (`POST /org/ai-chat/clear`) clears without
  saving; "Forget" (`DELETE /org/ai-chat/saved`) deletes every saved chat. Audited
  `ai.chat_saved`, `ai.chat_cleared`, `ai.saved_chats_deleted`. One chat per organization,
  shared by its owners. The AI gets the newest `AI_SAVED_CHATS_REMEMBERED` (5) with every
  request (`savedChatsBlock`); a failed read is logged and the request goes on. Members can read
  the rows (as with `ai_runs`). Kept until "Forget" or the organization is deleted.
- The model gets: the business summary and profile with its unknown answers; each campaign's
  Google status (type, bidding, serving status, `limited_by_budget`) and `removal_allowed`;
  tracking status; recommendations counted per kind with AdNest's concerns (budget
  recommendations checked against stock, money after ads, tracking and the 20% limit; amounts
  usually unknown); enabled budgets over a month against the monthly plan; the audit's top 5;
  up to 8 knowledge entries; the Zapier events summary; account totals day by day for two weeks
  (`google_ads_day_by_day`); keywords and search terms from the stored copy while under 24 h
  old, else live (`keywordContext`); at most 40 products (`MAX_PRODUCTS_SHOWN`), in this order:
  named in the owner's words (title or handle, ≥4 characters), advertised, best sellers,
  running out, then title; the saved chats. It is told unreadable store orders mean unknown,
  not zero, and that AdNest is connected to Google Ads only for ads (`OTHER_PLATFORM_RULES`).
  `AI_PROMPT_VERSION` is 7 (in `billing/aiContextRecording.ts`).
- **Requests the patterns recognise skip the chat model**:
  - New campaigns: `asksForNewCampaign(message, existingCampaigns)` in shared
    `schemas/campaignPlan.ts` (word patterns; not for other platforms, pause / resume words,
    questions, or a request naming an existing campaign of ≥4 characters) makes the web call
    `/org/campaign-plans/generate` with the words as the brief and show the plan in the chat
    with its buttons (not saved in the conversation). For a request the patterns miss, the
    model sets `asks_for_new_campaign`; when nothing was queued or rejected and
    `mentionsCreatingAds` agrees, the reply is code's hand-off text with
    `handoff: 'campaign_plan'`; otherwise code's note on how to ask.
  - Landing pages: see Creating.
- **Model roles** (`lib/ai/models.ts`, `ai/taskRouting.ts`): routine, complex, reviewer, each
  its own OpenRouter model (`OPENROUTER_MODEL_ROUTINE` / `_COMPLEX` / `_REVIEWER`, falling back
  to `OPENROUTER_MODEL`, then `openai/gpt-oss-120b`; checked and logged at start-up; same
  routing and privacy settings). Callers pass `task` to `generate` (`ROUTINE_ANALYSIS`
  default); other providers ignore it. Code decides: routine for chat questions, reviews of ≤10
  campaigns (`LARGE_ACCOUNT_CAMPAIGNS`), ad ideas, landing pages; complex for chat requests
  matching strategy patterns (strategy, build / restructure, bidding strategy, divide the
  budget, which products, across several campaigns, attribution, scaling against margin),
  reviews of >10 campaigns, campaign plans.
- **Reviewer** (`ai/proposalReview.ts`): high-risk AI proposals (`proposalRisk`,
  `RISK_THRESHOLDS`: pause or switch on a campaign, removal, budget or bid change ≥15%, a
  budget raise on <100 clicks in 14 days or without recording tracking) get one reviewer call
  per request for all of them; low and medium cost nothing extra. It gets only business
  constraints, proposals, evidence and 7-day figures, and answers AGREE / DISAGREE /
  INSUFFICIENT_DATA with risk, reason and `requiresHumanReview`; stored in
  `approval_requests.ai_review`. Unless it agrees and says no person is needed,
  `requires_human_review` is true; a failed or wrong-shaped answer is `UNAVAILABLE` and needs a
  person. **It never approves**; Autopilot refuses any request whose review needs a person; a
  failed call is never retried on another role. Card: "A second AI check agreed / disagreed /
  …; Autopilot will not apply it; you decide".
- Each call is an `ai_runs` row with `task_type`; the reviewer's purpose is `proposal_review`
  (not metered). The request's audit entry adds `task`, `reviewed`, `review_needs_person`.
- **AI context record** (`billing/aiContextRecording.ts`; `ai_contexts`,
  `ai_context_opt_outs`; 2026-11-30). With `AI_CONTEXT_RECORDING=true` (default false), every
  AI call's system prompt, built message and raw answer are saved, one row per `ai_runs` row,
  with `AI_PROMPT_VERSION` (raise it when prompts or the data layout change). Services pass
  `context` to `record`; `recordingAiRuns` (wrapping `meteredAiRuns`) writes it. The chat picks
  its run id first, so each AI proposal carries `approval_requests.ai_run_id` (no foreign key;
  not in the web schema). A failed opt-out check counts as opted out; a failed write is logged,
  never fails the call. Kept `AI_CONTEXT_RETENTION_DAYS` (395); deleted with the organization.
  Admins opt one organization out (Admin → Organizations → Plan;
  `GET`/`PUT /admin/organizations/:id/ai-context-recording`, audited
  `ai_context_recording.updated`). **Off until the Privacy page and terms are changed; never
  run with recording on.** Outcome measurement (figures 7/14/30 days after a change) is not
  built.
- **Knowledge** (`knowledge/`): `google_fact` (paraphrased from `support.google.com` /
  `developers.google.com` only, with source, read and checked dates, re-check period) and
  `adnest_strategy` (how AdNest advises; never a limit), never mixed. 18 facts read 2026-11-28
  (match types, negatives, search terms report, Quality Score, bid strategies, budgets,
  conversion measurement, locations, campaign types, Performance Max, Shopping, Demand Gen, RSA
  limits) and 11 strategies. Up to 8 per request, picked by code from the owner's words and
  account signals; prompts say to state facts as facts, AdNest's approach as a recommendation,
  "not certain" otherwise. Not added because not verified: recommendations / optimization
  score, bid-strategy learning-period length, Search negative-list limits.

### AdNest's rules

- **Budget rules** (`services/ruleProposalService.ts`, after every sync; they only propose):
  `stock` (≥50% of a campaign's last-7-day product spend on products sold out or ≤7 days of
  stock) and `contribution` (≥$20-equivalent product spend over 30 days, ≥50% on products
  losing money after ads). Confirmed links only; always the largest cut allowed (20%, whole
  cents); a rejected rule proposal mutes that campaign for 7 days. Not audited; not reviewed by
  the reviewer.
- **Fresh creative** (`rules/creativeSignals.ts`): a running campaign whose CTR fell ≥20% and
  ≥0.2 points (last 7 complete days vs the 7 before, ≥1,000 views each week) is suggested for
  fresh ad ideas (attention card). Margin from confirmed links: negative → no suggestion, none
  → "not known". Not while the campaign has ideas from the last 14 days. Suggests only.

### Creating

- **Ad copy rules** (`ai/adCopyRules.ts`, shared by ad ideas, landing pages, plans): Google's
  limits (3–15 headlines × 30, 2–4 descriptions × 90, paths 15, double-width counts 2) and
  formatting (emoji, repeated punctuation, phone numbers, web addresses, "!" in a headline);
  **no line implying knowledge of the reader's age, health, money or insurance situation**
  (`personalKnowledgeProblem`, 2026-12-10: "Are you over 65?", "Struggling with debt?", "your
  diagnosis", "you're uninsured"; word patterns; refused for the AI and owners alike, and again
  on approval in `rsaProblem`; AdNest's own rule, after Google's personalized advertising
  policy, which was not re-read for it). AdNest's fact rules: no unverifiable claims (best, #1,
  guarantee, award, official, top-rated, trusted, top/high quality, shipping and delivery
  promises, deal, sale, discount, % off, great price/value, bargain, clearance), no shipping or
  delivery wording unless the business's facts mention it, one "!" per ad, no repeated words in
  a line (`SMALL_WORDS` exempt), **no number or capitalised word not in AdNest's facts**.
  Look-alike characters become plain ones (`cleanAdText` / `cleanAd`) on plan edits and when a
  request's copy is built. AI lines that fail are dropped, never rewritten. For an owner's own
  lines (`ownerLineCheck`) Google's rules and the personal-knowledge rule block; the fact rules
  only warn.
- **Ad ideas** (API only, no page; `services/adDraftService.ts`; `ad_drafts`; written by
  Autopilot). Code picks up to three concepts from a library of eight (fact-backed only when
  the fact exists; no urgency or scarcity; the campaign's recent ones left out); the model
  writes one RSA per concept. A campaign with no ad group is refused first (409 `NO_AD_GROUP`).
  Final URL: a page the campaign's ads already use, else `fallbackLandingPage` (product page,
  built store address, profile website, store home page), else refused ("add your website").
  `POST /org/ad-drafts/:id/propose` queues `ad.create_rsa` with a copy (draft → `proposed`);
  approving runs `googleAdsSync.pushAdCreate` (ad group must still be in the campaign; an
  identical ad already there is recorded, nothing sent; dry run; create **PAUSED**; read-back
  must find it paused); the draft becomes `live` with its resource name. Rejecting returns it to
  draft; `adProblem` rechecks on approval; only drafts can be discarded.
- **Landing pages** (asked for in the AI chat since 2026-12-10, uncommitted:
  `asksForLandingPage` and `productsNamedIn` in shared `schemas/landingPages.ts` send "make a
  landing page for <product>" to `/org/landing-pages/generate` (the words as the note) without
  the chat model; no product or several named → a product picker in the chat; saved drafts
  appear in the thread grouped per request; `components/LandingPageChat.tsx`,
  `LandingPageCard.tsx`, `ChatParts.tsx`; the chat prompt tells the model how to ask;
  `services/landingPageService.ts`, `landing/landingPage.ts`; `landing_page_drafts`). The AI
  writes two variants for a product as structured text (headline, subheadline, 3–6 points, ≤3
  sections, button), mostly from the product description. `checkPage` applies `textProblem`
  (without the repeated-word rule) and drops bad pieces. AdNest builds the HTML (`renderPage`),
  escaping everything (no script, no external resources; the button links only to an http(s)
  product page); the web shows it in `<iframe sandbox="">`. Button target: Shopify's
  `online_store_url`, else `https://<shop>.myshopify.com/products/<handle>` with
  `target_url_built: true` said under the preview. **Never published to the store** (needs
  write scopes and the owner's permission; not built). Needs LANDING_PAGE_BUILDER; metered
  before the AI runs.
  - **Sandbox preview** (`POST /org/landing-pages/:id/preview`, owners, LANDING_PAGE_BUILDER,
    not metered, not audited; the list's `sandbox_preview` shows "Preview in a sandbox" only
    when configured). Served from Daytona for 10 minutes (capped by sandbox lifetime) with the
    product's other drafts (≤4), each at `/p/<id>/`, and `renderComparePage` at the root.
    Returns `preview_url`, `compare_url` (null with one draft), `variants`, `expires_at`. A new
    preview replaces the organization's previous sandbox. Failure: 409 "The preview could not
    be prepared. Try again in a minute." (details in the log). Compare frames use
    `sandbox="allow-same-origin"` (no scripts, forms, pop-ups or top navigation): with
    `sandbox=""` they get no cookie and Daytona serves its warning page (seen 2026-11-30). The
    card tells owners to press "I Understand, Continue" without naming Daytona.
- **Campaign plans** (generated from the AI chat; `services/campaignPlanService.ts`,
  `planning/`, `ai/campaignPlanPrompt.ts`; `campaign_plans`, the plan stored as JSON;
  `/org/campaign-plans` list, `/generate`, `/:id` PUT, `/:id/propose`, `/:id/discard`). Search
  only; a brief (optionally for one product); complex model.
  - **Code decides**: daily budget (what is left of the monthly budget after switched-on
    campaigns, over 30.4 days; none when unknown or used up); bidding (Maximize clicks until
    tracking records; Maximize conversions under 30 conversions in 30 days; Target CPA at the
    account's own cost from 30); locations (profile); Google Search only (no partners, no
    Display); the landing page (product page, profile website, store home, or a page the ads
    use; never the AI's); English; launch checklist, confidence and risk.
  - **The AI writes** only the name, 2–5 ad groups (exact/phrase keywords, negatives, one RSA
    each) and a summary, from real product titles. Code reads `[exact]` / `"phrase"` as the
    match type, drops odd or duplicate keywords and blocking negatives, checks every ad line,
    and stores nothing when no group survives (failed run `no_ad_groups`, not charged). Dropped
    parts go in `ai_runs.skipped`. The prompt lists the numbers and capitalised words allowed
    (`ad_text_limits`).
  - **Completion pass**: when a group has no ad, <6 headlines or <3 keywords (`planGaps`), one
    second AI call (its own `ai_runs` row) fills gaps through the same checks
    (`applyPlanRepair`); a failed answer leaves the plan as checked.
  - **Proposed at once** when ready (Google Ads connected, budget, locations, landing page, an
    ad in every group, no warnings) on a plan that allows creating campaigns; otherwise, or when
    proposing fails (logged), it stays a draft.
  - **Editing** (owners; drafts and proposed plans, whose waiting request is rejected with "The
    plan was changed." and the plan returns to draft; `pages/customer/PlanEditor.tsx`,
    `planning/editPlan.ts`): Google's limits, keyword rules, duplicates, blocking negatives and
    bidding against the evidence (conversion bidding needs recording tracking; a target needs
    ≥15 conversions in 30 days) refuse; fact rules and a budget over plan only warn ("Worth
    checking before launch"). The AI's original is kept in `original_plan`. Audited
    `campaign_plan.generated` / `.edited` (with `conversion_tracking_enabled` and `objective`) /
    `.discarded`. Discard (`DiscardPlanButton`, confirmed) for drafts and proposed plans; a
    created plan refuses (409).
  - **No conversion tracking** (2026-12-10, the owner's request and answers; uncommitted;
    tests only). In the editor, "Conversion tracking": "Conversion tracking enabled" or "No
    conversion tracking", then "What the campaign is for" (`NO_TRACKING_OBJECTIVES`): Traffic →
    Maximize clicks, Awareness → Target impression share (`OBJECTIVE_BIDDING`; code sets the
    strategy from the objective; `AWARENESS_TARGET`: top of the page in 50% of searches,
    AdNest's default) with "Highest amount to pay for a click" (`cpc_bid_ceiling_micros`;
    required by Google; whole cents, ≤ the daily budget). The plan stores
    `conversion_tracking_enabled: false` and `objective`; **absent means on**
    (`conversionTrackingOn`), so older plans and every plan AdNest or Autopilot writes keep
    tracking; only an owner's edit turns it off, and an edit that leaves it out keeps the
    plan's choice. Without tracking nothing about conversions is required or sent (no
    conversion action, tag or id); the launch checklist shows "Conversion tracking: not used";
    confidence and risk no longer count missing tracking. Target impression share with tracking
    on is refused. The `campaign.create` request carries `conversion_tracking_enabled: false`;
    `campaignCreateProblem` refuses conversion bidding on it. An Awareness plan without a
    ceiling cannot be proposed (`planStanding` lists it). Google Ads only: Meta and TikTok
    objectives, a Calls objective, reach and call figures, and insurance compliance fields were
    asked for and deliberately not built (the owner's answers, 2026-12-10).
  - **Creating, paused** ("Create in Google Ads (paused)" → `campaign.create`; plan `draft` →
    `proposed` → `created`, or back on rejection). Places looked up in Google (read only;
    unknown → refused); the request carries Google location ids, English
    (`languageConstants/1000`) and the EU political advertising declaration (stated in the
    reason). Approving runs `googleAdsSync.pushCampaignCreate`: a matching same-named campaign
    is recorded (nothing sent), anyone else's refuses; dry run; one all-or-nothing
    `googleAds:mutate` with temporary ids (own budget, campaign PAUSED, Search only, locations,
    language, negatives, enabled ad groups and ads inside the paused campaign, keywords);
    read-back of everything. Bidding fields: `targetSpend`, `maximizeConversions` (with
    `targetCpaMicros`), or `targetImpressionShare` (`TOP_OF_PAGE`, `locationFractionMicros`,
    `cpcBidCeilingMicros`).
  - **Launching**: once the next sync copied it, "Launch campaign" queues a
    `campaign.set_status` → enabled request (live read, dry run, read-back). `launchProblem` /
    `adNestPlanFor` (`policy/changePolicy.ts`) and `services/launchReadiness.ts`: switching on
    a campaign AdNest created needs `recording` tracking (a conversion in 30 days), checked when
    proposed and on approval, **unless its plan was set up without conversion tracking**
    (`trackingRequired` false; the owner's choice, 2026-12-10). Owners' own campaigns are not
    affected. The list carries `launch` (campaign, status, blocked reason, waiting request).
  - **Reporting**: `GET /org/campaigns/:id/details` adds `conversion_tracking_enabled: false`
    for a campaign AdNest created without tracking
    (`campaignPlans.conversionTrackingFor`); the details sheet then shows impressions, clicks,
    click rate, cost per click and spend, hides the conversion figures, and says reach and calls
    are not read.

### Deleting campaigns

(2026-12-03, the owner's request and answers; kind `campaign.remove`, `proposed: { remove:
true }`; `rules/wastefulCampaigns.ts`, `services/campaignRemoval.ts`;
`autopilot_removal_settings`.) Removing in Google Ads is permanent.

- **By hand**: Delete on every "Already in Google Ads" row (`DeleteCampaignButton`, confirmed);
  any member asks (`POST /org/approvals`), it waits under "Ready to approve", an owner approves
  (the owner chose queueing over deleting at once). No waste rule for a person. A sample
  campaign is only marked removed.
- **Waste rule** (`judgeWaste`, pure, `WASTE_RULE`): Google Ads campaign, running, figures
  <24 h old, tracking `recording`, a stored day before the window, and over 30 complete days
  ≥100 clicks, cost > 0, no conversions and no conversion value. `removalStandings` adds the
  owner's setting, and **never picks an AdNest campaign set up without conversion tracking**;
  used by the chat, the policy and Autopilot.
- **The chat**: action `remove`; each campaign carries `removal_allowed` /
  `why_removal_not_allowed`; code refuses any campaign the rule did not pick (`checkProposal`'s
  `removal`); evidence is the rule's figures; always high risk (`campaign_removal`), so the
  reviewer runs.
- **Autopilot** (Settings → AdNest Control, "Campaign removal: always ask"; `removal` on `PUT
  /org/autopilot`): `remove_wasteful_campaigns` (off by default) now means **AdNest may propose**
  a removal, `only_adnest_campaigns` (on by default; also limits the chat). With it on and
  Autopilot on, the runner proposes one deletion (source `rule`, the costliest candidate; none
  while one of its removals waits, none for 7 days after an owner rejected that campaign's).
  **Autopilot never approves a removal** (2026-12-15, the owner's decision): `autopilotDecision`
  refuses every `campaign.remove`, and `approveAutomatically` refuses it again. Old rows may
  still carry `autopilot: { action: 'remove', … }` (`AutopilotRecord` stays a union to read
  them). On plans without Autopilot the card shows no form.
- **Applying**: live status read (already removed → recorded), dry run, `campaigns:mutate`
  with `{ remove: <resource name> }`, read back as REMOVED; AdNest's copy becomes `removed` and
  the next sync drops it. Needs GOOGLE_ADS_WRITE.

### Plans and entitlements

- `entitlements/`; tables `organization_subscriptions`, `entitlement_overrides`. Plans are sets
  of 22 capabilities and 7 limits (`maxGoogleAdsAccounts`, `maxShopifyStores`,
  `maxMonthlyAdSpend` in USD micros, `maxAIUsage`, `maxCreativeGenerations`,
  `maxLandingPageBuilds`, `maxTeamMembers`; null = no limit). Limits as accounts / stores /
  spend / AI / idea batches / landing pages / team members:
  - Starter (AI advisor, campaign planning, analysis, Shopify summary, recommendations, ad
    ideas): 1 / 1 / $5k / 200 / 10 / 0 / 2. The 10 idea batches were Codex's default
    (2026-11-29), unconfirmed by the owner.
  - Growth (+ applying changes (GOOGLE_ADS_WRITE), campaign creation, keyword adds and
    negatives): 2 / 2 / $25k / 1,000 / 100 / 0 / 5.
  - Pro (+ Autopilot, landing pages): 5 / 5 / $100k / 5,000 / 500 / 100 / 10.
  - Agency (+ reserved team / portfolio / bulk / API capabilities, which exist only as names):
    25 / 25 / custom (admin override) / 25,000 / 2,500 / 500 / 50.
  - Subscription row: plan, status (trialing / active / past_due → applies; canceled → until
    the period ends; suspended → nothing, overrides included), period, optional scheduled
    change. No row → **Agency** (`DEFAULT_PLAN`, "for now", the owner, 2026-12-10; was
    Starter); the plans migration put existing organizations on Pro (their rows stay). **Set by
    an admin only** (`subscription_changes.source` `admin`); Shopify's own billing is not built.
    Overrides: grant / revoke a capability or set a limit, optionally dated; revoke beats grant,
    newest limit wins.
  - Checks (`service.ts`): `requireCapabilities`, guards `can(...)`, `quota(...)` (accounts,
    stores, team members, counted when adding; reconnecting the same provider always allowed)
    and `meter(feature)`. Approving checks `APPROVAL_CAPABILITIES[kind]` then, so a change
    queued before a downgrade cannot be applied after it. Cached 5 s per organization; an admin
    change through this process drops it at once; dates judged on every call. A test fails if
    code outside `entitlements/` names a plan or compares `plan_id ===`. No limit counts TikTok
    or Meta connections.
  - `GET /org/entitlements` (any member): plan, status, capabilities, limits, usage this period
    (subscription period, else the UTC month), `over_limit` (nothing removed, adding refused),
    `ad_spend` (account currency; `over_plan` null outside USD), `usage_by_feature`, `mode`.
  - Admin (`/admin/organizations/:id/entitlements|subscription|entitlement-overrides`;
    `pages/admin/OrganizationPlanPage.tsx`): what applies, the subscription form (midnight UTC)
    and exceptions. Audited (`subscription.updated`, `entitlement_override.added|removed`;
    reason left out of the audit log).
  - The ad-spend limit is reported, never enforced (no currency conversion).
- **Customers are not shown plans, prices, payments, upgrades or usage meters** (2026-12-10,
  the owner's request: "remove all mentions of monetization on the frontend"). Where a feature
  is not allowed, `NotAvailableNote` says "Not available for your organization." (no plan, no
  link); `AccountLimitNotice` shows only "N of M" and that nothing more can be added. API
  refusals name the feature or the limit, never a plan ("Your organization does not have access
  to …", "Your organization can use N …", "Your organization's access is paused"). The Terms
  section is "What your organization can use"; Activity labels `subscription.updated` "Features
  changed by AdNest". Admin pages (Billing, the organization Plan page) are unchanged. Public
  `GET /api/v1/plans` stays in the API (the web no longer calls it). Entitlements cached 60 s in
  the web.
- **Online billing removed** (2026-12-03, the owner's request, for Shopify's app review): no
  Stripe code, routes, webhook, buttons or settings; migration
  `20270103000001_remove_online_billing.sql` dropped `stripe_customers`, `billing_events` and
  `subscription_changes.billing_event_id`. Kept: audit actions `billing.checkout_started` /
  `billing.portal_opened` and their Activity labels (append-only log); "Stripe" as sample data
  in Zapier tests.
- **Usage metering** (`usage_events`, function `reserve_usage`; `meter` / `reserve`).
  Features (`USAGE_FEATURES`): ai_question, ai_analysis, campaign_plan_generation,
  creative_generation, landing_page_generation; limits per feature in `FEATURE_LIMITS` (every
  AI feature counts toward `maxAIUsage`). The guard reserves under a per-organization advisory
  lock (counted + live reservations since period start), counts on 2xx and releases on an error
  or dropped connection; a reservation expires after 15 min. So validation refusals, provider
  failures and fully dropped answers are not charged. `units` allows credits later. Refused
  attempts and ad spend over the plan (once a period, after each Google sync, never pausing
  anything) are `limit_events` rows.
- **Every AI call is an `ai_runs` row**: purpose, model that answered, tokens, `task_type`,
  status, failure, `duration_ms`, provider and feature (`billing/aiMetering.ts`),
  `estimated_cost_micros` (OpenRouter's `usage.cost`, credits at $1, else `AI_PRICES`, else
  null). Customers cannot select cost or task type. `ai_runs.insert` still saves without
  `task_type` when the column is missing.
- **Modes** (`operatingMode`): Advisor without GOOGLE_ADS_WRITE (Reject shown; Approve replaced
  by "Recommendation only on your plan" and one upgrade note; the API refuses approval),
  Copilot with it, Autopilot with AUTOPILOT too.

### Autopilot

(`autopilot/`; `autopilot_settings`, `autopilot_writing_settings`; `GET`/`PUT
/org/autopilot`; Settings → Autopilot card. Off by default.)

- **Budget changes**: only `campaign.set_daily_budget` from ai/rule, within the owner's
  decrease / increase limits (1–20%, never past the policy), increases only under the owner's
  daily spend ceiling (required for increases), figures <24 h old, budget unchanged since the
  proposal, one automatic change per campaign per day, never a request whose `ai_review` needs
  a person. Runs after rule proposals and after the AI queues changes, through
  `approvals.approveAutomatically`, the same path as an owner's approval. Recorded with
  `decided_mode: 'autopilot'` and `autopilot` (limit, change, ceiling).
- **Deletions**: see Deleting campaigns.
- **Writing** ("Write for me"; three switches, **on by default once Autopilot is on**, 2026-12-12, the owner's request: an ad and a campaign should always be waiting; a saved row keeps its choices). Writes and proposes; **never
  approves or applies what it wrote**. At most one piece per run (`chooseWork`), in order:
  `write_ad_ideas` (the running campaign whose click rate fell most; ad group: the only one or
  the one with most keyword views; none → nothing; the first surviving draft is proposed),
  `write_campaign_plans` (the top best seller not advertised: sold units, no product link, no
  stock alert, not losing money, no plan in 30 days; proposed only when ready and allowed),
  `write_followup_ads` (a second ad for a switched-on AdNest campaign with figures back ≥14
  days, ≥200 views in 14 days, no ideas in 14 days); then fallbacks: any running Search campaign
  without ideas in 14 days, any active in-stock product no campaign advertises
  (`unadvertisedProducts`), or the profile's offering when nothing runs (once in 30 days). An
  Autopilot plan left a draft counts as waiting unless its request was rejected. Nothing is written when Autopilot is off
  or not in the plan, Google Ads is not connected, figures are >24 h old, an earlier Autopilot
  request of that kind still waits, or the weekly cap is reached (rolling 7 days:
  `max_idea_batches_per_week` 7, 1–14; `max_plans_per_week` 7, 1–7). Runs after the rules and
  budget Autopilot on both syncs (awaited in the worker, background after the Sync button), not
  after the chat. No author (`created_by` null; `source: 'ai'`, `requested_by` null; "Written
  by Autopilot"), not audited, metered like an owner's (`reserveFor`; an idea batch counts only
  if a draft survived). After a failure the organization is skipped 24 h (per process). A
  failed read of the writing settings writes nothing.
- Turning on needs the plan (403); turning off always works; a revoke or downgrade stops it at
  once (settings kept). Saving the writing switches has no plan check (the writer checks).
  Owner changes audited (`autopilot.updated`); automatic changes logged, not audited, not
  emailed.

### Sandboxes (Daytona)

(`lib/sandbox/`, `services/sandboxService.ts`, `apps/api/scripts/sandbox-check.ts`.) Temporary
isolated machines for serving or running generated code, never for AI calls, API calls,
queries or business logic. Landing page previews are the only product use.

- On with `DAYTONA_API_KEY` (`DAYTONA_TARGET` optional; `SANDBOX_MAX_MINUTES` 5–120, default
  15). Created private, `ephemeral`, `autoStopInterval` and `ttlMinutes` at the maximum, so
  Daytona deletes each even if AdNest dies; labels `{ app: 'adnest', purpose }`.
- Deleted after the work, on failure or timeout, when a hold ends, and on shutdown; a creation
  finishing after AdNest gave up is deleted at once. ≤2 at once per process (429 beyond), 3 min
  per piece of work, 90 s to create. Logged, not audited. Errors never contain the API key (a
  test checks). Preview links carry an access token and are never logged.
- `previewSite({ purpose, scope, files, expect, keepSeconds })`: checks file names (relative,
  no `..`), needs `index.html`, replaces the scope's held preview, runs `python3 --version`,
  writes under `<workdir>/adnest-preview`, starts `python3 -m http.server 8080`, gets a signed
  URL, fetches it with `X-Daytona-Skip-Preview-Warning: true` and checks the expected text,
  then deletes or holds. `withSandbox(purpose, work)` is the general block.
- Admin test: `POST /admin/sandbox/preview-check` {`keep_seconds` ≤ 600}; same as
  `sandbox:check`.
- SDK 2.x wants Node ≥ 22.15; this PC has 22.13 (loads; engine warnings only); the Docker image
  uses the newest Node 22. `allowBuilds: protobufjs: false` in `pnpm-workspace.yaml` (2.4.0 was
  too new for pnpm).

### Admin and account

- **Admin**: organizations ("Plan"; "Remove samples": `DELETE
  /admin/organizations/:id/sample-campaigns` deletes sample campaigns and their approval
  requests, audited `campaigns.sample_removed`); users (change role, disable (bans in auth),
  **Delete**: `DELETE /admin/users/:id` deletes the auth user, the profile by cascade and the
  picture, drops the cache entry; audited `user.deleted` with only the role; organization and
  history kept; refused for oneself and for the only owner of an organization with others);
  "Load samples"; **AI usage** (`GET /admin/ai-usage?days=7|30|90`: runs, failures and reasons,
  tokens, response times, by model, top organizations, approval rates of AI and rule proposals;
  no cost, no task type); **Billing** (`GET /admin/billing`: subscriptions by plan, plan
  changes, usage by feature, estimated AI cost by model and organization, failure kinds, limit
  events); **Shopify stores** (`GET /admin/shopify-stores`; `shopify_store_log`, admin-only,
  "for future uses", 2026-11-30): one row per organization and store once Shopify confirms it
  (first / last connected, times, by whom, disconnected, status); kept after disconnecting,
  deleted with the organization and by shop/redact unless reconnected; a failed write never
  fails connecting; the Privacy page says so. The "Audit log" page is named **Audits**;
  "Logged events" and "Stores connected" cards switch one table (`?view=stores`).
- **Profile pictures**: `profiles.avatar_path` (`<user id>/<random id>.<png|jpg|webp>`, check
  constraint), public-read bucket `avatars` (1 MB, PNG/JPEG/WebP; no policies, only the service
  role writes, nobody lists). The web crops the middle square to 256 px WebP (`lib/avatar.ts`,
  drops metadata); `PUT /me/avatar` takes the raw file (`express.raw`, 1 MB), reads the type
  from the bytes (`lib/imageType.ts`), stores under a new random path through
  `repos.profiles.update`, removes the old file, audits `user.avatar_updated`; `DELETE
  /me/avatar` audits `user.avatar_removed`. Storage is `repos.avatarFiles`.
- **Auth emails**: templates for confirmation, invite, magic link, email change, recovery and
  reauthentication in `supabase/templates/` (local stack); hosted copies pasted into the
  Supabase dashboard. Commit `a944d32` says SMTP was added; the hosted SMTP setting cannot be
  checked from the repo (unchecked).
- **Budget**: no page (removed); API and table remain, unused.
- **Ad reports (Meta, TikTok CSV uploads): removed** (2026-12-01, ahead of real API
  connections; migration `20261227000001_remove_ad_reports.sql`). Kept: audit actions
  `ad_report.uploaded` / `.removed` and labels.
- **Logging**: quiet by default; `LOG_LEVEL=debug` shows successful requests. AI calls go to
  `ai_runs`, not the log. Sandbox steps logged at info.

## Security model (do not weaken)

- **Roles.** Platform: `customer` or `admin`. Organization: `owner` or `member`. Admins have no
  organization and are refused by every `/org` route.
- **Tenant isolation.** The organization always comes from the caller's profile
  (`requireOrganizationId` / `requireOrgOwner`), never the request. Another organization's row
  is reported exactly like a missing one (404).
- **Owners only:** decide approvals, rename the organization, manage members, connect / sync /
  disconnect (TikTok, Meta and Zapier included; allowing Zapier; listing and choosing Meta ad
  accounts), ask the AI, save / clear / forget AI chats, save the business profile, write,
  propose or discard ad ideas, write, discard or preview landing pages, write, edit, propose or
  discard plans, save Autopilot and approval-email settings.
- **Plans are decided in the API only.** Nothing the web sends about a plan, status, allowance
  or feature is trusted; frontend gating only chooses what to show. Every protected action
  checks capabilities or limits server-side; approval re-checks.
- **Every write by a person is audit-logged** (`audit_log`, append-only). New actions go in
  `AUDIT_ACTIONS` (`packages/shared/src/schemas/audit.ts`) with a label in
  `pages/customer/ActivityPage.tsx`. Automatic work (syncs, rules, webhooks, Meta data deletion
  requests, Autopilot and what it writes, approval emails) is logged, not audited. Sandbox
  previews are logged only.
- **RLS** is the second layer: signed-in users only `SELECT` their own organization's rows;
  all writes go through the API with the service role. New tables: revoke all, grant select,
  enable RLS, one select policy. Admin-only tables get no grant: `entitlement_overrides`,
  `usage_events`, `subscription_changes`, `limit_events`, `shopify_store_log`, `ai_contexts`,
  `ai_context_opt_outs`, `oauth_grants`, `oauth_authorization_codes`, `oauth_tokens`,
  `meta_data_deletion_requests`. `reserve_usage` is executable by the service role only. Column
  grants: `ai_runs` without `estimated_cost_micros` / `task_type`; `external_events` without
  the customer hash, click id and key; `meta_grants` without `meta_user_id` (migration
  `20270105000001_meta_grant_columns.sql`, applied; a new `meta_grants` column needs its own
  grant).
- **The sign-in check remembers a profile for 5 s** (`lib/profileCache.ts`; the owner's
  choice). **Any new way of changing a profile must go through `repos.profiles.update`**
  (deleting a user drops the cache entry itself).
- **Connection credentials** (Google, Shopify, TikTok and Meta tokens) are encrypted before
  storage; signed-in users cannot select `connections.credentials_encrypted`; new
  `connections` columns need their own column grant. Zapier codes and tokens are stored only as
  SHA-256 hashes.
- **The AI proposes; code decides.** One prompt, JSON back, no tools, never an organization
  id or secret. Campaign names, product titles and descriptions, keywords, search terms,
  profile text, briefs, notes, saved chats and Zapier event text are untrusted. Every limit is
  enforced in code. Money, bidding and targeting in a plan are decided by code. The model never
  writes HTML. Which model answers is decided by code. The Autopilot decision is pure code; the
  model's words never reach it. What Autopilot writes waits in the approval list; Autopilot
  never approves it. The reviewer can only add a reason to wait.
- **Zapier only reports**: it cannot approve, apply or change anything; events are tied to a
  campaign only by an id that is the organization's own.
- **Nothing changes Meta campaigns**: the write routes answer 501 until Meta changes go
  through the approval list.
- **Sandboxes never get credentials** (no Google, Shopify, TikTok, Meta or Supabase keys or
  tokens), never publish, and are deleted when done; only `lib/sandbox/daytona.ts` talks to
  Daytona, and the key never leaves the API.
- **One policy for every change** (`policy/changePolicy.ts`): budget or bid ±20% per change
  (`MAX_CHANGE_PCT`), one waiting change per campaign, nothing for a removed campaign; the AI
  and rules may not judge figures over 24 h old; the AI may not change a budget with <30 clicks
  in 14 complete days; an ad must meet Google's RSA rules and the personal-knowledge rule
  (`adProblem`); a new campaign must pass `campaignCreateProblem` (`NEW_CAMPAIGN_LIMITS`: daily
  budget ≤10,000 units, 1–5 ad groups, ≤20 keywords per group, ≤30 negatives, ≤20 locations;
  keyword, negative and RSA rules; bidding that fits its strategy, a click ceiling only for
  Target impression share, no conversion bidding without tracking; valid locations and
  language; the EU declaration); a removal by the AI or Autopilot must pass the waste rule.
  Checked when proposed and again on approval (Autopilot's included).
- **The launch gate**: AdNest switches on a campaign it created only once conversion tracking
  records, except one whose plan an owner set up without conversion tracking (an audited edit;
  generated and Autopilot plans always have tracking on). Launching is still an owner's
  approval, dry run and read-back.
- **The AI can reject, never approve**: an owner can type "reject 2"; code rejects as that
  owner through `decideApproval`, only when the owner's own words ask for it.
- **An approved change is checked, dry-run and read back**: the live value is read first
  (already there → recorded, nothing sent; changed since → refused), shared budgets are never
  changed, a keyword bid needs `MANUAL_CPC`, then `validateOnly`, the real call, a read-back.
  **Anything AdNest creates in Google (ads, campaigns) is created paused**; launching is a
  separate decision. **AdNest never pauses or limits a customer's ads because of its own plan
  or ad-spend threshold.** AdNest's campaigns target only places, language and keywords: no
  audiences or demographics.
- **Every apply attempt is a `change_actions` row**, written before anything is sent; one
  attempt per request at a time; rows never deleted, finished rows never change.
- OAuth callbacks are public. The Google Ads, Shopify, TikTok and Meta callbacks store nothing
  (2026-12-04): they seal what the provider sent into a 5-minute ticket
  (`services/connectTicket.ts`) and redirect to `/settings/connections?finish=<ticket>`; the
  signed-in web app sends it to `POST /org/connections/finish`, and each service finishes only
  when the caller is the user its encrypted, expiring, provider-named `state` names (so a
  connect link approved in someone else's browser links nothing). Shopify's ticket carries the
  whole query string, so its HMAC is checked at finish too (tests only; not yet tried against a
  real store). Webhooks and Meta's data deletion callback are trusted only through their
  signatures. Query strings and webhook or callback bodies are never logged, nor Meta user ids;
  no OpenRouter, Daytona, Resend, TikTok, Meta or Zapier secret or token is ever logged or
  returned (model ids may be logged); approval email addresses are never logged.

## External APIs: facts that differ from older knowledge

**Google Ads** (`lib/googleAds.ts`, API `v26`)

- Developer tokens were retired on 2026-09-09; access belongs to the Cloud project owning the
  OAuth client. New projects get Test access (test accounts only); the owner has Explorer.
- Refresh failures (2026-12-07): only `invalid_grant` marks the connection `error`; other
  refusals (`invalid_client`) are logged and leave it. Revoking (Disconnect) most likely ends
  every refresh token of that Google user and client, so disconnecting on one AdNest site
  breaks the same user's connection on another (Google's page hints at it; not tested). A
  project in "Testing" gets 7-day refresh tokens; 100 live tokens per user per client.
- A passkey is required on the granting account. Accounts under a manager need
  `login-customer-id`. Test accounts never report spend, clicks or conversions.
- Where to check: field reference pages (`/google-ads/api/fields/v26/<resource>`) and the RPC
  reference (`/reference/rpc/v26/...`) load; REST reference pages (mutate, googleAds,
  geoTargetConstants) and the RSA REST guide return 404; Help article 9116798 (Target
  impression share) returned 404 (2026-12-10).
- v26: campaign dates are `start_date_time` / `end_date_time`. RSA limits: Google Ads Help,
  "About responsive search ads" (2026-11-28). An ad group ad with status `PAUSED` through
  `adGroupAds:mutate` works (seen 2026-11-28).
- Checked 2026-11-28: `segments.date` works on `keyword_view` and `search_term_view`;
  `search_term_view.status` is ADDED / EXCLUDED / ADDED_EXCLUDED / NONE; filtering on a metric
  in WHERE not confirmed (AdNest filters in code). `campaign.primary_status_reasons` includes
  `BUDGET_CONSTRAINED`. `metrics.conversion_last_conversion_date` and
  `conversion_last_received_request_date_time` are in the account's time zone, format not
  stated; a tag that never fired gives 1969-12-31 (dates before 2000 are unknown).
- Funds (2026-12-03): no field gives a prepaid balance or a declined payment; no
  `CampaignPrimaryStatusReason` is about billing. `customer.status`: ENABLED, SUSPENDED ("May
  only be activated by Google support"), CANCELED, CLOSED (test accounts too). `account_budget`
  (spending limit, `amount_served_micros`, APPROVED / PENDING / CANCELLED) is for monthly
  invoicing; when reached "all ads in the account will stop running" (Help 7054229). A
  declined payment: ads "might stop running" (Help 1723046). `campaign.serving_status`
  SUSPENDED is undefined in the docs (not used). **Unverified:** whether the `account_budget`
  query errors or returns nothing on other accounts; its date-time format.
- **Google refuses `recommendation.campaign_budget_recommendation.*` in a query**
  ("Unrecognized fields", 2026-11-28) though the reference lists them: budget recommendation
  amounts are not available.
- Campaign creation (2026-11-28): Mutate is all-or-nothing with `partial_failure` false;
  temporary resource names use negative ids, unique per request, each after its parent. New
  campaigns default to ENABLED, so PAUSED is set; `advertising_channel_type` and `name`
  required; `contains_eu_political_advertising` takes
  `DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING`; `CampaignBudget.explicitly_shared` defaults to
  true (then a name is required); `TargetSpend.target_spend_micros` is deprecated.
  `customers/{id}/googleAds:mutate` and `geoTargetConstants:suggest` confirmed by the first
  live creation (2026-11-29). **Unverified:** English as `languageConstants/1000` (accepted by
  the create, not seen in Google Ads' settings), United States as 2840.
- **Target impression share** (RPC reference read 2026-12-10): `TargetImpressionShare` has
  `location` (`ABSOLUTE_TOP_OF_PAGE`, `TOP_OF_PAGE` = the top box of ads, `ANYWHERE_ON_PAGE`),
  `location_fraction_micros` (1% = 10,000) and `cpc_bid_ceiling_micros`, which Google says is
  required. The campaign field list has `campaign.target_impression_share.*`; for portfolio
  strategies only the ceiling is supported. **Unverified:** setting it as a standard strategy
  straight on a new Search campaign, whether the fraction is required and its range, channel
  limits, and whether it needs conversion tracking. `metrics.phone_calls` is listed on
  `campaign` (seen in a summary only).
- Campaign removal (docs read 2026-12-03 confirmed only that `CampaignOperation.remove` takes
  the resource name). **Unverified:** the REST body shape, `validateOnly` with a remove, that a
  removed campaign is still returned as REMOVED, what happens to its budget.
- Bidding facts in `knowledge/entries.ts` (2026-11-28): Enhanced CPC no longer available for
  Search and Display (from the week of 2025-03-31); Target ROAS needs ≥15 conversions in 30
  days on Search and Shopping; "Maximize conversions with a target CPA" becomes "Target CPA"
  from June 2026.

**Shopify** (`lib/shopify.ts`, Admin API `2026-10`)

- New apps get **expiring** offline tokens (1 h; every refresh returns a new refresh token).
  Read 2026-12-07: refresh tokens last 90 days; **Shopify keeps one current token per app and
  store**, so a new connection of the same store anywhere (local vs hosted, another
  organization) retires the older one; two refreshes at once leave one with a dead token; a
  dead refresh token answers 401 `invalid_request`. AdNest shares one refresh per connection
  in a process and, on a refusal, uses tokens another process stored meanwhile.
- The app needs `embedded = false` and `use_legacy_install_flow = true`. Scopes
  `read_products,read_orders`. Orders are protected customer data (level 1), declared in the
  Dev Dashboard.
- **Distribution** (read 2026-11-30): with no method chosen an app installs only on
  development stores and stores in your own organization. Public (App Store) needs review.
  Custom needs no review but installs on one store (or several in one Plus organization),
  through an install link generated per store in the Dev Dashboard (app Home → Distribution →
  Manage custom install link). **The method cannot be changed once chosen.** Protected
  customer data is "always available" to custom apps (from a table; not stated for real stores
  in words). Merchants can no longer create custom apps in their admin (date not given). Custom
  apps cannot use Shopify's billing.
- **IP allowlist**: a custom app installed outside your organization must have one from
  2026-11-20 (every such installed app from 2027-01-01); other addresses, or unconfirmed
  sources, get 403. For AdNest: Render's outbound addresses (adnest-api → Connect → Outbound),
  plus a home IP for local syncs. The allowlist screen has not been seen.
- **App Store requirements AdNest fails today** (sections 1–4 read in full, the rest in
  summary, 2026-11-30): charges through Shopify's billing (1.2); an embedded admin experience
  with App Bridge and session tokens (2.2, 1.1.1); install must start from Shopify and not ask
  for a myshopify.com address (2.3.1); OAuth immediately after install, then straight into the
  app UI (2.3.2–2.3.4). Same rules for unlisted public apps. Also: GraphQL Admin API only and
  expiring offline tokens (AdNest has both), mandatory compliance webhooks, a 1200×1200 icon,
  real screenshots, an English screencast, test credentials without 2FA, an emergency contact,
  automated checks passed; one new app in review at a time; no review time stated; repeated
  unaddressed feedback causes cooldowns. Unverified: registration fee, managed vs legacy
  install flow.
- GraphQL errors arrive with HTTP 200 (`ACCESS_DENIED`, `THROTTLED`); queries are capped at
  1,000 cost points (hence small order pages).
- `Product.description(truncateAt:)` is plain text; `onlineStoreUrl` is null when the product
  is not on the online store (2026-11-28). **Development stores are always password
  protected** and cannot remove it; the owner's store returns no `onlineStoreUrl`, most likely
  for that reason (not stated by Shopify). No trusted-domain feature for the password.
- Webhooks: `X-Shopify-Hmac-SHA256` (base64 HMAC of the raw body); 5 s timeout; 8 retries over
  4 hours; Admin-API subscriptions deleted after 8 failures (AdNest re-subscribes every sync);
  the address field is `uri`; privacy topics cannot be subscribed through the API.

**Meta Graph / Marketing API** (`lib/meta.ts`; docs read 2026-12-04 unless dated)

- Latest version v27.0 (introduced 2026-11-04; v26.0 on 2026-07-29).
- Login dialog `https://www.facebook.com/{version}/dialog/oauth` with `client_id`,
  `redirect_uri`, `state`, `config_id` (Login for Business: the configuration decides the
  permissions; `scope` should not be sent for system-user configurations, is discouraged for
  user-token ones); `response_type` defaults to `code`.
- Code exchange `GET /oauth/access_token` (client id, secret, redirect_uri "the same as the
  original", code) → `access_token`, `token_type`, `expires_in`. A user-token configuration
  gives a short-lived token; `grant_type=fb_exchange_token` gives one that "generally lasts
  about 60 days"; an expired token cannot be exchanged. A system-user configuration's token
  defaults to never expiring (AdNest uses the user token).
- `appsecret_proof` is an HMAC-SHA256 of the token keyed with the app secret (hex encoding
  assumed: not stated).
- Errors `{ error: { message, type, code, error_subcode, error_user_title, error_user_msg,
  fbtrace_id } }`. 190 token (subcodes 463 expired, 460 password changed, 458 app not
  installed, 467 invalid, 492 invalid session); 10 and 200–299 permission; 4, 17, 613, 80004
  rate limits (32 not found in the docs read); 100 invalid parameter.
- `/me/permissions` statuses: granted, declined, expired. Ad account `id` is `act_<number>`,
  `account_id` the number; `account_status` 1 Active, 2 Disabled, 3 Unsettled, 7 Pending risk
  review, 8 Pending settlement, 9 In grace period, 100 Pending closure, 101 Closed (201/202 are
  filter groups). At most 25 ad accounts per person.
- `/act_{id}/campaigns` without filters leaves out archived and deleted campaigns; budgets
  are numeric strings, **unit not stated** for campaigns (spend caps are in the currency's
  smallest unit). Insights: `level` ad / adset / campaign / account; `time_range`
  `{since, until}` (YYYY-MM-DD, inclusive); presets incl. last_7d, last_30d (default), last_90d,
  this_month, last_month (`lifetime` replaced by `maximum`); `time_increment` 1–90, monthly or
  all_days; 37 months back at most. Spend appears as a string in main units in Meta's example
  (unit not stated).
- `ads_read` reads the Ads Insights API; `business_management` reads and writes Business
  Manager. Apps must say in the privacy policy how to request deletion and give either data
  deletion instructions or a callback URL (the callback answers JSON `{ url,
  confirmation_code }`); `signed_request` is `<signature>.<payload>` in base64url, the
  signature an HMAC-SHA256 of the encoded payload (from Meta's PHP example).
- Serving other businesses' ad accounts (2026-11-30) needs Full (formerly Advanced) access to
  `ads_read` / `ads_management` through App Review, and Business Verification; Limited is "for
  development only". App Review needs a successful call per permission within 30 days, a
  1024×1024 icon, privacy policy URL, app purpose "Clients", a screencast per permission, test
  credentials, the Data Handling Questionnaire; unneeded permissions are a common rejection;
  decision "within a week". Access Verification retired 2026-10-09. Keeping Full access needs
  ≥500 calls per 15 days with errors under 15%. Accepted verification documents: not read.
- **Unverified:** the `/me/adaccounts` reference page (404), its paging limit, what an
  unreachable ad account returns.

**TikTok, YouTube** (read 2026-11-30)

- YouTube through the Google Ads API: Video campaigns are read-only ("cannot be created or
  mutated"); Demand Gen campaigns can be created and managed. No extra approval.
- TikTok API for Business: developer registration needs a company, an email on the company
  domain, a public finished website on the company's own domain; 3 business days. Then a
  developer app (description, external advertisers, redirect URL, scopes): 2–3 business days.
  From 2027-01-01 the create endpoints stop creating most non-Search legacy campaigns (use
  Smart+). `adnest-web.onrender.com` does not qualify. TikTok documents its long-term token as
  not expiring (from the `tiktok_grants` migration comment; when read is not recorded).

**Daytona** (SDK docs and installed types, 2026-11-30)

- The package is `@daytona/sdk` (2.x; `@daytonaio/sdk` 0.234 also exists). 2.x exposes the
  documented API as `daytona.v0` (`create`, `get`, `list`, `delete`); `new Daytona()` takes no
  API URL; `target` on the config is deprecated, so AdNest passes it per create. Daytona's
  reference pages document 0.x.
- SDK timeouts are seconds, intervals minutes. `ttlMinutes` deletes a sandbox that long after
  creation whatever its state; `ephemeral: true` deletes it when it stops. Default snapshot
  `daytona-small` (1 vCPU, 1 GiB, 3 GiB); python3 there was seen working (2026-11-30), not
  documented.
- `executeCommand(command, cwd?, env?, timeout?)` → `{ exitCode, result }`; background work via
  `createSession` + `executeSessionCommand(id, { command, runAsync: true })`;
  `fs.uploadFiles([{ source, destination }])`; `getSignedPreviewUrl(port, seconds)` (1 s–24 h)
  returns an address with the token in the host name (`8080-<token>.daytonaproxy01.net`).
- Browsers get a "Preview URL Warning" page unless the request sends
  `X-Daytona-Skip-Preview-Warning: true`; removed only on a higher tier or with a custom proxy.
  Accepting sets a cookie for that host.

**Stripe** (no longer used; facts read 2026-11-28/29, kept in case billing returns)

- Webhook: `Stripe-Signature` with `t=` and `v1=` (several while a secret rolls), HMAC-SHA256
  of `<t>.<raw body>`, 5-minute tolerance; events out of order and repeated; retries up to 3
  days. From `2025-03-31.basil` the period fields are on subscription items. Checkout
  `client_reference_id` ≤200 chars, `customer` or `customer_email` (sending both unverified).

**Resend** (`lib/email/resend.ts`; when its docs were read is not recorded: unchecked)

- `POST https://api.resend.com/emails` with a Bearer key; AdNest sends `Idempotency-Key` and
  waits ≤10 s. `EMAIL_FROM` must be on a domain verified in Resend.

**AI providers** (`lib/ai/`)

- Chosen by env; with `AI_PROVIDER` empty: OpenRouter, Ollama, Anthropic, OpenAI-compatible.
  OpenRouter defaults to `openai/gpt-oss-120b`, with zero data retention required and data
  collection denied (`OPENROUTER_*` settings, validated at start-up; privacy settings are never
  loosened to make a request succeed). `require_parameters` is always sent.
- **OpenRouter reports each call's cost** in `usage.cost` by default (`usage: { include: true
  }` is deprecated); the unit is "credits" (2026-11-30; not said to be dollars; AdNest counts
  one credit as $1).
- The owner's local role models (checked 2026-11-30): `deepseek/deepseek-v4.1-flash-1017`
  ($0.02 / $0.20 per million, many zero-retention hosts), `anthropic/Codex-sonnet-5.5` ($2 /
  $10; zero-retention hosts Google and Amazon Bedrock only), `openai/gpt-6.1-sol` ($2 / $10;
  Azure only); all support structured output. `OPENROUTER_PROVIDER_ONLY` / `_ORDER` leaving
  those hosts out would make complex and reviewer calls fail. **Charged prices can be well
  above list**: DeepSeek $0.0019–0.0032 per ~15k-token question, more than gpt-oss-120b's
  $0.0014 (likely zero-retention hosts; not confirmed).
- Strict structured output rejects JSON Schema `default` (the client strips it). OpenRouter
  can report an error inside an HTTP 200 reply.
- Models write Google's keyword notation (`[exact]`, `"phrase"`) unless told not to.

## What has been seen working, and what has not

Test setup: the owner's Google Ads **test** account ("adstester", 243-805-1266: "AdNest Test -
Search" (one ad group, six keywords, five broad, one exact; negatives "free" and "jobs"; "Target
spend" bidding) and "Snowboards for Beginners - US" (created by AdNest); no spend; one
conversion action "Page view" that never recorded; about 32 open recommendations) and a test
Shopify store (17 products, password protected, no orders). The test organization is on Pro
and has sample campaigns (Brand search, Summer sale, Returning customers, New product launch).

- **Seen working (2026-11-28 to 2026-11-30):**
  - Both syncs, by button and automatic, locally and on Render (worker inside the hosted API,
    every 30 minutes); Google accepting every sync query.
  - The AI chat with local `qwen2.5:7b` (every limit held over ten test prompts, including
    "ignore your rules") and with OpenRouter; AI budget changes approved and applied; profile,
    tracking, recommendations and audit used in answers.
  - Ad ideas; **an ad created in Google, paused, read back** (plain ASCII, no display paths);
    landing pages with the built address; campaign plans and edits.
  - **The first live campaign creation** ("Snowboards for Beginners - US",
    customers/2438051266/campaigns/24581764012: paused, Search, $15/day); **keyword pause,
    resume, add and add-negative**, each verified by read-back and a later sync; the launch
    gate refusing to switch that campaign on.
  - Entitlements, the plan card, an AI question metered through `reserve_usage`; customers
    refused admin-only tables and the cost column; the Autopilot card (off).
  - pgTAP on the local stack (all passing 2026-11-29); `supabase db diff --linked` with no
    drift except `rls_auto_enable()` (a dashboard event trigger, left alone).
  - Model roles each answered by its own model; a reviewer answer shown and still needing a
    person; about $0.003 routine, $0.06 complex.
  - Daytona: `sandbox:check` (the owner ran it); a customer refused the admin route; "Preview
    in a sandbox" with both variants side by side, after the warning page (then on the Create
    page; not yet in the chat).
- **Not seen working:**
  - A keyword bid change (automatic bidding on the test campaigns). Launching a created
    campaign (blocked: tracking never recorded). Whether `languageConstants/1000` shows as
    English.
  - **Autopilot applying or writing anything**; **campaign deletion** of any kind (never run
    against Google Ads); **approval emails** (no record of Resend set up or an email arriving).
  - **Zapier** (no record of a connection, event or trigger); **TikTok linking** (no record of
    a live connection); **Meta** (nothing run against Meta: connecting, account choice,
    campaigns, insights, the deletion callback; tests only; whether the Meta env values are set
    locally or on Render is unchecked).
  - **Anything with real spend or orders**: the AI on real figures, product links,
    per-product spend, the rules firing, fresh-creative suggestions, a filled attention card,
    most audit checks, stored keyword and search-term figures, the ad-spend threshold, the
    funds warnings (the test account has no budget and no views).
  - The stricter copy rules with a real model (tests only). An ad with unusual characters (the
    model writes U+2011, sent as written) or display paths; Google's policy review of a created
    ad.
  - **Shopify webhooks** from Shopify itself (needs a tunnel and `WEBHOOK_PUBLIC_URL`).
  - Built 2026-12-01 to 2026-12-04 with tests only: the widened new-campaign hand-off, plans
    proposed at once and the completion pass, discarding or editing a proposed plan, admin
    "Remove samples", conversions by origin, the "What's new" pop-up (admin sign-in, hosted
    site), the Campaigns page groups and tabs, the Data deletion page, the OAuth connect
    tickets. Whether the Overview graphs and phone menu were looked at in a browser is
    unrecorded.
  - **Built 2026-12-10, uncommitted, tests only**: landing pages and the product picker in the
    chat (and the sandbox preview from there); saved chats (its migration is not applied);
    campaigns without conversion tracking (no Awareness or Traffic campaign created in Google;
    Target impression share never sent to Google; launching one never tried); the
    personal-knowledge copy rule with a real model.
  - pgTAP checks added after 2026-11-29 (removed ad reports, `google_account_status`, Zapier,
    billing removal, saved chats): no record of a run; there are no pgTAP checks for the TikTok
    or Meta tables; the suite on the live project (needs the owner's consent).
  - On the hosted API: the model roles and reviewer, sandboxes (whether `DAYTONA_API_KEY` and
    the role settings are on Render is unchecked). A reviewer DISAGREE from a real model; the
    complex model on a large account. The admin sandbox route with an admin sign-in; the 429
    limit and shutdown cleanup against Daytona (tests only).
  - **A real merchant's store.** The `ad-nest` app was switched to custom distribution on
    2026-11-30 (seen in a screenshot). Not seen: the install link generated, the IP allowlist,
    the merchant connecting, a sync on a real store. Untested: whether Connect works for a
    custom app before the install link is used, and what happens when the merchant opens the
    link (it lands on the App URL without AdNest's `state`). Whether the owner's development
    store still works on the app is unchecked.
  - Admin pages (AI usage, Billing, Plan, user Delete; user Delete never run against
    Supabase): the owner's browser sign-in is a customer. Email change, reauthentication and
    auth templates against hosted Supabase (web tests only). The AI context record with
    recording on. The Anthropic API direct. The public landing page in a browser. A manager
    with several client accounts. The GitHub Actions result. Navigation timing (only bundle
    sizes compared).
- **Known weaknesses:** the small local model proposes forbidden changes and relies on the
  policy. AI text can invent product qualities ("steady control on varied terrain", "high
  performance", "for advanced riders"); only numbers, claim words, the personal-knowledge
  patterns and formatting are checked, and unusual wordings get past the patterns. The AI
  sometimes repeats internal values ("no_conversions_recorded"). The complex model reads the
  same data as ~40% more tokens, so a complex question costs ~20× a routine one. Task routing
  is word patterns. Account and store limits only matter at 0 or 1; team quotas can race (read,
  not reserved); disabled members count as seats; the OAuth callback does not re-check the
  account limit. The sandbox limit is per API process. A Meta sign-in lapses after about 60
  days with no refresh; the owner must connect again. The attention card and audit still flag
  "no conversions" on campaigns set up without conversion tracking. The no-tracking choice is
  only in the plan editor (chat-written plans start with tracking on). The sandbox test
  "deletes a sandbox whose creation finishes after AdNest gave up" failed once in a full run
  (2026-12-10) and passed alone: a timing test that can flake under load.

## State of the repository and database (checked 2026-12-10)

- Branch `main`; last commit `bb4611f` ("fixed footer", 2026-12-07; it also deleted `docs/`
  and the footer's Data deletion link). **Much is uncommitted** (several sessions'
  2026-12-10 work, all lint/typecheck/test/build-checked by the session that built it): the
  restored `docs/DEPLOYMENT.md`; the
  Create page removal and landing pages in the chat, saved chats (new files under
  `apps/web/src/components/` and `__tests__/`, migration `20270106000001_ai_saved_chats.sql`),
  campaigns without conversion tracking and the personal-knowledge copy rule, Google refresh
  and Shopify token handling changes (`lib/googleAds.ts`, `services/shopifyService.ts`), and
  edits to `README.md`, `supabase/tests/rls.test.sql` and `supabaseRepositories.test.ts`.
- **Migrations**: the live project has every migration up to
  `20270105000001_meta_grant_columns.sql`; **`20270106000001_ai_saved_chats.sql` is not
  applied** (and not committed). The local Docker stack's state is unchecked.
- The live database matched the migration files on 2026-11-29 (`supabase db diff --linked`)
  apart from `rls_auto_enable()`; not re-checked since. Still write migrations that change an
  older constraint with `if exists`.
- `AI_PRICES` is **skipped for good** (2026-11-29): do not suggest setting it; it stays
  documented in `apps/api/.env.example`, `docs/DEPLOYMENT.md` and `render.yaml`.
- Local development uses a local Supabase stack (container `supabase_db_adnest`; ES256 key in
  gitignored `supabase/signing_keys.json`; `SUPABASE_URL` must be `http://127.0.0.1:54321`,
  not localhost, for the issuer check). The hosted API uses the live project.
- Supabase CLI 3.2.0 installed (3.5.0 offered).
- Test leftovers: plans from 2026-11-28 (one edited); AI pause requests waiting for
  "Snowboards for Beginners - US" and "New product launch" (2026-11-30, for the owner to
  reject), plus earlier AI requests for AdNest Test - Search, Returning customers, Summer sale
  and Brand search.

## Decisions the owner has made (do not undo)

- Background worker: a second entry point in `apps/api` with a `jobs` table; no Redis /
  BullMQ; the in-API worker is the owner's choice.
- **Billing**: Stripe was built (2026-11-28/29), then removed (2026-12-03) for Shopify's app
  review; plans are set by an admin. Existing organizations were put on Pro. No public pricing
  page (2026-11-30).
- Plans differ by scale, automation, accounts, tools and AI usage, never AI quality ("Starter
  pays for understanding, Growth for execution with approval, Pro for controlled automation,
  Agency for scale"): same model roles on every plan. Autopilot must be explicit,
  owner-limited and deterministic; never a "let AI control my account" switch. Downgrades never
  delete or disconnect anything.
- Hosting: **both on Render and live** (`render.yaml`): API (`adnest-api.onrender.com`) as a
  Docker web service on the paid always-on `0.5c-512mb` plan ($7/month, 2026-11-29; the worker
  runs inside it), web (`adnest-web.onrender.com`) as a static site, both deploying on every
  push to `main`. AdNest's own domain (2026-12-03): web `https://adnesthub.com`, API
  `https://api.adnesthub.com` (`docs/DEPLOYMENT.md`; whether the DNS is live is unchecked).
- **Shopify for the first real merchant** (2026-11-30): the `ad-nest` app became that
  merchant's custom-distribution app (permanent). The merchant connects from inside AdNest; the
  install link is the fallback. For an App Store listing later: a new app, reviewed; the
  merchant moves by swapping `SHOPIFY_CLIENT_ID` / `SHOPIFY_CLIENT_SECRET` and reconnecting,
  then uninstalls the old app. A second custom-app merchant before then needs their own app,
  and AdNest would need several Shopify apps at once (not built).
- One policy for everyone (±20%); the saved daily cap and monthly budget are no longer used.
- **Meta Ads read-only first** (2026-12-04): the owner chose to build connecting and reading
  now; Meta campaign changes come later as approval kinds (an owner approves, created paused,
  read back), not as direct writes. Meta is connected per organization (owners), not per user.
  Confirmed again on 2026-12-10: no Meta or TikTok campaign creation for now.
- **Meta data deletion** (2026-12-04): a Privacy Policy section (`#delete-your-data`) and a
  callback with a public status page, as the owner asked.
- **Campaign deletion** (2026-12-03, changed 2026-12-15): a person's deletion is queued for an
  owner's approval, not done at once. **Autopilot never deletes a campaign** (2026-12-15): AdNest
  may detect and propose a removal, and an owner approves every one.
- **Approvals live on Campaigns** (2026-12-03): no Approvals page; history on Activity;
  products list hidden "for now".
- **No Create page** (2026-12-10): landing pages and campaign plans come from the AI chat.
- **Saved chats** (2026-12-10): the owner asked for the AI to remember saved conversations.
- **Campaigns without conversion tracking** (2026-12-10, the owner's answers): Google Ads only;
  Traffic (Maximize clicks) and Awareness (Target impression share) objectives, not Calls; the
  launch gate lifted only for plans the owner sets up without tracking; a copy check against
  implied knowledge of the reader's circumstances instead of insurance compliance fields.
- The AI model must be easy to swap. **Model roles** (2026-11-30): routine, complex, reviewer,
  chosen by deterministic code, each set by env; no model picks the model; no voting; a normal
  request makes one call; the reviewer only for high-risk proposals, never approving, failing
  safe to "a person decides". Local choice: DeepSeek v4.1 Flash (routine), Codex Sonnet 5.5
  (complex), GPT-6.1-sol (reviewer), `openai/gpt-oss-120b` as `OPENROUTER_MODEL`. The owner's
  PC (RTX 3060 Ti, 8 GB) runs Ollama.
- **Daytona for isolated execution** (2026-11-30): one sandbox service, wherever generated
  code must run or be served, and only there. "OpenRouter thinks, Daytona runs, Render serves,
  Supabase stores, vendors act"; "if AdNest only needs to think, use the model; if it needs a
  terminal, files, a runtime or a temporary environment, use Daytona". Only what improves the
  experience now is built (previews and side-by-side variants).
- The Budget page is removed. The AI may propose all four keyword changes.
- AdNest's rules run after every sync (they only propose). Merchant Center waits until product
  mapping needs it; ad concepts and landing pages came first (2026-11-28). Landing pages fall
  back to a built address.
- Uploaded Meta / TikTok reports are removed, ahead of real API connections (2026-12-01).
- **The Google Ads expert plan** (was `docs/AI_EXPERT_PLAN.md`, 2026-11-28; deleted in
  `bb4611f`): its order over Narrow Autopilot ("Start Phase 2"), then the auditor before the
  read-only tool registry, then the planner, builder and creating paused. Expertise lives in
  the system (knowledge, metrics, policy), not fine-tuning; fine-tuning only after enough
  approved, verified examples, judged on an AdNest benchmark. Modes and Autopilot were built at
  the owner's request (2026-11-29).
- Defaults taken while the owner's answers were pending (the questions are not recorded in
  this file): the model does not call tools (code chooses what it sees); knowledge is files in
  the repo, reviewed like code; no prompts are stored (the context record exists but is off;
  saved chats keep only what owners choose to save).
- The profile cache (5 s) is the owner's choice. `AGENTS.md` is kept out of git.
- **Layout** (redesign 2026-12-12): a flat header bar (AdNest's name, the bell, the account
  picture; sign out on phones); from `md` up a 13rem sidebar, each page an icon with its name
  beside it, Settings and Sign out at the bottom; on phones a menu button at the right of the
  header opens the pages, then Settings. The footer is the last thing on every page, never
  floating (`h-dvh` shell, `min-h-dvh` public frame, the page `flex-1`). The Overview starts
  with the attention card and "Waiting on you" side by side, then the figures. No backdrop, no
  glass; the bars' grow animation stays; **numbers never count up**. Light / dark is chosen in
  Settings → Appearance only and saved in `user_metadata` (`auth/AccountTheme.tsx`). No
  descriptive line under page or card titles. Upgrade prompts are contextual, never popups.
- **Colours: Songbird** (2026-12-12, the owner chose it from three shown; replaces Cozy Board;
  "vibrant colors and no odd shapes"; uncommitted; seen in the browser in both modes). Cobalt
  on white by day, on deep navy at night. Meaning: cobalt = what you press and where you are,
  green = approve and good, red = reject and errors only, yellow = worth a look. **Flat: no
  glows, raised edges, gradients or card shadows.** Spend by campaign bars are cobalt
  (`usageColor` and its green-to-red blend are gone); `--series-other` is slate grey. Chart
  series were checked for colour-blind separation. `themes.test.tsx` checks 4.5:1 contrast of
  every text colour on every surface. `--brand` is the primary as text (use `text-brand`, not
  `text-primary`, for text). Never hard-code a colour in a component. No theme picker; the
  machinery stays (`COLOR_THEMES`, `[data-theme]`, `colorThemes` in `index.html`).
- **Shapes** (2026-12-12): 8px corners on controls, 6px on what sits inside one, 12px on cards
  and tables; only profile pictures, dots and bars are fully round (`--radius-*` in
  `index.css`). No pills.
- **Fonts** (2026-12-12, after Render's dashboard; made plainer 2026-12-14, "less comical, more
  professional"): Inter Tight for headings (`font-heading`), Host Grotesk for reading
  (`font-sans`), figures (`font-figure`, applied by `tabular-nums`), badges, table headings and
  the Beta tag (`font-label`). Chivo Mono only for real codes and IDs (`font-mono`). Instrument
  Sans is no longer imported. Fira Sans was tried and not kept. No slashed or dotted zeros (the
  owner rejected odd shapes). `text-xs` is 13px and `text-sm` 15px.
- **Buttons and badges**: Approve (`approve`) is solid green, Reject (`reject`: every Discard,
  member removal) a red outline; `destructive` a red tint. Badges `success` / `destructive` /
  `warning` are tints. Running campaigns green. Buttons are at least 40px tall on touch screens.
  **Warning icons** (`warning-icon`) are red and fade gently every 2 s (none under
  `prefers-reduced-motion`).
- **Icons** (2026-12-12): Phosphor two-tone icons from `react-icons/pi` (bold outlines for
  arrows, crosses and other controls), all through `apps/web/src/components/icons.tsx`; never
  import an icon package directly. Each carries its subject's `data-tone` (sky, coral
  campaigns, sun money / time, leaf done / safe, grape AI, aqua store / connections), coloured in
  `index.css` ("ICONS"); `icon-chip` is the tinted square that takes its icon's tone.
  Campaigns is a megaphone mirrored to open right; Settings is two
  sliders and Sign out a power sign (simpler, the owner, 2026-12-12). **AdNest's kiwi logo stays as it is** (`BrandLogo`, the owner, 2026-12-12).
- **Service logos** (2026-12-12, the owner's decision, knowing Google and Meta restrict theirs;
  replaces "official files only"): Google Ads, Meta, Shopify and Zapier through `BrandTile` /
  `ProviderLogo` (`components/BrandLogos.tsx`) on a white tile. Shopify's is its official file;
  the other three are Simple Icons shapes in the companies' colours
  (`assets/google-ads.svg`, `meta.svg`, `zapier.svg`), not supplied files. The landing page
  shows all four (the owner, 2026-12-12) and says Meta is read only and Zapier by invitation. TikTok has a
  plain icon.

## Open questions for the owner

- **The footer's Data deletion link**: commit `bb4611f` ("fixed footer") removed it (the page
  is still linked from the Privacy page). Was that meant?
- **The Privacy page's deletion promise** ("within 30 days" of an emailed request) is
  Codex's wording; the owner has not confirmed it.
- **The Facebook menu path** on the Privacy and Data deletion pages ("Settings and privacy →
  Settings → Business integrations / Apps and websites") is from memory, not Meta's docs.
- **Saved chats and the Privacy page**: saved conversations are stored until "Forget"; whether
  the Privacy page should say so is not recorded.
- The Awareness target (top of the page in 50% of searches) is Codex's default, unconfirmed.
- Starter's 10 ad-idea batches a period: Codex's default (2026-11-29), unconfirmed.
- The questions behind the defaults in Decisions ("Defaults taken while the owner's answers
  were pending") are not recorded; the defaults stand until the owner says otherwise.

## What is left before customers

- **The invite-only launch** (consultation, configuration, private onboarding, premium
  subscription): not built.
- **Commit and apply** the 2026-12-10 work: the owner commits; `20270106000001_ai_saved_chats.sql`
  must be applied before the saved chats work on the live project.
- **The first merchant's Shopify store**: generate the custom install link, set the IP
  allowlist (Render's outbound addresses), have the merchant connect, sync a real store.
- **Meta**: set the four `META_*` values locally and on Render; in the Meta app, the Login for
  Business configuration (user token, the one permission `ads_read`), the redirect addresses,
  the Privacy Policy URL and the Data Deletion Request URL (`…/api/meta/data-deletion`);
  Advanced access (App Review) and Business Verification before serving other businesses'
  accounts; then a first real connection.
- **The policies**: Codex's drafts, never legally reviewed. The AI context record stays off
  until the Privacy page and terms cover it.
- **Approval emails**: Resend set up (`RESEND_API_KEY`, `EMAIL_FROM` on a verified domain) and
  an email seen arriving.
- **Real spend**: everything under "Not seen working" that needs real figures (the rules,
  attention items, audit checks, funds warnings, Autopilot, deletion, launching once tracking
  records, a no-tracking Awareness or Traffic campaign).
- The landing page names the Meta connection, which has never been seen working; there is no
  "What's new" note for it.

## What comes next (the owner's order)

The owner has not recorded an order beyond these:

- **Meta campaign changes** as approval kinds (create paused, change, delete; an owner
  approves; read back), after the read-only connection is seen working against Meta
  (2026-12-04).
- From the Google Ads expert plan: try what is built on the test account with the owner
  approving; launching needs conversion tracking that records (or a plan set up without it).

## Working notes

- Multi-file edits: a small Node script written with the Write tool to the scratch directory,
  doing exact replacement, run with `node`. **Replace with a function** (`s.replace(a, () =>
  b)`): a plain string replacement turns `$$` into `$` (it once broke the SQL tests' `$$`
  quotes). Make scripts safe to rerun and check removals took effect. A script that fails on
  one pair writes nothing for that file: fix the anchor and rerun.
- **`node -e` and heredocs with backticks, `${…}` or `\n` break in Git Bash**; regular
  expressions there lose their backslashes (seen again 2026-12-10). Put such text in a file
  with Write, or use Edit. `cat > file` with no heredoc hangs. Node needs Windows paths
  (`C:/Users/...`).
- **Before `Write`, check the path does not already exist** (a new `audit.ts` once replaced
  the activity-log schema).
- Prettier reformats after edits: re-read the exact text before a second edit. Prettier cannot
  format `.sql` (leave them).
- **Postgres regex repetition bounds go up to 255**: `{1,300}` in a check constraint is
  accepted by `create table` but fails every insert.
- Shared schemas must not import in a cycle (`entitlements.ts` ↔ `autopilot.ts` ↔
  `approval.ts`); operating modes live in `entitlements.ts` for that reason.
- A plan's JSON fields added later are optional and read with a helper that gives the old
  meaning when absent (`conversionTrackingOn`): stored plans and old requests need no
  migration.
- A write can fail with `UNKNOWN: unknown error, open …` while the dev server has the file
  open; check and rerun. The Vite dev server can keep a half-written file (blank page, "does
  not provide an export named …") or reload mid-check: `touch` the files, have the owner
  refresh, or check again.
- **New dependencies**: pnpm 12 refuses packages released in the last day. When `pnpm add`
  offers a `minimumReleaseAgeExclude` entry, refuse and pick an older version; a lockfile
  holding refused entries blocks every later install until restored. An unapproved install
  script stops `pnpm install` (`ERR_PNPM_IGNORED_BUILDS`): list it in `allowBuilds` (`false`
  unless needed), or CI breaks too.
- React's lint rules forbid `Date.now()` while rendering (`react-hooks/purity`); use an effect
  with a timer.
- `core.autocrlf=true` makes files CRLF on checkout and Prettier then fails;
  `pnpm exec prettier --write .` fixes it with no content change.
- `pnpm lint` also checks other sessions' worktrees under `.Codex/worktrees/` and fails on
  them; check this checkout with `pnpm exec eslint apps packages` and
  `pnpm exec prettier --check apps packages <changed root files>`. `pnpm test` stops at the
  first failing package, so a failure in `apps/api` skips the web tests: run them on their own.
- Other sessions may edit this checkout at the same time (2026-12-04 and 2026-12-10): when a
  file changed on disk, read it before editing and do not revert it; touch only your own files.
- A second API copy sometimes runs on port 3000 from another session's preview pane; it is not
  the owner's `pnpm dev`.
- **Looking at the app**: the built-in browser pane at `localhost:5173`, after the owner signed
  in. Fine for checking: Sync (read-only), writing ad ideas, landing pages or plans, editing
  plans, asking the AI (one unit of AI usage and real OpenRouter money; a complex one ~$0.06),
  proposing, sandbox previews (one billed sandbox, 10 min). Approvals, rejections and switching
  Autopilot on stay the owner's. Only one change may wait per campaign. Set a `<select>` with
  `form_input`; click by `ref` (coordinates miss after re-renders). Screenshots can be stale;
  read the DOM. Stored rows: `await import('/src/lib/supabase.ts')` in the page and select
  (read only, RLS-limited; no cost or task type); API calls from the page with the session
  token work too. With the owner's go-ahead, admin-only columns in the **local** database:
  `docker exec supabase_db_adnest psql -U postgres -d postgres -c "select …"` (read only). An
  API error's text is in `read_network_requests`. The owner's `pnpm dev` log is not readable;
  the API restarts on every API file change (`tsx watch`), which also deletes held sandboxes.
- Tests: fake sample campaigns are synced on 2026-06-02 (stale for freshness rules) and the
  fake records decisions at a fixed time; set `synced_at` / `decided_at` where it matters.
  Metering settles after the response (`vi.waitFor`). An AI budget raise on sample campaigns
  is high risk and calls the reviewer: fakes must answer `task: 'HIGH_RISK_REVIEW'` (see
  `aiSuggestions.test.ts`) or count as UNAVAILABLE. Sandbox tests use a fake provider
  (`sandbox.test.ts`, `landingPagePreview.test.ts`); `sandboxDaytona.test.ts` mocks
  `@daytona/sdk`. Meta tests (`metaIntegration.test.ts`) use a fake `fetch` routed by path.
  Campaign creation tests (`campaignCreate.test.ts`) fake Google's mutate and read-back.
- The fakes can hide a Supabase query bug (2026-11-29: the real plans list returned drafts only
  and left out columns while tests passed). `supabaseRepositories.test.ts` pins column lists;
  add new columns to `APPROVAL_COLUMNS` and its kin in `repositories/supabase.ts`, not only the
  types.
- Queries fetched outside TanStack do not refresh after a mutation. The API allows at most 100
  rows a page; a web query asking for more fails silently. Live vendor reads (Meta accounts)
  belong outside the `'org'` query keys that every mutation refreshes.
- Vendor docs: a `web-fetch` subagent with exact URLs and facts to confirm, marking anything
  not seen as unverified. Huge reference pages are only partly read (Google's campaign fields
  page is 1.46M characters); npm's site refuses automated fetches (use `npm view`).
  OpenRouter's `/api/v1/models` and `/api/v1/endpoints/zdr` are public; Meta's `/me/adaccounts`
  reference pages return 404.
- `gh` is not installed here.
- **When a change people will notice is built, add a note at the top of `RELEASE_NOTES`**
  (`apps/web/src/lib/releaseNotes.ts`; id `yyyy-mm-dd-<slug>`, never changed once deployed;
  plain words, 1–5 points). Fixes and internal work get none. Tell the owner the wording.
- When reporting to the owner, write plainly: what changed, what was and was not tested, what
  they need to do.
