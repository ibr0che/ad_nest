# Test status and repository state

Moved from the working context file on 2026-12-12 (full text). Dates are as recorded then; they are not re-verified.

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

## To test next: Decision memory (built 2026-12-15, uncommitted)

Unit tests pass; not seen against Supabase. Apply `20270118000001_decision_outcomes.sql`, restart
`pnpm dev` and `pnpm dev:worker`. Approve or reject a change: Activity → "Decision history"
shows it with "Last 14 days when decided". Outcomes appear only for a change applied in Google
Ads at least 10 days (7-day) or 33 days (30-day) earlier, after the next worker sync; changes
approved before the migration get outcomes too, but no snapshot.

## To test next: Flight Plans (built 2026-12-15, uncommitted)

Unit and route tests pass; not seen with a real model or account. With `pnpm dev` running, as
an owner on Campaigns: "Plan campaign", then "View Flight Plan". Check the strategy table's
evidence, keyword themes citing Niche Intelligence (refresh it first), the forecast (unknown
figures say why; an account with search terms matching the plan shows cost per click), the
risk line naming campaigns that already reach the same searches, and that Edit changes the
forecast with the budget. Read the run's `ai_runs` context: no figure in the evidence the
model saw, none in its business outcome, themes, negative strategy or research summary.

## AI chat removed (2026-12-15)

The AI chat is gone from the web app and the API; the "To test next" sections below about
chats, folders, chat memory and per-folder memory are obsolete. Knowledge search remains for
campaign plans; the Google Ads Help lookup had no caller and was deleted in the integration pass
below. Apply `20270115000001_remove_ai_chat.sql` only after the new API is deployed.
To test: as an owner on Campaigns, "Run AdNest analysis", "Plan campaign" (the plan appears
under Awaiting approval) and "Landing pages" (choose a product, preview); as a member, no
buttons; `/app/assistant` and `/app/pulse` open Campaigns.

## Integration pass (2026-12-15)

Checked with the owner's running dev servers, as the test customer at 375 px and desktop:
Overview, Campaigns (both tabs), Activity, Settings → Business, Connections and AdNest Control
load with no error state and no sideways scrolling, and no page (nor About, Privacy, Terms)
says chat, assistant or conversation. Navigation is Overview, Campaigns, Activity, Settings.
Removed: the unused Google Ads Help lookup, chat-only model routing, unused chat icons, and the
release notes describing the chat. Privacy and Terms were reworded to drop typed questions to
an assistant (owner to review). Old Activity rows for `ai.chat_*` keep their labels.

## To test next: knowledge search (built 2026-12-13, uncommitted, no tests written or run)

The owner asked to build first and test in a later session. Nothing here has been run beyond
typecheck and lint. Remove this section once done.

Owner first: apply `20270108000001_knowledge_embeddings.sql`; set `AI_EMBEDDING_MODEL` (with
OpenRouter `openai/text-embedding-3-small`) in `apps/api/.env`; restart the API and worker.

1. Run the full checks (`pnpm test`, `pnpm build`): existing tests have not been run since.
2. Write unit tests: `createEmbeddings` (order by `index`, wrong count, HTTP error, key and
   privacy routing sent); `createAiClientFromEnv` (no embeddings when unset, each provider's
   address, refusal with Anthropic); `selectKnowledge` with `similarity` (0.6 beats one word
   match, two word matches beat it, no map = as before); `createKnowledgeSearch` (embeds once,
   again only for a changed entry, drops matches under `MIN_SIMILARITY`, returns empty and
   warns on failure, then retries); the Supabase repository calls; an owner's question and a
   campaign plan still answered when embeddings fail.
3. pgTAP: signed-in users cannot read `knowledge_embeddings` or run `match_knowledge`.
4. Live: the start-up log says "Knowledge search is enabled"; one question fills the table with
   one row per entry; a second adds none; no "Knowledge search failed" warning.
5. Tune `MIN_SIMILARITY` and `SIMILARITY_POINTS` (starting values, not measured): about 20 real
   questions worded without the trigger phrases ("people click but nobody buys", "strangers
   from other states see my ad") plus off-topic ones, each with the entries it should get.
   Compare the chosen entries with and without the search.

## To test next: automatic chat memory (built 2026-12-13, uncommitted)

Only typecheck and lint were run. `aiChatMemory.test.ts` and `aiAssistantMemory.test.tsx` were
updated but not run. Needs `20270106000001_ai_saved_chats.sql` applied.

1. `pnpm test` (both files above, and prompt tests that may expect no `<saved_conversations>`).
2. With a real model: ask about a campaign, then "why?"; start a new chat, then "what about the
   second one?"; a follow-up that asks for a change ("do that for Summer sale too") still passes
   every limit and waits for approval; after "Forget it all" nothing said before is remembered.

## To test next: AI chats and folders (built 2026-12-13, uncommitted)

Unit, API and web tests pass. Not tried in a browser against the API, and the new pgTAP checks
were not run. Needs `20270109000001_ai_chats.sql` applied: until then the AI page, campaign plans
and landing pages fail (their queries name the new `chat_id` column).

1. After the migration, the old conversation is there as "Earlier conversation".
2. New folder, two chats in it, rename it, move a chat out, delete it: the chats remain.
3. Archive a chat, find it under Archived, write in it: it comes back.
4. A chat that starts with "Create a campaign for…" shows its plan again after a reload.

## To test next: separate memory per folder (built 2026-12-13, uncommitted)

Only typecheck and lint were run; the tests added to `aiChats.test.ts` (API),
`aiChats.test.tsx` (web) and `supabaseRepositories.test.ts` were not. Needs
`20270110000001_ai_folder_memory.sql` applied: until then the chat list fails and the AI
remembers nothing (both read the new column).

1. Say something in folder A, ask about it in folder B and in a chat in no folder: known while
   the box is unticked, unknown once it is ticked. Within folder A it is always known.
2. Against the real database: with the box ticked, a chat in no folder is answered without
   "Could not read the conversation so far for the AI" in the API log (the `or` filter in
   `aiRuns.listChat` has only run against fakes).
3. pgTAP: signed-in users cannot change `ai_chat_state.separate_folders`.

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
- **The policies**: Claude's drafts, never legally reviewed. The AI context record stays off
  until the Privacy page and terms cover it.
- **Approval emails**: Resend set up (`RESEND_API_KEY`, `EMAIL_FROM` on a verified domain) and
  an email seen arriving.
- **Real spend**: everything under "Not seen working" that needs real figures (the rules,
  attention items, audit checks, funds warnings, Autopilot, deletion, launching once tracking
  records, a no-tracking Awareness or Traffic campaign).
- The landing page names the Meta connection, which has never been seen working; there is no
  "What's new" note for it.
