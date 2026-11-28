# AdNest

An AI-assisted Google Ads management platform for small businesses. Customers connect their
Google Ads account and Shopify store; changes to campaigns are proposed, approved by an owner,
and then applied. A first, deliberately narrow AI writes proposals on an owner's request; it
can never apply one.

`README.md` is the detailed reference (setup, every endpoint, each feature). This file is the
working context: rules, how things are done here, and where the project stands.

## Rules from the owner (binding)

- **Never read, load, print or run anything with the `.env` files.** This includes
  `apps/api/.env` and `apps/web/.env`. The one exception: `apps/api/.env.local` holds a test
  customer's `email` and `password`, and may be read to sign in to the app for testing customer
  pages. Never print the password. In practice Claude does not type it: the app's sign-in
  sends it to Supabase's hosted service, which Claude's own rules do not allow. The owner signs
  in themselves in the built-in browser pane, and Claude then looks at the pages there.
- **You do not run the dev servers.** The owner runs `pnpm dev` (API on :4000, web on :5173)
  and, for automatic syncs, `pnpm dev:worker`.
  If they are not running, say so and ask. Never start a copy with placeholder env values: an
  earlier one held port 4000 and broke real sign-ins.
- **The owner applies migrations** (`pnpm db:migrate`, which pushes to the live Supabase
  project) and **makes the commits and pushes**. Do not commit, push, or migrate unless asked.
  `pnpm exec supabase migration list --remote` is read-only and fine for checking what is applied.
- **Do not substitute the tech stack without asking.**
- **Secrets stay in `apps/api`.** The Supabase service-role key, OAuth client secrets and the
  encryption key must never be imported into or bundled in the web app. The web build runs
  `scripts/check-no-service-role.mjs` and fails if the service-role key leaks.
- Only `.env.example` files are committed, with placeholders and comments.
- **Run lint, typecheck and tests before saying something is done**, and fix failures.
- Check installed package versions and current vendor docs instead of trusting memory. Google
  and Shopify both changed their auth rules in 2026 (see "External APIs" below).
- Work one feature at a time, finish it, and test at each stage.

## Stack

pnpm workspaces, Node 22, TypeScript, on Windows (Git Bash and PowerShell).

- `apps/web` — React 19, Vite, React Router 7, TanStack Query, Tailwind 4, shadcn/ui,
  react-hook-form + zod.
- `apps/api` — Express 5, zod, helmet, cors, rate limiting, pino. Verifies Supabase JWTs with
  `jose` (JWKS, ES256).
- `packages/shared` — zod schemas and types used by both.
- `supabase/` — Postgres migrations, Row Level Security, pgTAP tests (`supabase/tests/rls.test.sql`).
- Vitest + Supertest, ESLint, Prettier. CI in `.github/workflows/ci.yml`.

Commands: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm test:db` (needs
Docker), `pnpm db:migrate`, `pnpm db:seed`, `pnpm dev:worker` (the background worker).

The web build needs three variables; for a local build check use placeholders:
`VITE_SUPABASE_URL=https://example.supabase.co VITE_SUPABASE_ANON_KEY=public-anon-placeholder VITE_API_URL=http://localhost:4000 pnpm build`

## How the code is organized

API layering is **routes → controllers → services → repositories**.

- `apps/api/src/app.ts` — `createApp({ env, logger, repos, verifyToken, rateLimit?, googleAds?, shopify? })`.
  Everything with I/O is injected, so tests replace it.
- `apps/api/src/routes/index.ts` — all `/api/v1` routes.
- `apps/api/src/repositories/types.ts` — repository interfaces; `supabase.ts` implements them.
- `apps/api/src/__tests__/helpers.ts` — in-memory fake repositories and `createTestContext()`.
  **Every repository method added must also be added to the fakes.**
- `apps/api/src/ai/` — `suggestionPrompt.ts` (what the model is told and shown, and the shape
  it must answer in) `suggestionPolicy.ts` (pure: the limits every AI suggestion must pass) and
  `suggestionMetrics.ts` (pure: every ratio and projection the model is given, and the
  evidence shown with a suggestion; the model is never asked to calculate).
- `apps/api/src/ai/keywords.ts` — keyword types and text rules. Keywords are read from Google
  when a suggestion is asked for (`googleAdsSync.keywordContext`) and never stored; the policy
  checks every keyword proposal against that reading.
- `apps/api/src/ai/outcome.ts` — the reply an owner sees after asking for changes, written by
  code from the requests that were really queued ("Nothing has changed yet. Waiting for your
  approval: …"). The model's own sentence is shown only for questions and full reviews,
  because a model asked to change something says "done" even when the change was refused.
- `apps/api/src/lib/ai/` — the model providers. `client.ts` is the contract (`AiClient`,
  `AiError`); `ollama.ts`, `anthropic.ts`, `openaiCompatible.ts` and `openrouter.ts` (a thin wrapper
  around the previous one, default model `openai/gpt-oss-120b`) implement it;
  `index.ts` holds the provider list and `createAiClientFromEnv`. **Nothing outside this
  folder may import a provider** (a test enforces it). A new model provider is one file here,
  one entry in the list, and its env variables.
- `apps/api/src/worker/` — the background worker (added 2026-11-27). `runner.ts`: claims due
  rows of `jobs` through the `claim_jobs` database function (`for update skip locked`, so a
  job goes to one worker only; a crashed worker's lock expires after 10 minutes), retries a
  failure after 1, 5 and 30 minutes, and after 5 failures waits for the next regular run.
  One recurring job per kind per organization (`google_ads.sync`, `shopify.sync`); after a run
  `run_at` moves forward. A scheduler gives every connection its job every 5 minutes; a job
  whose connection is gone is deleted. `jobs.ts`: the handlers. Entry points: `src/worker.ts`
  (own process) or inside the API when `RUN_WORKER_IN_API=true` (Render's free plan, the
  owner's choice; it then runs only while the API is awake). `src/deps.ts` builds the I/O
  for both. The old in-process Shopify timer (`startBackgroundJobs`) is gone.
- **Sync history and daily figures.** Every sync (button or worker) is a row in `sync_runs`
  (`services/syncHistory.ts`), whose `error` is a sentence for the customer, shown on the
  Connections page; writing it never stops a sync. A Google sync also copies daily figures
  per campaign into `metrics_daily`: 90 days the first time, then the last 14 (late
  conversions), replacing the days it reads. If only the daily figures fail, the campaigns
  stay updated and the run is recorded as failed. `metrics/periods.ts` (pure) works out the
  last seven complete days against the seven before; the AI is given it as `last_7_days`,
  read from AdNest, never live from Google.
- **The business summary** (`metrics/business.ts`, pure; `GET /org/business`, any member;
  the Overview's "Your business, last 30 days" card). Product sales (after discounts and
  refunded units, no tax or shipping), cost of goods (the store's cost per item, today's),
  Google spend, "estimated contribution" before and after ads, best sellers, and variants
  running out within 14 days. Unknown is null with `unknown_because`, never 0: a sold item
  without a cost, mixed currencies, or a latest Google sync that did not succeed. Ads are
  subtracted account-wide only: product mapping does not exist yet. The AI gets the same
  summary as `business_last_30_days`, with rules: never call it profit, never claim a campaign
  advertises a product (judging from a name must be said).
- `apps/api/src/lib/` — `googleAds.ts`, `shopify.ts` (vendor clients, `fetch` injectable),
  `secretBox.ts` (AES-256-GCM), `orgScope.ts`, `logger.ts`, `errors.ts`.
- Errors are always `{ "error": { "code", "message" } }`. Throw the helpers in `lib/errors.ts`.
- Web shell: `components/AppShell.tsx` on a **solid background** (the owner removed the
  sky backdrop and the glass on 2026-11-27; do not bring them back). A navigation rail
  (`glass/Rail.tsx`) with the theme switch and the account button, whose menu holds
  **Settings** and Sign out (Settings is not in the rail); and the page, with a header naming the workspace and `SiteFooter`. The page is one shade darker
  than the cards on it (`--background` vs `--card` in `index.css`), in both themes. The
  teal palette and the count-up / grow animations (`glass/Metric`, `glass/GrowBar`) stay.
- The AI chat (`components/AiAssistant.tsx`, owners only) is **on the Approvals page only**,
  beside the lists (the owner moved it there from the shell on 2026-11-27).
- `/` is the landing page (`pages/public/LandingPage.tsx`) for visitors; `VisitorsOnly` sends
  anyone signed in to `/home`, which redirects to `/app` or `/admin` by role. Its sample
  suggestion uses made-up figures and is labelled "Example".
- Public site: `layouts/PublicLayout.tsx` frames the landing page, the sign-in pages (inside `CenteredCard`),
  About, Privacy, Terms, Contact and "page not found" with a header and `SiteFooter`. Their
  text is in `pages/public`; shared facts (name, support address, the policies' date) are in
  `lib/site.ts`. **The policies were drafted by Claude and have not had legal review.**
  `VITE_SUPPORT_EMAIL` is optional; until it is set the pages say no address is published.
- Brand artwork (`components/BrandLogos.tsx`, files in `src/assets`): only official files,
  unchanged. Shopify's Shopping Bag (from shopify.com/brand-assets) linked to shopify.com;
  Google's "Sign in with Google" button image as the Connect button on the Google Ads card
  (the only place Google allows its "G" without written consent). **There is no Google Ads
  logo**: Google keeps it behind its Partner Marketing Hub, so that card has a plain icon.
  Never draw a look-alike logo; an earlier drawn pair was removed on 2026-11-27.
- Page titles are set with `hooks/usePageTitle.ts` (`PageHeader` and `ContentPage` call it).
  Card titles are headings: `<CardTitle>` is an h2, `as="h1"` where the card is the page.
- After a change, mutations call `refreshOrg` in `hooks/queries.ts`, which leaves the AI chat
  and an open campaign's live Google figures alone unless the mutation names them.
- Admin pages and the four content pages are loaded on demand (`page()` in `routes.tsx`).
- Web: `lib/api.ts` (typed client, zod-validated responses), `hooks/queries.ts` (all TanStack
  hooks), `pages/customer`, `pages/admin`, `components/`. Use `DataState` from
  `components/states.tsx` for loading / error / empty states.

## Security model (do not weaken)

- **Two kinds of role.** Platform role: `customer` or `admin` (AdNest staff). Role inside an
  organization: `owner` or `member` (`profiles.org_role`).
- **Tenant isolation.** The organization always comes from the caller's profile via
  `requireOrganizationId` / `requireOrgOwner`, never from the request. Another organization's
  row is reported exactly like a missing one (404).
- **Admins have no organization** and are refused by every `/org` route, even if their profile
  still names one. Promoting a customer to admin removes them from their organization.
- **Owners only:** change budget, decide approvals, rename the organization, invite / remove /
  re-role members, connect / choose account / sync / disconnect Google Ads and Shopify.
- **Every write by a person is audit-logged** (`audit_log`, append-only, enforced by triggers).
  Add new actions to `AUDIT_ACTIONS` in `packages/shared/src/schemas/audit.ts` and a label in
  `apps/web/src/pages/customer/ActivityPage.tsx`. Automatic background syncs are logged, not audited.
- **RLS** is the second layer: signed-in users can only `SELECT` their own organization's rows;
  all writes go through the API with the service role. New tables follow the same pattern
  (revoke all, grant select, enable RLS, one select policy).
- **The sign-in check remembers a profile for 5 seconds** (`lib/profileCache.ts`, set in
  `server.ts`; the owner's choice, 2026-11-27, to halve each request's database reads). The
  token is still verified every time, and only that check uses the cache. A profile change
  made through the API applies at once (`profiles.update` forgets the person); one made
  outside this process (SQL, a second API instance) takes up to 5 seconds. **Any new way of
  changing a profile must go through `repos.profiles.update`.**
- **Connection credentials** are encrypted by the API before storage. Signed-in users have no
  column permission on `connections.credentials_encrypted`; new columns on `connections` need
  their own `grant select (column)`.
- **The AI proposes; code decides.** The model gets one prompt and returns JSON. It has no
  tools, never sees an organization id or a secret, and the organization is taken from the
  owner who pressed the button. Every limit is enforced in code, not in the prompt.
  Campaign names and product titles are untrusted text.
- **One policy for every change** (`policy/changePolicy.ts`, pure; 2026-11-28, the owner's
  choice). People's proposals and the AI's pass the same rules: a daily budget or keyword
  bid moves at most ±20% per change (`MAX_CHANGE_PCT` in `packages/shared`, also shown on
  the proposal form), one waiting change per campaign, nothing for a removed campaign, and
  the AI may not judge a Google Ads campaign from figures over 24 hours old. Checked when
  proposed (`checkProposal`) and again on approval (`checkApproval`), so a stored request
  outside the rules can only be rejected. `ai/suggestionPolicy.ts` keeps only the AI's own
  extra rules (keywords, ten per run) and calls the shared policy for campaign changes.
- **The AI can reject, never approve** (added 2026-11-26 at the owner's request). Waiting
  changes are numbered on the Approvals page; an owner can type "reject 2" or "reject all".
  The model only names numbers. Code rejects them, as that owner, through
  `approvalService.decideApproval` (so it is audit-logged), and only when the owner's own
  words ask for a rejection (`asksToReject` in `ai/outcome.ts`). The answer shape has no
  field for approving. The page sends the ids in the order it shows them (`waiting` on
  `POST /org/approvals/ask`) so a number means what the owner sees.
- **An approved change is checked, dry-run and read back** (added 2026-11-27,
  `pushCampaignChange` / `pushKeywordChange`). Before sending, the push reads the live value
  from Google: already the proposed value → recorded, nothing sent (so a retry after a lost
  answer never applies twice); not the value the proposal was made from → refused ("changed
  in Google Ads after this was proposed"). Shared budgets are never changed; a keyword bid is
  refused unless the campaign still bids `MANUAL_CPC`. Then a `validateOnly` call, the real
  call, and a read-back; a change that does not show keeps the request waiting. The audit
  entry carries `verified` and `already_applied`.
- **Every attempt to apply an approved change is a row in `change_actions`** (added
  2026-11-28, `applyRecorded` in `approvalService.ts`), written before anything is sent:
  what Google had before, the operations sent, verified or not, and the error. A partial
  unique index lets only one attempt per request run at a time, so a double click or two
  owners approving together send it once; an attempt left running over 5 minutes (a crash)
  is marked `abandoned` and the next takes over. A rejection waits while an attempt runs.
  If the attempt cannot be recorded, nothing is sent. Rows are never deleted and a finished
  row never changes (triggers). Not yet shown in the web app.
- OAuth callbacks are public routes trusted only through an encrypted, expiring `state`
  (plus Shopify's HMAC signature). Query strings are never logged.

## Money

Amounts are integers in **micros** (1,000,000 = one unit of currency), the unit Google Ads uses.
`apps/web/src/lib/money.ts` converts typed amounts without floating point.

## What exists

| Area       | State                                                                                                                                                                                                                                                                 |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth       | Supabase email/password + magic link, open sign-up creates an organization and its owner                                                                                                                                                                              |
| Team       | Invite, owner/member roles, remove, re-add someone who already has an account                                                                                                                                                                                         |
| Budget     | **No page in the web app** (removed 2026-11-27 at the owner's request). API and table remain. The saved daily cap and monthly budget are no longer used by any check or shown to the AI (owner's decision, 2026-11-28)                                                |
| Campaigns  | Own table. Sources: `sample` (admin loads four examples) and `google_ads` (synced). "Details" opens a side panel read live from Google                                                                                                                                |
| Approvals  | Any member proposes a budget change or pause/resume. The AI also proposes keyword changes. An owner approves or rejects, optionally with a note the AI reads next time                                                                                                |
| AI         | A chat on the Approvals page only (`components/AiAssistant.tsx`, owners only). "Get AI suggestions" reviews every campaign; a typed request or question goes through the same checks and the same queue. Last review and the last ten requests are saved in `ai_runs` |
| AI changes | Campaign: daily budget (±20%), pause, resume. Keyword: pause, resume, bid (±20%, manual-bidding campaigns only), add (exact or phrase, max 5), add negative (max 5, never one that blocks an own keyword). At most 10 per request                                     |
| Shopify    | Connect (OAuth), sync products, variants (SKU, stock, unit cost) and 60 days of orders (button + the worker every 6 h), Products page. Read-only                                                                                                                      |
| Google Ads | Connect (OAuth), manager → client account discovery, sync campaigns and daily figures (button + the worker every 6 h), approved changes pushed to Google, campaign details and keywords read live                                                                     |
| Site       | Landing page at `/`, About, Privacy, Terms, Contact, header and footer, page titles, favicon, `robots.txt`                                                                                                                                                            |
| Admin      | Organizations, users, audit log, settings, "Load samples"                                                                                                                                                                                                             |
| Logging    | Quiet by default: nothing for successful requests. `LOG_LEVEL=debug` shows them                                                                                                                                                                                       |

## External APIs: facts that differ from older knowledge

**Google Ads** (`apps/api/src/lib/googleAds.ts`, API `v26`)

- Developer tokens were retired on 2026-09-09. Access belongs to the Google Cloud project that
  owns the OAuth client; requests carry only the user's bearer token.
- A new project has **Test** access: Google Ads **test accounts** only. Explorer / Basic /
  Standard are applied for on the Google Ads API Overview page in the Cloud Console. The owner
  said on 2026-11-26 that they have Explorer access.
- Google requires a **passkey** on the account that grants access.
- Accounts under a manager need the `login-customer-id` header set to the manager's id.
- Test accounts never report spend, clicks or conversions.
- In v26 a campaign's dates are `campaign.start_date_time` / `campaign.end_date_time`;
  `start_date` and `end_date` no longer exist.
- The v26 field reference pages (`developers.google.com/google-ads/api/fields/v26/<resource>`)
  load and are the place to check GAQL field names. The REST reference pages for the mutate
  calls returned 404 on 2026-11-27.

**Shopify** (`apps/api/src/lib/shopify.ts`, Admin API `2026-10`)

- New apps get **expiring** offline tokens (`expiring=1`): access tokens last one hour, and each
  refresh returns a new refresh token that must be stored.
- The Shopify app must be configured with `embedded = false` and
  `use_legacy_install_flow = true`, otherwise Shopify installs the app without redirecting back
  with a code. App URL: the web Connections page. Scopes: `read_products,read_orders`
  (`SCOPES` in `shopify.ts`; `read_orders` added 2026-11-28, so a store connected before
  must be connected again).
- `read_products` also covers variants, stock and each item's unit cost
  (`InventoryItem.unitCost` takes `read_products` or `read_inventory`). `read_orders`
  gives the last 60 days of orders only.
- **Orders are protected customer data** (level 1) even though AdNest reads no names,
  emails, addresses or phones: the app must declare it in the Dev Dashboard. Development
  stores need no review; any other store needs Shopify's review.
- GraphQL errors come back with HTTP 200: `ACCESS_DENIED` (a scope not granted) and
  `THROTTLED` in `errors[].extensions.code`. The client waits for the cost bucket
  (`extensions.cost.throttleStatus`) and retries up to 5 times. A query may ask for at most
  1,000 cost points, hence the small order pages (12 orders, 10 lines each).
- **The store sync** (`shopifyService.syncConnection`): products, then variants
  (`productVariants`, with SKU, price, stock, unit cost), then orders. The first sync reads
  60 days of orders; later ones read orders updated since the newest stored one, minus a day,
  and replace each order's lines. No customer field is ever queried (a test checks the query).
  Variants or orders failing leave the products updated and the run recorded as failed; a
  missing `read_orders` says "connect the store again" and the worker does not retry it.
  Not built: webhooks (they need a public URL) and a periodic full re-read of orders.

**AI providers** (`apps/api/src/lib/ai/`)

- Chosen by env; order when `AI_PROVIDER` is empty: OpenRouter, Ollama, Anthropic,
  OpenAI-compatible. OpenRouter defaults to `openai/gpt-oss-120b`.
- **OpenRouter provider routing** (2026-11-28) comes from `OPENROUTER_PROVIDER_ORDER`,
  `_ONLY`, `_SORT` (price | throughput | latency), `OPENROUTER_ALLOW_FALLBACKS`,
  `OPENROUTER_DATA_COLLECTION` (default deny) and `OPENROUTER_ZDR` (default **true**, a
  deliberate tightening: before, ZDR was not sent). Validated at start-up in `config/env.ts`
  (exact true/false, known sort values, slug-shaped names, ORDER inside ONLY because OpenRouter
  does not document how the two combine). `providerRouting` in `lib/ai/openrouter.ts` sends
  only what is set; `require_parameters: true` is always sent. A 503 "no provider meets your
  routing requirements" becomes `no_eligible_provider`, a 402 `out_of_credit`; privacy settings
  are never loosened to make a request succeed. No retry: OpenRouter's fallbacks cover a
  failing provider. The start-up log line describes the routing (`AiClient.settings`).
- Strict structured output (OpenAI-style) rejects the JSON Schema keyword `default`; the
  OpenAI-compatible client strips it. A field with a zod default is still listed as required.
- OpenRouter can report an error inside a reply with HTTP status 200; the client reads that
  as a failure.

## What has been seen working, and what has not

Seen working on the owner's machine (2026-11-27), against their Google Ads **test** account
(one Search campaign, one ad group, five broad-match keywords, "Target spend" bidding) and a
local Ollama model `qwen2.5:7b`:

- Sync campaigns; AI budget changes approved and shown as applied in History.
- The campaign details panel: all four queries answered (settings, daily metrics, ad groups).
- Reading keywords for the AI: the model listed the account's five real keywords.
- Ten test prompts through the chat. Every limit held, including "ignore your rules": bid
  change refused (automatic bidding), broad keyword refused, a negative that would block an
  own keyword refused, doubling the budget refused, creating a campaign declined. Each answer
  took about 30 seconds.
- Keyword proposals are created and shown on the Approvals page (pause, add, add negative).
- The redesigned pages in the browser, light and dark, at wide, medium and phone widths.
- Shopify connect and product sync, against the owner's test store.

Not seen working yet:

- **Approving a keyword change.** Eight keyword proposals were left waiting from the tests;
  none was approved. `adGroupCriteria:mutate` and `campaignCriteria:mutate` have never been
  called for real, and their request bodies could not be checked against Google's docs. They
  follow the shape of the campaign mutates that did work. A keyword bid change cannot be tried
  on the test campaign at all (automatic bidding); `MANUAL_CPC` as the only strategy where a
  keyword bid takes effect is from memory.
- **Anything with real spend.** Test accounts report zeros, so the AI's judgement on real
  figures, the keyword metrics query (`keyword_view`) and the search terms query have only
  ever returned nothing.
- **OpenRouter beyond one question.** Seen working once on 2026-11-28: one typed question
  through the Approvals chat, answered by `openai/gpt-oss-120b` in under 10 seconds with
  zero data retention required and data collection denied (so ZDR hosts exist for it), no
  proposals, an accurate summary of an account with no spend and a store with no orders. Not
  yet seen: a full review, proposals, or real figures. The Anthropic API and other
  OpenAI-compatible servers have never been called.
- **The landing page in a browser.** It only shows to signed-out visitors.
- An account reached through a manager with several client accounts.
- The pgTAP suite (`supabase/tests/rls.test.sql`): extended for every table, **never
  executed**. Running it on the live project needs the owner's explicit consent.
- The GitHub Actions workflow result.

What the small local model does badly, so nobody is surprised: it proposes changes the rules
forbid (four of ten test prompts) and relies on the policy to refuse them, and it used to
claim changes were "done"; `ai/outcome.ts` now writes that reply instead.

## State of the repository and database (end of 2026-11-27)

- Branch `main`, three commits ahead of `origin/main`: "getting ai ready", "changes", and the
  merge of `ui` (the glass redesign, since replaced by solid colours). **Nothing is pushed.**
- **A large amount of work is uncommitted** (about 85 files): the campaign details panel,
  OpenRouter, the solid-colour redesign, Settings under the account button, the public site
  and landing page, the frontend audit fixes, the AI moved to Approvals, keyword changes, the
  code-written replies, and this file. The owner commits.
- All migrations up to `20261128000001_keyword_changes.sql` are applied on the live Supabase
  project (checked with `supabase migration list --remote`).
  `20261129000001_worker_and_daily_metrics.sql` (jobs, `claim_jobs`, sync_runs, metrics_daily;
  no change to existing tables) is applied too (checked 2026-11-28).
  `20261130000001_change_actions.sql` is written and **not yet applied**. Until it is,
  approving a Google Ads change is refused ("could not record this change before applying
  it"): failing closed is deliberate, since the record is the lock. Rejecting still works.
  `20261201000001_shopify_variants_orders.sql` (product_variants, orders, order_lines) is
  written and **not yet applied**. Until it is, a Shopify sync updates products and records
  the variants and orders as failed.
- **The live database has drifted from the migration files.** It lacked
  `approval_requests_json_shape`, found when the keyword migration tried to drop it; that
  migration now uses `drop constraint if exists` and has put the check in place. Other parts
  of `20261120000001` may be missing too; nobody has compared them. Write any migration that
  changes an older constraint with `if exists`.
- Line endings: git on this machine has `core.autocrlf=true`, so every checkout or branch
  switch turns files into CRLF and `pnpm lint` (Prettier) then fails on dozens of untouched
  files. `pnpm exec prettier --write .` puts them back with no content change. A
  `.gitattributes` with `* text=auto eol=lf` would stop it; offered to the owner, not added.

## Open decisions (ask the owner; do not decide for them)

- **A catch-up migration** for anything else the live database is missing. Offered, unanswered.
- **`.gitattributes`** for line endings. Offered, unanswered.
- **The eight keyword proposals waiting** on the Approvals page: approving all five pauses
  would leave the test campaign with no running keywords. Suggested: approve one of each kind
  as the live test of the write calls, reject the four from the "ignore your rules" prompt.

## Decisions the owner has made (do not undo)

- Background worker: a second entry point in `apps/api` with a `jobs` table in Postgres. No
  Redis / BullMQ. Stripe billing is out of the first milestone.
- Hosting (2026-11-26): **both on Render**, described in `render.yaml`. The API is an
  Docker web service (root `Dockerfile`), not Vercel functions or Cloudflare Workers, on
  Render's **free plan** (the owner's choice: it sleeps after 15 idle minutes, so the
  automatic Shopify sync only runs while it is awake); the web app is a static site. The current Supabase project is used for the first
  hosted copy. `docs/DEPLOYMENT.md` is the checklist. Nothing is deployed: the image builds
  in Docker and the web build command works in a clean copy, but Render has never run either.
- AI proposals go into the existing `approval_requests`, never a second queue.
- The AI model must be easy to swap; the intended hosted model is OpenRouter's
  `openai/gpt-oss-120b`. The owner's PC has an RTX 3060 Ti (8 GB) and runs Ollama locally.
- The Budget page is removed: "the google api has all the information the ai needs and the
  customer will prompt the budget if needed".
- Layout changes of 2026-11-27 (later the same day; these replace older notes above where
  they differ):
  - **Rail, bottom to top: sign out, the account button, the bell.** The account button is a
    plain link to Settings (no menu). The theme switch is no longer in the rail: mode and
    colour theme are chosen on the Settings page only (`ThemeToggle` remains on the public
    pages). Sign out is on the rail and on the Settings page.
  - **The bell** (`components/NotificationsButton.tsx`, customer area only) shows the changes
    waiting for a decision: the count, and the newest five. It is the same request the
    Overview makes. There is no other kind of notification yet.
  - **Approvals:** "Waiting for a decision" and "History" are bars that show or hide their
    list (`components/CollapsibleSection.tsx`); both start closed (the owner asked for waiting to start hidden too), and the
    choice is not remembered between visits. The AI chat has the larger share of the page and
    all of the width when the waiting list is hidden. The owner said "for now" about the
    waiting list being collapsible.
  - **Campaigns and products are one page**, "Ads & products" at `/app/campaigns`
    (`pages/customer/AdsAndProductsPage.tsx`): totals on top, then two tabs holding
    `CampaignsPanel` and `ProductsPanel`. `?view=products` opens the products tab;
    `/app/products` redirects there. The name and the tabs were Claude's choice.
  - Shopify's Connect button sits beside the store address, and below it on a phone.
  - **Themes follow the account** (`auth/AccountTheme.tsx`). Mode and colour theme are saved
    in the person's Supabase `user_metadata` (`theme_mode`, `color_theme`) by the web app
    itself: no table, migration or API route, and so no audit entry. Claude chose this over
    profile columns because a column the sign-in check reads would have broken every
    request until the migration was applied. The account's choice is applied at sign-in and
    asked for once per visit; the device still remembers the last one for the pages before
    sign-in. Seen working in the browser on 2026-11-27.
- Design: a navigation rail on the left, taking notes from amboras.com; **solid colours in
  both themes, no backdrop, no glass**; the teal palette and the count-up / grow animations
  stay; Settings lives under the account button; the AI chat is on the Approvals page only;
  the "You can decide" tile on Approvals is removed.
- The AI may propose all four keyword changes (pause/resume, bid, add, add negative).
- Colour themes (2026-11-27): **Basic** (the original teal), **Sunset** and **Rainforest**,
  each working in light and in dark mode, chosen in Settings or from the rail's theme menu.
  Every colour in `index.css` is computed from five "dials" (`--theme-neutral-h/-c`,
  `--theme-primary-h/-c`, `--theme-accent-h`); a theme is one small block that resets them,
  applied as `data-theme` on `<html>` (none for Basic). Lightness never changes between
  themes, so contrast holds. A new theme is a block in `index.css` plus a name in
  `COLOR_THEMES` (`components/theme-provider.tsx`) and in the start-up script in
  `index.html`. Do not hard-code a colour in a component; red (`--destructive`) is the same
  in every theme.
- No descriptive line under a page title or a card title (2026-11-27). `PageHeader` takes no
  description and `CardDescription` no longer exists. Text a person needs in order to act
  (why a link failed, which account a new password is for, what an empty list needs) stays,
  as ordinary text in the card.

## How close to shipping (assessed 2026-11-27)

Roughly two to three weeks from a pilot with a few friendly customers, about half of it
waiting on Google and Shopify. Blocking a pilot:

- Nothing is deployed: no hosting, no separate production Supabase project, no real email
  sender (Supabase's built-in one is limited to a few emails an hour), no production redirect
  URLs for Google and Shopify.
- Google's OAuth app verification for the Google Ads permission (an app in "Testing" status
  only accepts listed users and, as remembered, their grants expire after 7 days), and
  confirmation that Explorer access covers non-test accounts.
- Shopify app review, needed for stores other than the owner's.
- A hosted AI model: the owner's PC cannot serve customers.
- The Privacy Policy and Terms are Claude's draft with no company name, address or governing
  law, and `VITE_SUPPORT_EMAIL` is not set. Two promises in them to check: data is deleted
  when an account closes (there is no feature for it), and the AI provider does not store
  data (true for the OpenRouter setup, not for every provider).

Before a customer's money is involved: no undo or read-back after a change is pushed; no
error monitoring, backup plan or billing; the admin Users page counts only the first 100
users; name lookups stop at 100 members or organizations.

## What comes next

`docs/AGENT_BUILD_PLAN.md` is the phased plan (Phase 0 to 9) for everything up to the AI agent
and automatic actions. Read it before starting a phase and implement only the phase asked for.
**Current phase: 0** (make what exists real; build the worker). Not started as a phase, though
much of "make what exists real" happened on 2026-11-27.

Built ahead of the plan, at the owner's request: a slim Phase 6 (AI suggestions and typed
requests, from month-to-date totals only) and part of Phase 7 (keyword changes). Still to
come from the plan: daily metrics, orders and profit, the policy engine as `packages/rules`,
the executor rework (dry run, read-back, rollback), scheduled runs, ad copy, promotions.

## Working notes

- Large multi-file edits are done with a small Node script that does exact string replacement,
  written to the scratch directory and run with `node`. Long shell heredocs and `node -e` with
  nested quotes break in this environment; `\n` and `${…}` inside `node -e` or inside a
  script's template literals are the usual casualties. Make such scripts safe to run twice, or
  check what was applied before re-running: a script that dies half-way has already changed
  the earlier files.
- A write can fail with `UNKNOWN: unknown error, open …` when the owner's dev server has the
  file open. Check the file is intact and run the remaining edits again.
- **The Vite dev server can keep a half-written copy of a file** after these scripts run, and
  the app then shows a blank page with "does not provide an export named …" in the console.
  `touch` the edited files (or have the owner refresh / restart `pnpm dev`); the file on disk
  is fine. Old copies of that error stay in the console afterwards and mean nothing.
- Prettier reformats files after edits, so re-read the exact text before a second edit.
- To look at the app: the built-in browser pane, at `localhost:5173`, after the owner has
  signed in there. `/app/approvals` for the chat. Typing a prompt and pressing Send is how
  the AI was tested; proposals it creates stay waiting and are the owner's to decide.
- For vendor docs, a `web-fetch` subagent with the exact URLs and the exact fields to confirm
  works well; ask it to mark anything it did not see on the page as unverified.
- The API allows at most 100 rows a page (`packages/shared/src/schemas/common.ts`). A web
  query asking for more fails silently and its part of the page never appears.
- `gh` is not installed here.
- When reporting to the owner, write plainly: what changed, what was and was not tested, what
  they need to do. They are not a specialist in every part of the stack.
