# AdNest architecture reference

Moved from the working context file on 2026-12-12 (full text, nothing removed). The short boundaries live in CLAUDE.md.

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
  `openrouter.ts`, `embeddings.ts`, `index.ts` (`createAiClientFromEnv`). **Import only from `lib/ai`; nothing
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
  (`index.ts`: `selectKnowledge`, `overdueFacts`, `knowledgeForPrompt`), vector search
  (`search.ts`: `createKnowledgeSearch`; vectors in `knowledge_embeddings`, pgvector).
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
