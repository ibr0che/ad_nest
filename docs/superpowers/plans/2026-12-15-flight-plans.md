# Flight Plans Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Extend campaign plans into Flight Plans: evidence from the Account Brain, Niche Intelligence, opportunities and search-term history, an account-history forecast, and a media-plan review layout.

**Architecture:** New optional keys on the stored plan JSON (no migration). Two pure modules in `apps/api/src/planning/` build evidence and the forecast; `campaignPlanService` loads the inputs, passes text-only context to the model, checks the model's new words, and recomputes the forecast on edit. The web `PlanDetails` is rebuilt as a media-plan review.

**Tech Stack:** TypeScript, zod 4, Express 5, Vitest, React 19, Tailwind 4, shadcn/ui.

**Spec:** `docs/superpowers/specs/2026-12-15-flight-plans-design.md`

## Global Constraints

- Never commit or push; never run dev servers, migrations, seeds or anything that loads `.env`.
- Money is integer micros. Unknown figures are `null` with a reason, never zero.
- The model never writes a figure: code drops any sentence of its new prose with `[0-9$€£%]`.
- Budget, bidding, tracking, location, landing page and safety decisions stay unchanged.
- Every new key on `searchCampaignPlanSchema` is `.optional()`; old plans must still parse.
- Forecast thresholds: `FORECAST_MIN_CLICKS = 20`; month = `30.4` days; history = last 30 days.
- No Google forecast call: `google_forecast.available` is always `false`, with the Basic-access reason.
- Checks: `pnpm exec eslint apps packages`, `pnpm exec prettier --check apps packages`, `pnpm typecheck`, `pnpm test`, placeholder `pnpm build`.

## Review Focus

- A plan written before this change (no new keys) opens, edits and proposes as before → Task 1 schema test, Task 4 edit test.
- Account with no search-term history → every forecast figure null with a reason, none zero → Task 2.
- Tracking not recording → conversion figures null even with clicks → Task 2.
- Model cites an evidence id or ad-group name that does not exist, or writes a number → dropped → Task 3.
- Brain, research or opportunity load throws → plan still written, without that evidence → Task 4.

---

### Task 1: Shared schema

**Files:**

- Modify: `packages/shared/src/schemas/campaignPlan.ts`
- Test: `packages/shared/src/schemas/campaignPlan.test.ts`

**Interfaces:**

- Produces: `PLAN_TOPICS`, `PlanTopic`, `planEvidenceSchema`/`PlanEvidence`, `planForecastSchema`/`PlanForecast`, `keywordThemeSchema`/`KeywordTheme`; optional plan keys `business_outcome`, `keyword_themes`, `negative_strategy`, `research_summary`, `evidence`, `forecast`.
- `PlanForecast = { history_days: 30, keywords_with_history: int, keywords_total: int, matched_clicks, matched_cost_micros, matched_conversions, cost_per_click_micros, conversion_rate, clicks_per_day, conversions_per_day, cost_per_conversion_micros, max_month_spend_micros: MapFigure, overlap_campaigns: string[], google_forecast: { available: false, why: string } }` (reuse `mapFigureSchema` from `competitiveMap.ts`).

- [ ] Test `parses a plan without Flight Plan keys` and `keeps the Flight Plan keys` (round-trip a plan with one evidence item and a forecast).
- [ ] Add the schemas; run `pnpm --filter @adnest/shared test`, expect PASS.

### Task 2: Forecast and evidence (pure)

**Files:**

- Create: `apps/api/src/planning/forecast.ts`, `apps/api/src/planning/flightEvidence.ts`
- Test: `apps/api/src/__tests__/flightPlan.test.ts`

**Interfaces:**

- `matchesKeyword(term: string, k: PlanKeyword): boolean` — exact: same normalized words; phrase: keyword words in order inside the term.
- `forecastPlan(input: { keywords: PlanKeyword[]; dailyBudgetMicros: number | null; terms: SearchTermDay[]; campaignNames: Map<string, string>; trackingRecording: boolean; currency: string }): PlanForecast`
- `buildEvidence(input: { brain: AccountBrain | null; research: MarketResearch | null; opportunities: Opportunity[]; forecast: PlanForecast; matchedTerms: string[] }): PlanEvidence[]` — ids `brain:<field>`, `niche:<n>`, `opp:<id>`, `history:terms`; category/type → topics per the spec; at most 12 niche, 8 opportunity.

- [ ] Tests: `no history → all figures null with notes`; `19 clicks → cost per click null`; `cost per click derived, clicks a day estimated from budget`; `conversions null when tracking not recording`; `phrase matches words in order, exact matches whole term`; `overlap lists the campaigns the matched terms came from`; `evidence maps niche categories and opportunity types to topics`; `unknown brain facts are not evidence`.
- [ ] Implement; run `pnpm --filter @adnest/api exec vitest run src/__tests__/flightPlan.test.ts`, expect PASS.

### Task 3: Model words and their checks

**Files:**

- Modify: `apps/api/src/ai/campaignPlanPrompt.ts`, `apps/api/src/planning/searchPlan.ts`
- Test: `apps/api/src/__tests__/flightPlan.test.ts`

**Interfaces:**

- `modelCampaignPlanSchema` gains `business_outcome`, `negative_strategy`, `research_summary` (string, default `''`) and `keyword_themes` (array of `{ theme, why, ad_groups: string[], evidence_ids: string[] }`, default `[]`).
- `checkFlightWords(parsed, { evidenceIds: Set<string>; adGroupNames: Set<string> }): { business_outcome?, negative_strategy?, research_summary?, keyword_themes? }` in `searchPlan.ts`. Caps: outcome 300, negative strategy 500, research 1000, theme 80, why 300, 8 themes. Empty after checks → key omitted.
- Prompt: describe the four new fields, the `evidence` list in data, and "never write a number".

- [ ] Tests: `drops sentences with digits or money`; `drops unknown evidence ids and ad groups`; `caps themes at 8`.
- [ ] Implement; run the test file, expect PASS.

### Task 4: Service wiring

**Files:**

- Modify: `apps/api/src/services/campaignPlanService.ts`, `attentionService.ts` (add `attentionFor(organizationId)`), `opportunityService.ts` (add `opportunitiesFor(organizationId)`), `apps/api/src/routes/index.ts`, `apps/api/src/autopilot/stack.ts`
- Test: `apps/api/src/__tests__/campaignPlans.test.ts`, `campaignPlanEdits.test.ts`

**Interfaces:**

- `CampaignPlanDeps` gains `brain?: (orgId) => Promise<AccountBrain>` and `opportunities?: (orgId) => Promise<Opportunity[]>`; repos pick adds `marketResearch`, `keywordData`.
- `generateFor`: loads brain, research (finished only), opportunities, 30-day search terms, each in a logged try; builds forecast and evidence; passes `evidence` (id, label, detail) and matched terms (text) to the model; sets the new keys; adds risk reason for overlap and a confidence reason for the forecast basis.
- `edit`: recomputes `forecast` from the edited keywords and budget; keeps the other keys.

- [ ] Tests: `a generated plan carries evidence and a forecast`; `a failing brain load still writes the plan`; `an edit recomputes the forecast`; `an old plan without the keys edits as before`.
- [ ] Implement; run `pnpm --filter @adnest/api test`, expect PASS.

### Task 5: Media-plan review (web)

**Files:**

- Modify: `apps/web/src/pages/customer/CampaignPlansPanel.tsx`, `apps/web/src/lib/releaseNotes.ts`
- Test: `apps/web/src/__tests__/campaignPlans.test.tsx`

- [ ] Rebuild `PlanDetails`: header (goal, business outcome); strategy table (type, budget, bidding, tracking, location, landing page — choice, why, evidence for its topic); keyword themes + negative strategy; ad groups and messaging; research summary + market evidence with source links and dates; forecast (figure, kind, note; Google forecast note); risks and confidence; launch checklist. "View plan" → "View Flight Plan". Old plans: "No evidence recorded for this plan."
- [ ] Tests: `shows forecast figures with their kind and unknown reasons`; `shows evidence under the strategy choice it supports`; `an old plan shows no evidence recorded`.
- [ ] Release note `2026-12-15-flight-plans`.
- [ ] Run `pnpm --filter @adnest/web test`, expect PASS.

### Task 6: Full checks and docs

- [ ] Update `docs/FEATURES.md` (Campaign plans section) and `docs/TEST_STATUS.md` ("To test next").
- [ ] Run eslint, prettier, typecheck, test, placeholder build; all PASS. Name the changed files; do not commit.
