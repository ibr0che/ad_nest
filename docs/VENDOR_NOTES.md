# External API and vendor notes

Moved from the working context file on 2026-12-12 (full text). Re-check vendor docs before relying on any fact here.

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
- **Auction Insights** (v26 field reference, read 2026-12-15): every
  `metrics.auction_insight_search_*` field says "This metric is not publicly available"
  (selectable with ad_group, campaign, customer, keyword_view). The guide page
  `/docs/reporting/auction-insights` returns 404. Not used.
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

**Stripe** (AdNest billing no longer uses Stripe; facts read 2026-11-28/29, kept in case billing
returns. Note: Stripe Connect for customers' own data exists in the repo, on uncommitted and
untracked files (`apps/api/src/services/stripeService.ts`, `supabase/migrations/20270107000001_stripe_connections.sql`), with no facts recorded here yet)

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
  ($0.02 / $0.20 per million, many zero-retention hosts), `anthropic/claude-sonnet-5.5` ($2 /
  $10; zero-retention hosts Google and Amazon Bedrock only), `openai/gpt-6.1-sol` ($2 / $10;
  Azure only); all support structured output. `OPENROUTER_PROVIDER_ONLY` / `_ORDER` leaving
  those hosts out would make complex and reviewer calls fail. **Charged prices can be well
  above list**: DeepSeek $0.0019–0.0032 per ~15k-token question, more than gpt-oss-120b's
  $0.0014 (likely zero-retention hosts; not confirmed).
- Strict structured output rejects JSON Schema `default` (the client strips it). OpenRouter
  can report an error inside an HTTP 200 reply.
- Models write Google's keyword notation (`[exact]`, `"phrase"`) unless told not to.
- **OpenRouter web search** (checked 2026-12-15): the `openrouter:web_search` server tool
  (`tools: [{ type, parameters: { engine, max_results, allowed_domains } }]`) is documented on
  the Responses API (`POST /responses`, `instructions` + `input`); the `web` plugin and `:online`
  are deprecated. The model decides whether to search (it cannot be forced). Exa: $0.007 a
  search, up to 10 results; `allowed_domains` works. Results come back as `url_citation`
  annotations on `output_text` (flat `url`/`title` in live replies). The search engine sees the
  query; OpenRouter's zero-retention routing covers only the model. Google's Custom Search JSON
  API is closed to new customers and ends 2027-01-01; Google Help's own search is disallowed in
  its robots.txt.
- **OpenRouter web fetch** (checked 2026-12-15, used by market research): `openrouter:web_fetch`
  (`engine`, `max_uses`, `max_content_tokens`, `allowed_domains`, `blocked_domains`); engine
  `openrouter` is OpenRouter's own fetch and free. Server tools are **beta**; `max_tool_calls`
  (default and max 30) caps searches plus fetches. The docs do not say whether server tools
  combine with structured output, so research asks for JSON in its instructions. Search and fetch
  calls appear as output items before the `message`; their exact shape is not documented (AdNest
  collects every `url` inside them). **Not yet seen with a live call.**
- **Keyword Planner** (`KeywordPlanIdeaService.GenerateKeywordIdeas`, checked 2026-12-15) is
  restricted under Explorer access (`DEVELOPER_TOKEN_NOT_APPROVED`); Basic access allows it.
  1 request per second per customer; int64 figures come as JSON strings. Not built: the project
  has Explorer access.
