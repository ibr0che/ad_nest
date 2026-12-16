# AdNest features reference

Moved from the working context file on 2026-12-12 (full text). Current behaviour is described here; the rules that bind every change are in CLAUDE.md.

## Features and how they work

### Navigation and pages

- Customer rail (`layouts/CustomerLayout.tsx`): Overview, Campaigns (the old `/app/assistant`
  and `/app/pulse` addresses redirect there), Activity, and the Settings gear. Admin: Organizations, Users,
  Audits, AI usage, Billing.
- **Campaigns** (`/app/campaigns`, page file still `AdsAndProductsPage.tsx`; 2026-12-03 and
  tabs 2026-12-04, the owner's requests): no tiles; two tabs with counts
  (`lib/campaignViews.ts`). "In Google Ads" opens first: the "Already in Google Ads" rows under
  "Running" and "Paused", each paged on its own; removed campaigns are not listed; every
  campaign is read (`useCampaignsBeyond` past the first 100). "Awaiting approval"
  (`?view=waiting`): the first two groups below, or "Nothing is awaiting approval". Links meant
  for approvals or plans (bell, attention and audit cards, Overview, the AI actions' `WAITING_PATH`, the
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
  Claude's drafts, never legally reviewed** (rewritten in `299a553`; Meta and data deletion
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
  2026-12-14: optimization score (account and campaign), 30-day Search impression share with
  the share lost to budget and to rank, and the Ad Strength of each enabled responsive search
  ad, into `google_account_status` / `google_campaign_states`. Impression share and Ad Strength
  are their own queries and never fail a sync (stored as unknown). The AI sees them as
  percentages per campaign (Google's "under 10%" and "over 90%" stand-ins said in words) and
  Ad Strength as counts; nothing else uses them yet.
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
  **Read my website** (2026-12-14, the owner's request; **uncommitted, migration
  `20270111000001_business_profile_website_text.sql` not applied**): `POST
/org/business-profile/website`, owners, audited `business_profile.website_read`. One fetch of
  the saved address (`lib/webpage.ts`: public IPs only, re-checked on each of ≤3 redirects, ports
  80/443, 10 s, 1 MB, HTML only), reduced to plain text (≤3,000 characters) in `website_text` /
  `website_read_at`; cleared when the address changes. Sent to the AI as `website_text` (data
  only). No crawling, no JavaScript rendering. `AI_PROMPT_VERSION` is 9.
- **Product mapping** (`services/productMappingService.ts`, after every sync,
  `product_mappings` with evidence). `confirmed`: a Google product id
  `shopify_<cc>_<productId>_<variantId>` whose product and variant are both this store's (the
  form is not in Shopify's docs, so both numbers must match), or exactly one store SKU.
  `likely`: an ad's final URL is `/products/<handle>`, or the id names the product with an
  unknown variant. `uncertain`: the campaign name contains the title. **Only confirmed links
  carry money.** Not read: Performance Max asset-group URLs, `shopping_product`.

### Overview

The Overview is the cockpit (2026-12-15): business figures (spend, campaigns, sales or leads;
no clicks), the business summary, **AdNest Pulse**, Opportunity Radar, Waiting on you, Active
Flight Plans (campaign plans not discarded), Campaign health, spend, Recent AdNest activity.
The campaign performance graphs and the account audit card are on the Campaigns page.

- **Business outcome and Money Flow** (`GET /org/business-outcome`,
  `services/businessOutcomeService.ts`, `metrics/outcome.ts`, `components/MoneyFlowCard.tsx`,
  2026-12-15): the profile's kind of business (else its goal, else a connected store) picks the
  steps: online store (spend, clicks, purchases, revenue, refunds, contribution), leads (leads,
  sales or policies, revenue), local service (calls and leads, booked jobs, revenue), SaaS
  (sign-ups or trials, paying customers, revenue). Figures over 30 days from Google Ads by day,
  the store summary (only with `SHOPIFY_INTELLIGENCE`) and Zapier event counts. A step shows
  only with a real figure; Google's 0 conversions and mixed currencies are unknown, listed in
  `missing` with how to get them. The Overview's third and fourth tiles are its
  `primary_result` and `primary_value`. No source exists for qualified leads or quotes.
- **Pulse** (`GET /org/pulse`, `services/pulseService.ts`, `metrics/pulse.ts`,
  `components/PulseCards.tsx`): six answers built by code from the performance (by week),
  Attention, audit and approvals services; nothing is written by a model. Compares the last
  complete week with the one before (±10% is "steady"; no fair base: "unknown"). Recommending
  is the audit's problems; tracking is read from the audit's tracking findings; recent
  activity is approved changes. Never stored.
- **Opportunity Radar** (`GET /org/opportunities`, `services/opportunityService.ts`,
  `metrics/opportunities.ts`, `components/OpportunityRadar.tsx`): the Opportunity Engine puts
  the full audit (not cut to 8), the Attention items it maps, Google's recommendations (as
  `reviewRecommendations` judges them; a budget one on a scaling campaign becomes its evidence)
  and searches naming a profile competitor that converted into one shape (type, impact,
  confidence, urgency, evidence, next action, whether it needs approval). Ranked by code:
  urgency, impact, confidence, money. Old or thin figures lower every confidence but
  tracking's. Pending approvals for the same campaign and a matching change kind are its
  action state. Detection only: nothing is proposed or changed. `landing_page_issue` has no
  source yet. The AI does not rank or explain them. The card is a scope: quarter = kind, ring
  = urgency, size = impact, hollow = low confidence, outer ring = change waiting; a blip opens
  a sheet with the full opportunity.
- **Attention** (`GET /org/attention`, shown inside the Pulse): "N things need your attention",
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

- **Market intelligence** (`services/marketResearchService.ts`, `lib/ai/webResearch.ts`,
  `components/MarketIntelligenceCard.tsx`, table `market_research_snapshots`): an owner presses
  Refresh (`POST /org/market-research/refresh`, `AI_ADVISOR`, metered as `ai_analysis`); the API
  stores a `running` row, answers 202 and runs the research in the API process (not the worker:
  the worker only runs per-connection syncs). The complex model searches and reads public pages
  through OpenRouter's server tools, given the Account Brain's business facts, keyword themes and
  search terms (text only). Code keeps a finding only when its sources are pages the tools
  returned, sets each source's type (Google, the customer's website, public web) and the checked
  time, and drops competitors' private figures and inferences with money or percentages. The
  account's own top search terms (clicks, cost per click) are stored beside the findings. `GET
  /org/market-research` (any member, `GOOGLE_ADS_ANALYSIS`) reads the newest snapshot; a
  `running` row older than 15 minutes reads as failed. Only OpenRouter offers it. Keyword
  Planner figures are not used yet (Explorer access).
- **Competitive Map** (2026-12-15, uncommitted; `GET /org/competitive-map`,
  `GOOGLE_ADS_ANALYSIS`, any member; `metrics/competitiveMap.ts`,
  `services/competitiveMapService.ts`, `components/CompetitiveMap.tsx` on the Overview). One
  `CompetitiveOpportunity` per enabled keyword (top 80 by cost) and per search that is not a
  keyword with clicks (top 40), last 30 complete days, from the audit's input and the newest
  finished Niche Intelligence snapshot. X = the campaign's Search share lost to rank (Google,
  campaign level; weighted by impressions across campaigns), Y = cost ÷ clicks, size =
  impressions. Each figure is `reported` / `derived` / `estimated`, or null with the reason.
  Relevance from conversions, confirmed/likely product links, profile competitors, Niche
  Intelligence text matches. Recommendations by code only; none proposed. Not used: Keyword
  Planner (Explorer access), Auction Insights (the v26 field reference says "not publicly
  available", read 2026-12-15), location (not synced). Filters: campaign, product.

### Approvals

- Any member proposes a budget change, pause/resume or campaign deletion; owners propose
  putting an ad draft live or creating a campaign plan; the AI proposes campaign and keyword
  changes; AdNest's rules propose budget cuts. Sources `person`, `ai`, `rule`. All proposals
  go into `approval_requests`, never a second queue. An owner approves or rejects, optionally
  with a note the AI reads; Autopilot may approve some. Lists carry `attempts` and
  `required_capabilities` (from `APPROVAL_CAPABILITIES`). History columns include "Decided by",
  "Mode" (Copilot, or Autopilot with its limit and change) and "In Google Ads"; a waiting
  request whose approval failed says why. `reason` and the `ai_review` note are shown.
- **Decision memory** (2026-12-15; migration `20270118000001_decision_outcomes.sql`). A
  decided request keeps `decision_snapshot`: the campaign's last 14 complete days from
  `metrics_daily` and a data `confidence` (code: days with data and clicks), written in
  `decide` and never blocking it. Every succeeded, non-`already_applied` change to an existing
  campaign (not `campaign.create` / `campaign.remove`) gets `decision_outcomes` rows for 7 and
  30 days (`metrics/decisionOutcome.ts`, `services/decisionOutcomeService.ts`): the same
  number of days before and after, the applied day left out; measured by the worker after
  each Google sync once the window is 3 days old (late conversions) and a sync ran after it;
  other changes to the campaign in either period are counted and lower confidence. Insert-only.
  Approval lists carry `outcomes`. Activity → "Decision history" (`?view=decisions`,
  `DecisionHistory`) shows a timeline: reason, evidence, snapshot, AI review, decision, Google
  verification, outcomes, worded as "performance after the change", never as cause. The AI
  suggestion prompt gets `recent_change_results` (up to 5 decided requests with outcomes).
  Measured on campaign totals only, not per keyword or ad.
- **The approval queue** (`useDecideApproval`, `useDecisionQueue`): an owner can tick several or
  keep clicking; decisions are sent one at a time, first in, first out (a TanStack mutation
  `scope`), and the lists refresh once, after the last. It lives in the open tab: it survives
  changing page, and closing the tab leaves unsent ones waiting. Approvals made close together
  share one Google access token for 5 minutes (`TOKEN_REUSE_MS`); syncs always get a fresh one.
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

- **AI actions on the Campaigns page** (`components/CampaignActions.tsx`, in the page header,
  owners only; 2026-12-15, replacing the chat). Each button opens a sheet: "Run AdNest
  analysis" (`POST /org/approvals/suggest`, no body; shows the review summary, the changes
  added or applied by Autopilot, and what was left out), "Plan campaign" (a brief →
  `/org/campaign-plans/generate`; the plan then waits under "Awaiting approval", edited and
  proposed as before), "Landing pages" (product + optional note → `/org/landing-pages/generate`;
  saved ideas newest first; `components/LandingPageIdeas.tsx`). The AI chat and its API were
  removed the same day; the bullets below that describe it are history.
- **AI chat** (removed 2026-12-15, UI and API; was (`components/AiAssistant.tsx` on `/app/assistant`, `AssistantPage.tsx`, named
  AdNest AI; owners; members get no nav item and a note). "Get AI suggestions" reviews every
  campaign; a typed request goes through the same checks. AI changes: daily budget (±20%, only
  with ≥30 clicks in 14 days), pause, resume, remove (see Deleting campaigns); keyword pause,
  resume, bid (manual bidding only), add (exact/phrase, ≤5), add negative (≤5, never blocking an
  own keyword); ad pause and resume (`ad.set_status`, 2026-12-14, migration
  `20270113000001_ad_status_changes.sql`: responsive search ads read live from Google per
  request, never the only running ad in an ad group; read, dry-run, sent, read back); rewrite
  an ad (`rewrite_ad`, typed requests only, one at a time: the ad writer writes a new version
  for its group and page, the first that passes is proposed paused as `ad.create_rsa`; the old
  ad is never edited in place, the owner's choice 2026-12-14); ad group pause and resume
  (`ad_group.set_status`, 2026-12-15, migration `20270114000001_ad_group_status_changes.sql`;
  status and 30-day figures read live; never the only running ad group in a campaign);
  ≤10 per request. After the AI
  queues changes, Autopilot runs in the background.
- **Chats and folders** (removed 2026-12-15; 2026-12-13, the owner's request; **uncommitted, migration
  `20270109000001_ai_chats.sql` not applied**; tables `ai_chats`, `ai_chat_folders`;
  `services/aiChatService.ts`, `components/AiChatList.tsx`). Shared by the organization's owners.
  From `lg` up the list is a column against the navigation rail (`AiChatPanel`, passed to
  `AppShell` as `panel`) that collapses to a strip, remembered per device; below it, a button
  opens the list. Folders fold up.
  The address says what is open: `/app/assistant?chat=<id>`, `?folder=<id>` for a new chat in a
  folder, neither for a new chat in none. A chat is created with its first request
  (`POST /org/ai-chats`) and titled with that request's first line (`chatTitle`, 80 characters).
  `ai_runs`, `campaign_plans` and `landing_page_drafts` carry `chat_id` (checked by `touchChat`,
  404 for another organization's), and the page rebuilds a chat from them. Deleting a folder
  keeps its chats (`on delete set null`). Archiving only hides a chat; writing in it brings it
  back. Chats cannot be deleted or renamed. Audited `ai.chat_*`, `ai.folder_*`. The migration
  turns each organization's current conversation into a chat named "Earlier conversation".
- (Removed 2026-12-15.) **The AI's memory is shared by every chat and folder unless an owner ticks "Separate memory
  for each folder"** (2026-12-13, the owner's request; under the chat list once there is a
  folder; `PUT /org/ai-chat/settings`, `ai_chat_state.separate_folders`, off by default, one
  setting per organization; migration `20270110000001_ai_folder_memory.sql`). On: a folder's
  chat remembers only that folder's chats (the 50 most recently used, archived ones included);
  chats in no folder, requests made outside a chat and `ai_saved_chats` are one group of their
  own. A moved chat takes its words along. "Forget it all" still covers everything.
  `remembered` in `aiSuggestionService.ts` gives the open chat first (`this_chat` in the prompt),
  then what was said elsewhere, then `ai_saved_chats` (conversations cleared before chats
  existed; nothing writes there any more), newest 20 exchanges, the last 3 answers whole.
  "Forget it all" (`DELETE /org/ai-chat/saved`) sets `ai_chat_state.cleared_at`, the moment
  before which nothing is remembered, and deletes the saved chats; the chats stay readable. A
  request under 60 characters looks up knowledge and products together with the one before it
  (`lookupText`). A failed read is logged and the request goes on. Plans and landing pages are
  not part of the memory. Members can read the rows (as with `ai_runs`).
- The model gets: the business summary and profile with its unknown answers; each campaign's
  Google status (type, bidding, serving status, `limited_by_budget`) and `removal_allowed`;
  tracking status; recommendations counted per kind with AdNest's concerns (budget
  recommendations checked against stock, money after ads, tracking and the 20% limit; amounts
  usually unknown); enabled budgets over a month against the monthly plan; the audit's top 5;
  up to 8 knowledge entries; the Zapier events summary; account totals day by day for two weeks
  (`google_ads_day_by_day`); keywords and search terms from the stored copy while under 24 h
  old, else live (`keywordContext`); at most 40 products (`MAX_PRODUCTS_SHOWN`), in this order:
  named in the owner's words (title or handle, ≥4 characters), advertised, best sellers,
  running out, then title; what was said before. It is told unreadable store orders mean unknown,
  not zero, and that AdNest is connected to Google Ads only for ads (`OTHER_PLATFORM_RULES`).
  `AI_PROMPT_VERSION` is 10 (in `billing/aiContextRecording.ts`).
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
  "not certain" otherwise. 2026-12-14: 20 more facts read, many with Google's current click
  paths for doing it yourself (sitelinks, search terms, budget, pause, bid strategy, locations, ad
  schedule, conversion setup, Merchant Center link; re-read every 60 days) and assets, ad statuses,
  Ad Strength, learning status, audiences, enhanced conversions, consent mode, negative lists,
  optimization score, impression share, experiments. Facts reach the model with `source_url`, and
  asked how to do something themselves it gives the steps and the page. Not added because Google's
  pages gave no steps: adding keywords, creating a negative list, creating an experiment, lost
  impression share.

- **Google Ads Help lookup** (removed 2026-12-15 with the chat it served: `lib/ai/helpSearch.ts`,
  `knowledge/help.ts` and the chat-only request routing in `ai/taskRouting.ts` are deleted).
- **Knowledge search** (2026-12-13, `knowledge/search.ts`; off until `AI_EMBEDDING_MODEL` is
  set): the owner's request or campaign brief is embedded by the same AI provider and compared
  with the entries' vectors in `knowledge_embeddings`. Closeness (`MIN_SIMILARITY` 0.3) is
  added to the score for matching words; still up to 8 entries. The API embeds new and changed
  entries itself before its first search. Any failure falls back to words and signals. Reviews
  (no typed request) use signals only. No customer text is stored as a vector.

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
  - **Flight Plans** (2026-12-15, uncommitted; spec
    `docs/superpowers/specs/2026-12-15-flight-plans-design.md`). Optional keys on the stored
    plan JSON, no migration: `evidence` and `forecast` by code, `business_outcome`,
    `keyword_themes`, `negative_strategy`, `research_summary` by the AI. Evidence
    (`planning/flightEvidence.ts`): Account Brain facts, the newest finished Niche Intelligence
    findings (≤12), opportunities (≤8; not for Autopilot's plans) and the matched searches,
    each tagged with the parts of the plan it supports; a load that fails is logged and left
    out. Forecast (`planning/forecast.ts`): the plan's keywords matched (exact / phrase, as
    `negativeBlocks`) against 30 days of synced search terms; reported clicks, cost and
    conversions, derived cost per click and conversion rate (≥20 clicks; conversions only while
    tracking records), estimated clicks and conversions a day from the budget; unknown is null
    with the reason. No Keyword Planner (Explorer access): the plan says so. The model gets the
    evidence (details with a figure withheld) and the account's top 30 searches as text;
    `checkFlightWords` drops sentences with a digit, money or percent sign, unknown evidence ids
    and ad groups. Overlap with existing campaigns is a risk reason; the forecast's basis a
    confidence reason. Edits recompute the forecast (plans written before keep none). The web
    shows it as a media plan (`PlanDetails`, "View Flight Plan").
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
  used by the chat, the policy and Autopilot's proposals.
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
    ideas): 1 / 1 / $5k / 200 / 10 / 0 / 2. The 10 idea batches were Claude's default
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
  Stripe checkout, billing routes, billing webhook, buttons or settings. Stripe Connect for
  customers' own data is a separate feature and is present (see [VENDOR_NOTES](VENDOR_NOTES.md));
  migration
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
/org/autopilot`; Settings → AdNest Control card. Off by default.)

- **Budget changes**: only `campaign.set_daily_budget` from ai/rule, within the owner's
  decrease / increase limits (1–20%, never past the policy), increases only under the owner's
  daily spend ceiling (required for increases), figures <24 h old, budget unchanged since the
  proposal, one automatic change per campaign per day, never a request whose `ai_review` needs
  a person. Runs after rule proposals and after the AI queues changes, through
  `approvals.approveAutomatically`, the same path as an owner's approval. Recorded with
  `decided_mode: 'autopilot'` and `autopilot` (limit, change, ceiling).
- **Deletions**: never automatic; proposed only, an owner approves each (see Deleting campaigns).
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
