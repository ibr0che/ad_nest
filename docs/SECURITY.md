# AdNest security model

Moved from the working context file on 2026-12-12 (full text). The binding summary is in CLAUDE.md.

## Security model (do not weaken)

- **Roles.** Platform: `customer` or `admin`. Organization: `owner` or `member`. Admins have no
  organization and are refused by every `/org` route.
- **Tenant isolation.** The organization always comes from the caller's profile
  (`requireOrganizationId` / `requireOrgOwner`), never the request. Another organization's row
  is reported exactly like a missing one (404).
- **Owners only:** decide approvals, rename the organization, manage members, connect / sync /
  disconnect (TikTok, Meta and Zapier included; allowing Zapier; listing and choosing Meta ad
  accounts), ask the AI, use its chats and folders, set its memory per folder, make it forget, save the business profile, write,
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
