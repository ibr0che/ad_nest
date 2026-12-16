# Owner decisions and open questions

Moved from the working context file on 2026-12-12 (full text). Decisions marked as the owner's must not be undone without asking.

## Decisions the owner has made (do not undo)

- **No customer-facing AI chat** (2026-12-15): AdNest is to become an AI-operated Google Ads
  manager for owners who know nothing about Google Ads, not a chatbot. The AI works behind
  purpose-built interfaces (planned: Pulse, Opportunity Radar, Market/Niche Intelligence,
  Competitive Map, Flight Plans, Money Flow, Decision History, Autopilot Controls) with
  actions, cards, plans, approvals and evidence; evidence is shown, never chain-of-thought;
  unknown data stays unknown, never zero. An evolution, not a rewrite; Google Ads first, no
  Meta/TikTok expansion. Done 2026-12-15: the chat is gone from the web app and the API
  (`/org/approvals/ask`, `/org/ai-chats*`, `/org/ai-chat-folders*`, `/org/ai-chat/*`,
  `aiChatService`, chat memory in the review prompt). Its three jobs are buttons on the
  Campaigns page: "Run AdNest analysis", "Plan campaign", "Landing pages". The chat tables
  were in production; `20270115000001_remove_ai_chat.sql` drops them, to apply after the API
  is deployed. A short-lived Pulse page was replaced by those buttons the same day; "Pulse"
  remains a planned interface name.
- **Ad text is never edited in place** (2026-12-14): a rewrite is a new ad written by the ad
  writer and created paused, then swapped in by resuming it and pausing the old one, each an
  owner's approval. Chosen over Google's in-place update because Google's docs do not say
  whether an edited ad keeps its statistics or goes back to review.
- Background worker: a second entry point in `apps/api` with a `jobs` table; no Redis /
  BullMQ; the in-API worker is the owner's choice.
- **Billing**: Stripe billing was built (2026-11-28/29), then removed (2026-12-03) for Shopify's
  app review; plans are set by an admin. (Stripe Connect for customers' own data is a separate
  feature and is present in the repo; see [VENDOR_NOTES](VENDOR_NOTES.md).) Existing organizations were put on Pro. No public pricing
  page (2026-11-30).
- Plans differ by scale, automation, accounts, tools and AI usage, never AI quality ("Starter
  pays for understanding, Growth for execution with approval, Pro for controlled automation,
  Agency for scale"): same model roles on every plan. Autopilot must be explicit,
  owner-limited and deterministic; never a "let AI control my account" switch. Downgrades never
  delete or disconnect anything.
- Hosting: **both on Render and live** (`render.yaml`): API (`adnest-api.onrender.com`) as a
  Docker web service on the paid always-on `0.5c-512mb` plan ($7/month, 2026-11-29; the worker
  runs inside it), web (`adnest-web.onrender.com`) as a static site, both deploying on every
  push to `main`. AdNest's own domain (2026-12-03): web `https://adnesthub.com`, API
  `https://api.adnesthub.com` (`docs/DEPLOYMENT.md`; whether the DNS is live is unchecked).
- **Shopify for the first real merchant** (2026-11-30): the `ad-nest` app became that
  merchant's custom-distribution app (permanent). The merchant connects from inside AdNest; the
  install link is the fallback. For an App Store listing later: a new app, reviewed; the
  merchant moves by swapping `SHOPIFY_CLIENT_ID` / `SHOPIFY_CLIENT_SECRET` and reconnecting,
  then uninstalls the old app. A second custom-app merchant before then needs their own app,
  and AdNest would need several Shopify apps at once (not built).
- One policy for everyone (±20%); the saved daily cap and monthly budget are no longer used.
- **Meta Ads read-only first** (2026-12-04): the owner chose to build connecting and reading
  now; Meta campaign changes come later as approval kinds (an owner approves, created paused,
  read back), not as direct writes. Meta is connected per organization (owners), not per user.
  Confirmed again on 2026-12-10: no Meta or TikTok campaign creation for now.
- **Meta data deletion** (2026-12-04): a Privacy Policy section (`#delete-your-data`) and a
  callback with a public status page, as the owner asked.
- **Campaign deletion** (2026-12-03, changed 2026-12-15): a person's deletion is queued for an
  owner's approval, not done at once. **Autopilot never deletes a campaign** (2026-12-15): AdNest
  may detect and propose a removal, and an owner approves every one.
- **Approvals live on Campaigns** (2026-12-03): no Approvals page; history on Activity;
  products list hidden "for now".
- **No Create page** (2026-12-10): landing pages and campaign plans come from the AI chat.
- **Saved chats** (2026-12-10): the owner asked for the AI to remember saved conversations.
- **Campaigns without conversion tracking** (2026-12-10, the owner's answers): Google Ads only;
  Traffic (Maximize clicks) and Awareness (Target impression share) objectives, not Calls; the
  launch gate lifted only for plans the owner sets up without tracking; a copy check against
  implied knowledge of the reader's circumstances instead of insurance compliance fields.
- The AI model must be easy to swap. **Model roles** (2026-11-30): routine, complex, reviewer,
  chosen by deterministic code, each set by env; no model picks the model; no voting; a normal
  request makes one call; the reviewer only for high-risk proposals, never approving, failing
  safe to "a person decides". Local choice: DeepSeek v4.1 Flash (routine), Claude Sonnet 5.5
  (complex), GPT-6.1-sol (reviewer), `openai/gpt-oss-120b` as `OPENROUTER_MODEL`. The owner's
  PC (RTX 3060 Ti, 8 GB) runs Ollama.
- **Daytona for isolated execution** (2026-11-30): one sandbox service, wherever generated
  code must run or be served, and only there. "OpenRouter thinks, Daytona runs, Render serves,
  Supabase stores, vendors act"; "if AdNest only needs to think, use the model; if it needs a
  terminal, files, a runtime or a temporary environment, use Daytona". Only what improves the
  experience now is built (previews and side-by-side variants).
- The Budget page is removed. The AI may propose all four keyword changes.
- AdNest's rules run after every sync (they only propose). Merchant Center waits until product
  mapping needs it; ad concepts and landing pages came first (2026-11-28). Landing pages fall
  back to a built address.
- Uploaded Meta / TikTok reports are removed, ahead of real API connections (2026-12-01).
- **The Google Ads expert plan** (was `docs/AI_EXPERT_PLAN.md`, 2026-11-28; deleted in
  `bb4611f`): its order over Narrow Autopilot ("Start Phase 2"), then the auditor before the
  read-only tool registry, then the planner, builder and creating paused. Expertise lives in
  the system (knowledge, metrics, policy), not fine-tuning; fine-tuning only after enough
  approved, verified examples, judged on an AdNest benchmark. Modes and Autopilot were built at
  the owner's request (2026-11-29).
- Defaults taken while the owner's answers were pending (the questions are not recorded in
  this file): the model does not call tools (code chooses what it sees); knowledge is files in
  the repo, reviewed like code; no prompts are stored (the context record exists but is off;
  saved chats keep only what owners choose to save).
- **AI context is saved automatically** (2026-12-13, the owner's request): no "Save context"
  button. "Clear chat" is gone too: start a new chat instead.
- **Chats and folders** (2026-12-13, the owner's request): chats can be filed in folders and
  archived, and are named after the first line of the first request. Every chat and folder
  shares one AI memory unless an owner switches on a memory per folder (the owner, 2026-12-13). Deleting a folder keeps its chats: Claude's default.
- **Vector search for knowledge** (2026-12-13, the owner's request): embeddings in Supabase
  (pgvector), for AdNest's knowledge entries only, which stay files in the repo. "Fine tune"
  was taken as tuning the search, not training a model (see the expert plan above).
- The profile cache (5 s) is the owner's choice. `CLAUDE.md` is kept out of git.
- **Layout** (redesign 2026-12-12): a flat header bar (AdNest's name, the bell, the account
  picture; sign out on phones); from `md` up a 13rem sidebar, each page an icon with its name
  beside it, Settings and Sign out at the bottom; on phones a menu button at the right of the
  header opens the pages, then Settings. The footer is the last thing on every page, never
  floating (`h-dvh` shell, `min-h-dvh` public frame, the page `flex-1`). The Overview starts
  with the attention card and "Waiting on you" side by side, then the figures. No backdrop, no
  glass; the bars' grow animation stays; **numbers never count up**. Light / dark is chosen in
  Settings → Appearance only and saved in `user_metadata` (`auth/AccountTheme.tsx`). No
  descriptive line under page or card titles. Upgrade prompts are contextual, never popups.
- **Neo Swiss** (2026-12-15, the owner's request "make the theme neo swiss", after a short-lived
  IBM Plex / slate "professional refresh" the same day). Replaces Songbird's surfaces, the fonts
  and shapes below and the icon colours. Black on white by day, white on black at night, grey
  hairline rules. **Black (white at night) is what you press; cobalt (`--brand`) marks links,
  the chosen page and tab** (the owner chose "black + cobalt" over Swiss red, which stays for
  reject and errors only). Geist for everything (headings by weight, size and tight tracking),
  Geist Mono for codes. Nearly square corners (the owner's choice): 2px on controls, 1px inside
  one, 4px on cards and tables. Page titles stand on a 2px black rule; table headers end on a
  black rule; the landing page's section titles sit under one. Every subject icon is one grey
  (`--icon`), so colour means a state. Meanings, flatness, chart series and warning icons are
  unchanged.
- **Colours: Songbird** (2026-12-12, the owner chose it from three shown; replaces Cozy Board;
  "vibrant colors and no odd shapes"; surfaces, primary and icon tones replaced by Neo Swiss 2026-12-15, above). Cobalt
  on white by day, on deep navy at night. Meaning: cobalt = what you press and where you are,
  green = approve and good, red = reject and errors only, yellow = worth a look. **Flat: no
  glows, raised edges, gradients or card shadows.** Spend by campaign bars each take the next chart series colour (2026-12-15, the owner: "more color here"; were cobalt)
  (`usageColor` and its green-to-red blend are gone); `--series-other` is slate grey. Chart
  series were checked for colour-blind separation. `themes.test.tsx` checks 4.5:1 contrast of
  every text colour on every surface. `--brand` is the primary as text (use `text-brand`, not
  `text-primary`, for text). Never hard-code a colour in a component. No theme picker; the
  machinery stays (`COLOR_THEMES`, `[data-theme]`, `colorThemes` in `index.html`).
- **Shapes** (2026-12-12; **replaced by Neo Swiss's nearly square corners 2026-12-15**): 8px corners on controls, 6px on what sits inside one, 12px on cards
  and tables; only profile pictures, dots and bars are fully round (`--radius-*` in
  `index.css`). No pills.
- **Fonts** (2026-12-12, after Render's dashboard; made plainer 2026-12-14; **replaced by Geist
  2026-12-15**, see Neo Swiss; the roles below stay): Inter Tight for headings (`font-heading`), Host Grotesk for reading
  (`font-sans`), figures (`font-figure`, applied by `tabular-nums`), badges, table headings and
  the Beta tag (`font-label`). Chivo Mono only for real codes and IDs (`font-mono`). Instrument
  Sans is no longer imported. Fira Sans was tried and not kept. No slashed or dotted zeros (the
  owner rejected odd shapes). `text-xs` is 13px and `text-sm` 15px.
- **Buttons and badges**: Approve (`approve`) is solid green, Reject (`reject`: every Discard,
  member removal) a red outline; `destructive` a red tint. Badges `success` / `destructive` /
  `warning` are tints. Running campaigns green. Buttons are at least 40px tall on touch screens.
  **Warning icons** (`warning-icon`) are red and fade gently every 2 s (none under
  `prefers-reduced-motion`).
- **Icons** (2026-12-12): Phosphor two-tone icons from `react-icons/pi` (bold outlines for
  arrows, crosses and other controls), all through `apps/web/src/components/icons.tsx`; never
  import an icon package directly. Each carries its subject's `data-tone` (sky, coral
  campaigns, sun money / time, leaf done / safe, grape AI, aqua store / connections), coloured in
  `index.css` ("ICONS"); `icon-chip` is the tinted square that takes its icon's tone.
  Campaigns is a megaphone mirrored to open right; Settings is two
  sliders and Sign out a power sign (simpler, the owner, 2026-12-12). **AdNest's kiwi logo stays as it is** (`BrandLogo`, the owner, 2026-12-12).
- **Service logos** (2026-12-12, the owner's decision, knowing Google and Meta restrict theirs;
  replaces "official files only"): Google Ads, Meta, Shopify and Zapier through `BrandTile` /
  `ProviderLogo` (`components/BrandLogos.tsx`) on a white tile. Shopify's is its official file;
  the other three are Simple Icons shapes in the companies' colours
  (`assets/google-ads.svg`, `meta.svg`, `zapier.svg`), not supplied files. The landing page
  shows all four (the owner, 2026-12-12) and says Meta is read only and Zapier by invitation. TikTok has a
  plain icon.

## Open questions for the owner

- **The footer's Data deletion link**: commit `bb4611f` ("fixed footer") removed it (the page
  is still linked from the Privacy page). Was that meant?
- **The Privacy page's deletion promise** ("within 30 days" of an emailed request) is
  Claude's wording; the owner has not confirmed it.
- **The Facebook menu path** on the Privacy and Data deletion pages ("Settings and privacy →
  Settings → Business integrations / Apps and websites") is from memory, not Meta's docs.
- **Saved chats and the Privacy page**: every AI conversation is kept for the AI automatically
  until "Forget"; the owner said not to change the Privacy page for it (2026-12-13).
- The Awareness target (top of the page in 50% of searches) is Claude's default, unconfirmed.
- Starter's 10 ad-idea batches a period: Claude's default (2026-11-29), unconfirmed.
- The questions behind the defaults in Decisions ("Defaults taken while the owner's answers
  were pending") are not recorded; the defaults stand until the owner says otherwise.

## What comes next (the owner's order)

The owner has not recorded an order beyond these:

- **Meta campaign changes** as approval kinds (create paused, change, delete; an owner
  approves; read back), after the read-only connection is seen working against Meta
  (2026-12-04).
- From the Google Ads expert plan: try what is built on the test account with the owner
  approving; launching needs conversion tracking that records (or a plan set up without it).
