# AdNest Google Ads expert: Phase 1 audit and plan

Written 2026-11-28 against the working tree (uncommitted work included). Phase 1 only: nothing
in the code was changed.

## 1. What exists today

| Area                       | State                                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AI provider                | Swappable (`apps/api/src/lib/ai/`): OpenRouter, Ollama, Anthropic, OpenAI-compatible behind one `AiClient.generate({ system, user, schema })` contract. Intended hosted model OpenRouter `openai/gpt-oss-120b` (zero data retention); local `qwen2.5:7b` for development. Anthropic never tried.                                                                                                                    |
| How the AI is used         | One prompt, JSON back, no tool calling, zod-validated. Three uses: campaign/keyword suggestions and typed requests (`ai/suggestionPrompt.ts`, `services/aiSuggestionService.ts`), ad ideas (`ai/adConcepts.ts`, 8 curated concepts), landing-page text.                                                                                                                                                             |
| Calculations               | Already in code, not the model: `ai/suggestionMetrics.ts` (every ratio shown to the model), `metrics/` (periods, business summary, product mapping, attention), `rules/` (stock, contribution, creative fatigue).                                                                                                                                                                                                   |
| Google Ads reads (API v26) | Sync: campaigns, daily campaign figures (90 then 14 days), `shopping_performance_view`, ad final URLs. Live (never stored): campaign details, ad groups, keywords + `keyword_view` figures, negatives, `search_term_view` (costliest terms only go to the model), RSAs. Not read: conversion actions, budget-limited status, Google's recommendations, assets, audiences, locations, asset groups, Merchant Center. |
| Google Ads writes          | Campaign budget, campaign pause/resume, keyword pause/resume/bid/add, negative add, RSA create (PAUSED). Each: read live value, `validateOnly`, real call, read-back, row in `change_actions`. Only budget and RSA create have been seen working; keyword writes are unverified. No campaign, ad-group, asset or bidding-strategy creation.                                                                         |
| Shopify                    | Products, variants (cost, stock), 60 days of orders; webhooks; deterministic product mapping (confirmed / likely / uncertain; only confirmed carries money).                                                                                                                                                                                                                                                        |
| Merchant Center            | Not built.                                                                                                                                                                                                                                                                                                                                                                                                          |
| Recommendation system      | AI proposals and AdNest rule proposals, both into `approval_requests` (`source`: person / ai / rule), one shared policy, owner approves. Attention card ranks issues.                                                                                                                                                                                                                                               |
| Database                   | 21 tables (organizations, profiles, audit_log, campaigns, approval_requests, change_actions, connections, products, variants, orders, order_lines, metrics_daily, product_metrics_daily, product_mappings, campaign_landing_pages, ad_drafts, landing_page_drafts, ai_runs, jobs, sync_runs, budget_settings). RLS select-only on all.                                                                              |
| Background jobs            | `jobs` table + worker (`worker/runner.ts`), Google and Shopify syncs, rules and mapping after each sync.                                                                                                                                                                                                                                                                                                            |
| Knowledge / retrieval      | **None.** Google Ads knowledge lives only in prompt text and model memory.                                                                                                                                                                                                                                                                                                                                          |
| Safety                     | `policy/changePolicy.ts` (±20%, one waiting change per campaign, stale-data and minimum-click limits, RSA rules), checked on propose and approve; AI can reject but never approve; tenant always from the profile.                                                                                                                                                                                                  |
| Audit                      | `audit_log` for every person's write; automatic work logged, not audited.                                                                                                                                                                                                                                                                                                                                           |
| AI feedback collection     | Partial: each request's approve/reject, the owner's `decision_note`, `change_actions` outcome. `ai_runs` deliberately stores **no prompts, replies or context**, only counts, tokens and duration. Nothing links a proposal to the context the model saw, and nothing measures performance afterwards.                                                                                                              |
| Tests                      | 42 API test files (Vitest, in-memory fake repositories), web tests, pgTAP RLS suite (never run). **No model evaluation**: tests use fake AI answers.                                                                                                                                                                                                                                                                |

## 2. Gaps against the target, and risks

**Gaps (largest first):** no knowledge layer that separates documented fact from AdNest
strategy; no business profile (industry, goal, margin, service area), so the AI cannot plan a
new business; no campaign plan object or campaign creation; no account audit beyond the
attention card; no reads of conversion tracking, budget-limited status or Google's
recommendations (each must be confirmed in the v26 field reference first); no system
confidence score (limits are hard thresholds only); no training-data record; no model
benchmark; no Advisor / Copilot / Autopilot modes (Copilot is effectively the only mode).

**Performance risks:** campaign details, keywords and search terms are read live from Google on
every AI request (slow, and quota-bound at scale); search terms are not stored, so trends
cannot be computed; admin lists stop at 100.

**Security / safety risks to keep in view:** model tool-calling would break the current
"no tools" rule; storing prompts and context for training conflicts with today's privacy
promise and the Privacy page; campaign creation is the first write that can start new spend,
so PAUSED-only plus a separate explicit launch is mandatory; keyword writes are still
unverified against Google.

## 3. How the requested layers map onto AdNest

| Layer                    | Where it goes                                                                                                                                                                                                                                                                             | New or existing            |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Knowledge                | `apps/api/src/knowledge/`: versioned entries, each `{ id, topic, kind: 'google_fact' \| 'adnest_strategy', text, source_url, retrieved_at, last_checked, api_version? }`, chosen by topic in code (no vector database at first; pgvector later only if it is needed and the owner agrees) | New                        |
| Calculations             | `metrics/`, `ai/suggestionMetrics.ts`, plus a confidence calculator from data volume, freshness, mapping quality and conversions                                                                                                                                                          | Extend                     |
| Tools                    | A read-only registry (`apps/api/src/tools/`) of named, permission-classed functions over the synced data. **Code decides which run and passes their results in the prompt**; the model does not call them. Model tool-calling is an owner decision (see 5).                               | New                        |
| Reasoning                | The existing `AiClient`, with task-specific prompts that cite knowledge ids and separate facts from recommendations                                                                                                                                                                       | Extend                     |
| Safety                   | `policy/changePolicy.ts` stays the single gate; new action types (campaign create, ad group create, bidding change) get their own rules there                                                                                                                                             | Extend                     |
| Execution                | `googleAdsSyncService` push functions, same check → dry run → write → read-back → `change_actions` pattern                                                                                                                                                                                | Extend                     |
| Feedback / training data | New `ai_recommendations` record linking context summary, knowledge ids, model, proposal, decision, edit, executed action and outcome windows (1/7/14/30 days)                                                                                                                             | New (needs owner decision) |
| Evaluation               | `apps/api/eval/`: versioned scenario files (training / validation / evaluation split, evaluation never trained on), a runner that calls any configured model and scores policy compliance, structured validity, "not enough evidence" behaviour, latency, tokens                          | New                        |

## 4. Recommended order

The owner's spec puts Narrow Autopilot next. This plan slots in around it:

1. **Knowledge layer + business profile.** Seed a small set of entries from current Google
   docs (campaign types, match types, bidding strategies and their data needs, RSA rules,
   Performance Max structure, conversion tracking), each with source and date; a script that
   lists entries past their re-check date. A `business_profiles` table filled from what
   Shopify already gives plus a few owner answers (goal, service area, monthly budget,
   margin if no costs). Feed both to the existing suggestion prompt.
2. **Read tools + more synced data.** Store search terms and keyword figures in the sync
   (stop reading them live per request); add conversion actions, budget-limited status and
   Google's recommendations once their v26 fields are confirmed.
3. **Account auditor.** Ranked findings, built from the attention card's pattern, top 5–10
   only, each with evidence and a plain-English line; Google recommendations compared with
   Shopify stock and contribution ("Google suggests more budget; stock is 4 units").
4. **Feedback record + evaluation suite (small).** Start collecting now, as the spec asks, and
   have a benchmark before any model is swapped. About 30 scenarios to begin with.
5. **Campaign plan engine (Search first).** Discovery → `SearchCampaignPlan` (strict zod
   schema; Shopping and Performance Max get their own schemas later) → validation → preview.
   No writes.
6. **Campaign builder UI**, then **campaign creation PAUSED** behind approval, then a separate
   explicit launch. On the test account first.
7. **Modes and explanation levels** (Advisor / Copilot / Autopilot; Beginner / Advanced /
   Professional), folded into Narrow Autopilot.
8. Merchant Center, Shopping and Performance Max plans; model router; fine-tuning evaluation
   only once enough approved, verified examples exist.

## 5. Decisions needed from the owner

1. **Tool calling.** Keep "code chooses the context, model answers once" (recommended: safer,
   cheaper, works with every provider), or let the model call read-only tools?
2. **Storing AI context for training.** A record of what the model saw and proposed means
   changing the "no prompts stored" rule and the Privacy page. Store a deterministic summary
   (no raw prompt, no customer data) with a retention period?
3. **Knowledge storage.** Files in the repo, reviewed like code (recommended), or a database
   table editable from Admin?
4. **Order.** Start with step 1 (knowledge + business profile), or keep Narrow Autopilot first
   as the existing plan says?

## 6. Progress

- **2026-11-28, knowledge layer built** (`apps/api/src/knowledge/`). 18 Google facts, each
  paraphrased from an official Google Ads Help page read that day, with its page, dates and a
  re-check period; 10 AdNest strategy entries, kept separate by id and type. Code picks up to
  8 entries per request from the owner's words and signals in the account data (keywords,
  search terms, bidding, store, too little data, no conversions) and sends them in a
  `<google_ads_knowledge>` block; both AI prompts tell the model to state Google facts as facts,
  AdNest's approach as a recommendation, and to say it is not certain otherwise.
  `pnpm --filter @adnest/api knowledge:check` lists facts due for re-checking. Decisions taken
  by default (owner's answers pending): no model tool calling, knowledge as files in the repo,
  nothing new stored.
- Not verified on Google's pages, so left out: Google's recommendations / optimization score
  page, a bid-strategy learning-period length, negative-keyword list limits for Search.
- **2026-11-28, business profile built.** Table `business_profiles` (migration `20261208000001_business_profiles.sql`, **not yet applied**), `GET`/`PUT /api/v1/org/business-profile` (members read, owners write, audited as `business_profile.updated` with only the names of changed answers), a Business card in Settings. Code works out order value and margin from the store and lists only the missing answers that would change the advice; the AI gets the answers and the missing list, and is told to judge campaigns against the goal and to point to Settings when an answer matters.
- **2026-11-28, keywords and search terms stored.** Migration `20261209000001_keywords_and_search_terms.sql` (**not yet applied**): `google_ad_groups`, `google_keywords` (keywords and ad-group and campaign negatives), `keyword_metrics_daily`, `search_term_metrics_daily` (only searches with a click or cost; at most 20,000 rows a sync; 30 days the first time, then 14; older than 90 days removed). Copied by every Google sync as its own part (a failure is recorded like the product figures). The AI reads this copy while it is under 24 hours old and asks Google live otherwise; an approved change still reads Google first.
- **2026-11-28, account checks stored.** Migration `20261210000001_google_account_signals.sql` (**not yet applied**): `google_campaign_states` (type, bidding strategy, Google serving status and reasons), `google_conversion_actions` (with last conversion and last tag signal dates), `google_recommendations` (open ones; budget amounts for budget types). Copied by every sync; each of the three queries can fail alone and is named in the sync history. Code works out: conversion tracking status (not set up / none recorded / none in 30 days / recording), limited by budget (`BUDGET_CONSTRAINED`), and AdNest's concerns about each budget recommendation (stock, money lost after ads on confirmed links, tracking, the 20% limit). The AI gets all three and is told to treat Google's recommendations as suggestions.
- Seen on the owner's account (2026-11-28): all three copy; Google refuses `recommendation.campaign_budget_recommendation.*` in a query ("Unrecognized fields"), so budget amounts are not selectable and are left unknown; 33 open recommendations (32 keyword, 1 callout asset) are counted per kind for the AI. Fix migration `20261210000002` (a regex bound over Postgres's 255 limit). The AI answered from tracking, status and recommendations correctly.
- **2026-11-28, account auditor built** (step 3). `metrics/accountAudit.ts` (pure): 16 kinds of finding from the synced copies (tracking, serving status, spend without conversions, wasted search terms, idle keywords, rising cost per conversion, budget-limited good performers as opportunities, budgets over the owner's plan, products losing money after ads, ads for sold-out products, nothing running, stale figures, Google's recommendations), each only above its own minimum of data; ranked by severity then money; top 8; a note when the account has too little data. `GET /org/audit` (any member, no new tables); an "Account audit" card on the Overview with plain words and the figures under Details; the AI gets the top 5 findings. Seen on the owner's account: four findings, and the AI named tracking as the first fix.
- **2026-11-28, campaign planner built** (step 5; migration `20261211000001_campaign_plans.sql`, **not yet applied**). Search plans only. Code decides the daily budget (what is left of the owner's monthly budget after switched-on campaigns, over 30.4 days), bidding (clicks until tracking records results; maximize conversions under 30 conversions; target CPA at the account's own cost from 30), locations (profile), Google Search only, and the landing page (product page, website, or a page already used; never the AI's). The AI writes the name, 2 to 5 ad groups, keywords (exact and phrase only), negatives, ads and a summary; code drops odd keywords, duplicates, negatives that block own keywords and ad lines that fail the ad-copy rules, and works out the launch checklist, confidence and risk. `/org/campaign-plans` (list, generate, discard; owners write, audited); a "Campaign plans" tab in Ads & products. Nothing is sent to Google.
- Seen with OpenRouter `gpt-oss-120b` on the test store (2026-11-28): the first try lost every keyword because the model wrote Google's [exact] / "phrase" notation (code now reads one wrapping pair as the match type); it also invented a bundles ad group and shipping and price claims because the store has no sales, so no best sellers. Fixed: the store's real product titles go to the model, the store's home page comes before a page some ad uses, and the shared copy rules now refuse shipping and delivery wording without facts, offers (deal, sale, discount, % off), price judgements and "top/high quality" (these also apply to ad ideas and landing pages). Still not caught: invented product qualities ("high performance", "for advanced riders").
- **2026-11-28, campaign builder built** (step 6; migration `20261212000001_campaign_plan_edits.sql`, **not yet applied**). Owners edit a draft plan in the Campaign plans tab (name, daily budget, bidding, locations, landing page, ad groups with keywords in [exact] / "phrase" notation, negatives, headlines, descriptions, display paths; add and remove ad groups). `PUT /org/campaign-plans/:id` checks everything again: Google's limits and formatting, keyword rules, duplicate keywords, negatives that block own keywords, and bidding against the evidence (conversion bidding needs tracking that records; a target needs 15 conversions in 30 days) refuse the change with reasons; AdNest's fact rules on ad text (claims, numbers not in facts, capitals, shipping) and a budget over the monthly plan become warnings, shown on the plan. The AI's original plan is kept on the first edit (`original_plan`), the start of the AI-versus-human feedback record. Audited as `campaign_plan.edited`.
- Seen on the live project (2026-11-28): an edit to Maximize conversions was refused with the tracking reason; a rename, a $15 budget, an [exact] keyword and a "Save 20%" headline saved, with warnings for the offer, the budget over the plan, the ad group without an ad and the AI's older shipping and quality lines; the AI's original was kept.
- **2026-11-28, creating a plan in Google Ads, paused, built** (step 7; migration `20261213000001_campaign_create.sql`, **not yet applied**). An owner presses "Create in Google Ads (paused)" on a draft plan with a budget, locations, a landing page and an ad in every group: AdNest looks the places up in Google (read only; an unknown place stops it) and queues a `campaign.create` request carrying a copy of the campaign. On approval: the policy again (`campaignCreateProblem`: a daily budget ceiling of 10,000 a day, 1 to 5 ad groups, keyword and negative rules, Google's RSA rules, valid locations and language), a check for a campaign with the same name (this request's from a lost answer: recorded, nothing sent; anyone else's: refused), a dry run, one all-or-nothing GoogleAdsService Mutate with temporary ids (budget, campaign PAUSED on Google Search only with the EU political advertising declaration, locations, English, negatives, ad groups, keywords, ads), and a read-back (paused, Search, the budget, every ad group, keyword and ad). Recorded in `change_actions`; the plan becomes `created`, or a draft again on rejection. Launching (enabling) is not built. Google's REST pages for googleAds:mutate and geoTargetConstants:suggest do not load; the first live dry run confirms both addresses.
- Next: try it on the test account (the owner approves), then launching behind its own approval, which needs conversion tracking that records. (step 2's last part), then the account auditor (step 3).
