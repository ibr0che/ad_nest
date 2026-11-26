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
  pages. Never print the password.
- **You do not run the dev servers.** The owner runs `pnpm dev` (API on :4000, web on :5173).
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
Docker), `pnpm db:migrate`, `pnpm db:seed`.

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
- `apps/api/src/lib/ai/` — the model providers. `client.ts` is the contract (`AiClient`,
  `AiError`); `ollama.ts`, `anthropic.ts`, `openaiCompatible.ts` and `openrouter.ts` (a thin wrapper
  around the previous one, default model `openai/gpt-oss-120b`) implement it;
  `index.ts` holds the provider list and `createAiClientFromEnv`. **Nothing outside this
  folder may import a provider** (a test enforces it). A new model provider is one file here,
  one entry in the list, and its env variables.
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
- **Connection credentials** are encrypted by the API before storage. Signed-in users have no
  column permission on `connections.credentials_encrypted`; new columns on `connections` need
  their own `grant select (column)`.
- **The AI proposes; code decides.** The model gets one prompt and returns JSON. It has no
  tools, never sees an organization id or a secret, and the organization is taken from the
  owner who pressed the button. Every limit is enforced in `ai/suggestionPolicy.ts`, not in
  the prompt. Campaign names and product titles are untrusted text.
- OAuth callbacks are public routes trusted only through an encrypted, expiring `state`
  (plus Shopify's HMAC signature). Query strings are never logged.

## Money

Amounts are integers in **micros** (1,000,000 = one unit of currency), the unit Google Ads uses.
`apps/web/src/lib/money.ts` converts typed amounts without floating point.

## What exists

| Area       | State                                                                                                                                                                                                                                                                                                           |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Auth       | Supabase email/password + magic link, open sign-up creates an organization and its owner                                                                                                                                                                                                                        |
| Team       | Invite, owner/member roles, remove, re-add someone who already has an account                                                                                                                                                                                                                                   |
| Budget     | **No page in the web app** (removed 2026-11-27 at the owner's request). API and table remain; saved caps still limit AI suggestions                                                                                                                                                                             |
| Campaigns  | Own table. Sources: `sample` (admin loads four examples) and `google_ads` (synced)                                                                                                                                                                                                                              |
| Approvals  | Any member proposes a budget change or pause/resume; the AI also proposes keyword changes (pause/resume, bid ±20%, add exact/phrase, add negative); an owner approves or rejects                                                                                                                                |
| AI         | A chat on the Approvals page (`components/AiAssistant.tsx`, owners only). Owner presses "Get AI suggestions": budget (±20%) or pause/resume proposals; code computes the figures and evidence; last review saved in `ai_runs`. "Ask the AI" box: the owner types a request or question, same checks, same queue |
| Shopify    | Connect (OAuth), sync products (button + automatic every 6 h), Products page                                                                                                                                                                                                                                    |
| Google Ads | Connect (OAuth), manager → client account discovery, sync campaigns (button), approved changes pushed to Google, campaign details read live (settings, last 30 days, ad groups)                                                                                                                                 |
| Admin      | Organizations, users, audit log, settings, "Load samples"                                                                                                                                                                                                                                                       |
| Logging    | Quiet by default: nothing for successful requests. `LOG_LEVEL=debug` shows them                                                                                                                                                                                                                                 |

## External APIs: facts that differ from older knowledge

**Google Ads** (`apps/api/src/lib/googleAds.ts`, API `v26`)

- Developer tokens were retired on 2026-09-09. Access belongs to the Google Cloud project that
  owns the OAuth client; requests carry only the user's bearer token.
- A new project has **Test** access: Google Ads **test accounts** only. Explorer / Basic /
  Standard are applied for on the Google Ads API Overview page in the Cloud Console.
- Google requires a **passkey** on the account that grants access.
- Accounts under a manager need the `login-customer-id` header set to the manager's id.
- Test accounts never report spend, clicks or conversions.

**Shopify** (`apps/api/src/lib/shopify.ts`, Admin API `2026-10`)

- New apps get **expiring** offline tokens (`expiring=1`): access tokens last one hour, and each
  refresh returns a new refresh token that must be stored.
- The Shopify app must be configured with `embedded = false` and
  `use_legacy_install_flow = true`, otherwise Shopify installs the app without redirecting back
  with a code. App URL: the web Connections page. Scope: `read_products`.

## Not verified yet

- **AI: seen working with Ollama only.** On 2026-11-27 the owner's app showed real answers
  from a local `qwen2.5:7b` model: reviews, typed requests, proposals created and approved.
  Never called for real: the Anthropic API, OpenRouter (the owner's intended provider) and
  any other OpenAI-compatible server. OpenRouter's model name, request shape, routing options
  and error replies were checked against its reference on 2026-11-27; OpenAI's request and
  reply fields on 2026-11-26 (its error body and status codes are from memory). Ollama's
  error replies and the `done_reason` value `length` are from memory. A failure is logged
  with its kind and recorded in `ai_runs`.
- **Google Ads: seen working against the owner's test account** on 2026-11-27: a synced
  campaign, AI budget changes approved and shown as applied, and the campaign details panel
  (settings, last 30 days, one ad group) reading live. Test accounts report no activity, so
  nothing with real spend, clicks or conversions has been seen, and an account reached
  through a manager with several clients has not been tried. Field names in every GAQL query
  were checked against Google's v26 field reference on 2026-11-27.
- **Keyword changes have never run against Google.** The queries' field names were checked
  against Google's v26 field reference on 2026-11-27, but whether `keyword_view` and
  `search_term_view` accept those metrics, and the `adGroupCriteria:mutate` /
  `campaignCriteria:mutate` request bodies, could not be confirmed (those pages returned 404)
  and follow the shape of the campaign mutates that did work. `MANUAL_CPC` as the only
  strategy where a keyword bid takes effect is from memory.
- In v26 a campaign's dates are `campaign.start_date_time` / `campaign.end_date_time`;
  `start_date` and `end_date` no longer exist.
- The pgTAP suite (`supabase/tests/rls.test.sql`) has been extended for every table but has
  **never been executed**. Running it on the live project needs the owner's explicit consent.
- The GitHub Actions workflow result has not been checked.
- Shopify connect and product sync **do** work against the owner's test store.

## Pending for the owner

- The live database had drifted from the migration files: it lacked
  `approval_requests_json_shape`, found on 2026-11-27 when `20261128000001_keyword_changes.sql`
  (now applied) tried to drop it. Other parts of `20261120000001` may be missing too; nobody
  has compared them. Write migrations that change old constraints with `if exists`.
- Apply migrations `20261125000001_ai_suggestions.sql`, `20261126000001_ai_reviews.sql` and
  `20261127000001_ai_requests.sql` (`pnpm db:migrate`) **before running this code**. Without
  the third, "Ask the AI" still answers and proposes, but the conversation is not saved. Without the second, suggestions still
  work but the last review is not saved or shown after a reload. Without the first: the API now reads `source`, `reason` and `evidence` from `approval_requests`, so
  the Approvals page fails until they exist. Then set `OPENROUTER_API_KEY` (the owner's choice since 2026-11-27: OpenRouter with `openai/gpt-oss-120b`; it is used ahead of the others once set), `OLLAMA_MODEL`, `ANTHROPIC_API_KEY` or `OPENAI_MODEL` in `apps/api/.env` (see `.env.example`; `AI_PROVIDER` picks one when several are set).
- Apply migration `20261124000001_google_ads_accounts.sql` if it is not applied yet.
- Disconnect and reconnect Google Ads once (the old connection predates manager-account handling),
  then try **Sync now**.
- Uncommitted work at the time of writing: re-adding members, automatic Shopify sync, Google
  campaign sync and push, this file.

## What comes next

`docs/AGENT_BUILD_PLAN.md` is the phased plan (Phase 0 to 9) for everything up to the AI agent
and automatic actions. Read it before starting a phase and implement only the phase asked for.
**Current phase: 0** (make what exists real; build the worker). Not started.

Built ahead of the plan, at the owner's request: a slim version of Phase 6 (AI suggestions from
a button). It works from month-to-date totals only. Still to come from the plan: daily
metrics, orders and profit, the policy engine as `packages/rules`, the executor rework
(dry run, read-back, rollback), scheduled runs, ad copy, promotions.

Decided with the owner: the background worker is a second entry point in `apps/api` using a
`jobs` table in Postgres (no Redis / BullMQ); Stripe billing is out of the first milestone;
AI proposals go into the existing `approval_requests`, never a second queue.

Not in the plan, still needed before a real customer: deployment (hosting, a separate
production Supabase project, real email (SMTP), production redirect URLs for Google and
Shopify, Shopify app review).

## Working notes

- Large multi-file edits are done with a small Node script that does exact string replacement,
  written to a scratch directory and run with `node`. Long shell heredocs and `node -e` with
  nested quotes break in this environment.
- Prettier reformats files after edits, so re-read the exact text before a second edit.
- `gh` is not installed here.
- When reporting to the owner, write plainly: what changed, what was and was not tested, what
  they need to do. They are not a specialist in every part of the stack.
