# Flight Plans — design (2026-12-15)

## Intent

An owner who knows nothing about Google Ads should be able to approve a new campaign because
they can see why it is built the way it is. "Flight Plans" are today's campaign plans
(`campaignPlanService`, `planning/`, `PlanEditor`, the approve / create-paused / launch flow),
extended with evidence, a forecast from real figures, and a review layout that reads like a
professional media plan. An evolution, not a rewrite (`docs/DECISIONS.md`, 2026-12-15).

## Goals

- Each plan presents: goal, business outcome, location, budget, campaign type, bidding,
  keyword themes, negative keyword strategy, ad groups, ad messaging, landing page, research
  summary, market evidence, forecast, risks, confidence, launch checklist, approval state.
- Plans are fed the Account Brain, Niche Intelligence, Opportunity Radar and the account's own
  search-term history.
- Every strategy choice shows the evidence behind it.

## Non-goals / anti-goals

- No Keyword Planner or Google forecast call: it needs Basic API access, AdNest has Explorer
  (`docs/VENDOR_NOTES.md`). The forecast says so. (Owner's choice A, 2026-12-15.)
- The model never writes a figure: no forecast value, money, percentage or count in its words.
- Code still decides budget, bidding eligibility, tracking requirements, locations, landing page
  and safety checks, unchanged (`planning/searchPlan.ts`, `planning/editPlan.ts`).
- No new table, route or approval path. No change to what is sent to Google Ads.

## Approaches

1. **Extend the stored plan JSON (picked).** New optional keys on `searchCampaignPlanSchema`;
   old plans parse unchanged and show "no evidence recorded". No migration. Edits keep the keys
   (the edit spreads the stored plan); the forecast is worked out again on every edit because
   keywords and budget can change.
2. A new `flight_plans` table or a jsonb column: cleaner split, but a migration, grants and
   repository work for data that only ever travels with its plan.
3. Compute evidence at read time: always fresh, but the plan would no longer show what it was
   built from, and every list read would run the audit and research loads.

## Design

### Shared schema (`packages/shared/src/schemas/campaignPlan.ts`), all optional

- `business_outcome: string` — AI words, what success means for the business.
- `keyword_themes: Array<{ theme, why, ad_groups: string[], evidence_ids: string[] }>` — AI.
- `negative_strategy: string` — AI words.
- `research_summary: string` — AI words.
- `evidence: Array<PlanEvidence>` — code. `{ id, source: 'account_brain' | 'niche_intelligence'
  | 'opportunity' | 'account_history', label, detail, kind: ValueKind, url | null,
  checked_at | null, supports: PlanTopic[] }`, topics `budget | bidding | tracking | location |
  landing_page | keywords | negatives | messaging | risk`.
- `forecast: PlanForecast` — code. Figures use the Competitive Map's `mapFigureSchema`
  (value / kind / note; null value = unknown with the reason).

### Evidence (code, `planning/flightEvidence.ts`, pure)

- Account Brain: monthly budget (budget), conversion tracking status and conversions (bidding,
  tracking), locations (location), website (landing page), competitors (messaging). Unknown
  facts are not evidence.
- Niche Intelligence (newest finished snapshot): each finding, mapped by category
  (keyword_themes / search_intent / search_demand → keywords; competitor_positioning /
  competitor_offers → messaging; cpc_pressure → bidding, budget; seasonality → budget;
  policy / niche_considerations → risk), with its first source's url and checked time. Up to 12.
- Opportunities: keyword_opportunity → keywords; search_term_waste → negatives;
  tracking_problem → tracking; budget_constraint → budget; others → risk. Up to 8.
- Account history: the forecast's matched search terms (keywords).

### Forecast (code, `planning/forecast.ts`, pure)

Matches the plan's keywords against the last 30 days of synced search terms (exact = same
words; phrase = keyword words in order inside the term).

- Matched clicks, cost, conversions over 30 days: reported (Google, through the sync).
- Cost per click = cost ÷ clicks: derived, needs ≥ 20 matched clicks.
- Conversion rate = conversions ÷ clicks: derived, needs ≥ 20 clicks and tracking recording.
- Clicks a day = daily budget ÷ cost per click: estimated.
- Conversions a day = clicks a day × conversion rate: estimated.
- Cost per conversion = cost per click ÷ conversion rate: estimated.
- Most spend in a month = daily budget × 30.4: derived.
- Keywords with history: n of N. Searches that already reach other campaigns: listed as a risk
  (the new campaign competes with them).
- `google_forecast: { available: false, why }`.

Anything below its threshold is null with the reason. Never zero for unknown.

### AI (`ai/campaignPlanPrompt.ts`)

The model additionally receives Account Brain business facts (competitors, top products),
Niche Intelligence findings (id, category, basis, observation) and opportunities (id, type,
title) as text, plus the matched search terms (text only, no figures). It also writes
`business_outcome`, `keyword_themes` (citing evidence ids), `negative_strategy` and
`research_summary`. Code (`planning/searchPlan.ts`): trims and caps lengths, drops any
sentence with a digit or a money or percent sign, drops evidence ids that do not exist and
ad-group names that are not in the plan, keeps at most 8 themes.

### Risks and confidence

`planChecks` stays as is. After it, code adds: a risk reason when matched searches already
come from other campaigns, a confidence reason saying what the forecast is based on (or that
there is no history).

### Wiring

`createCampaignPlanService` gets optional deps `brain(orgId)` and `opportunities(orgId)`; it
reads `marketResearch.latest` and `keywordData.listSearchTermDaysSince` through repos it
already receives. `attentionService` and `opportunityService` get an organization-id
variant (as `accountBrain.brainFor`). Autopilot's writer gets the brain and research but not
opportunities (`shortcut:` comment). A load that fails is logged and the plan is written
without that evidence.

### Web (`CampaignPlansPanel.tsx`)

"Plan" becomes "Flight Plan" on the Campaigns page. `PlanDetails` becomes a media-plan review:
header (goal → business outcome, status); strategy table (campaign type, budget, bidding,
tracking, location, landing page: choice, why, evidence chips); keyword themes and negative
strategy; ad groups and messaging; research summary and market evidence (sources, dates);
forecast (each figure with its kind; unknown with why; the Google forecast note); risks and
confidence; launch checklist. Actions unchanged: Edit, Create in Google Ads (paused), Discard
or reject, Launch when allowed. Release note added.

## Left to the builder

Exact wording, thresholds' constants, visual layout inside the existing Card/Badge components.
