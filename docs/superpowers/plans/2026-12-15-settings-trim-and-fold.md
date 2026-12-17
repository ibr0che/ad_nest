# Settings trim and fold Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Shorter, scannable Settings pages: switches, one line of help at most, detail in folds.

**Architecture:** Pure web UI change in `apps/web`. Two tiny shared pieces (a switch-styled
checkbox and native `<details>` folds), then page-by-page edits. Saving logic, API calls,
validation and routes are untouched.

**Tech Stack:** React 19, Tailwind 4, Vitest + Testing Library.

**Spec:** docs/superpowers/specs/2026-12-15-settings-trim-and-fold-design.md

## Global Constraints

- No descriptive line under page or card titles (docs/DECISIONS.md).
- Keep the name "AdNest Control" and the "What AdNest does" list with live updates.
- No new dependency. Icons only via `@/components/icons`.
- Safety facts stay visible next to their control: removal is permanent, new campaigns are
  created paused, nothing is approved by email.
- Never commit; the owner commits. Release note at the top of `RELEASE_NOTES`.

## Review Focus

- A validation error on a field inside a closed Business fold → the fold opens so the error shows.
- Members (non-owners) still see read-only views with "Only an owner…" lines.
- Keyboard: switches toggle with Space, folds open with Enter; focus rings visible.
- Autopilot not available → summary list and the not-available note still show.
- Email change pending message still shows without opening the Change form.

---

### Task 1: Shared pieces

**Files:**

- Create: `apps/web/src/components/ui/switch.tsx`
- Create: `apps/web/src/components/Fold.tsx`

**Interfaces:**

- Produces: `Switch(props: Omit<ComponentProps<'input'>, 'type'>)`: an `<input type="checkbox" role="switch">` styled as a track and knob (`appearance-none`), so `checked`/`onChange`/labels work as before.
- Produces: `MoreInfo({ children, label = 'Learn more' })`: `<details>` with a small muted summary.
- Produces: `FoldSection({ title, count?, open?, onToggle?, children })`: `<details>` styled like `CollapsibleSection`'s bar; `count` shown as a small tag ("2 on").

- [ ] Write both files. No tests of their own; covered by page tests.

### Task 2: Account pages (Profile, Appearance, Security)

**Files:** Modify `components/AccountCards.tsx`, `pages/settings/SettingsPages.tsx`; Test `__tests__/themes.test.tsx`, `__tests__/accountEmails.test.tsx`, `__tests__/settings.test.tsx`.

- [ ] `ProfileSettingsPage` renders one card titled "Your profile": picture block, name form, email row. Picture/Name/Email keep their existing logic, exported as card-less parts (`ProfilePicture`, `ProfileName`, `EmailSection`).
- [ ] Email row: current email + "Change" button; clicking shows the existing "New email address" form. Pending message shows regardless.
- [ ] Appearance: `role="radiogroup"` aria-label "Mode" with three `role="radio"` tiles (icon + label from `THEME_OPTIONS`).
- [ ] Security: password card, then a plain bordered row "Sign out of AdNest on this device" + Sign out button.
- [ ] Tests: themes test expects `getByRole('radiogroup', { name: 'Mode' })` and clicking "Dark" calls setTheme (checked state); accountEmails tests click "Change" first.

### Task 3: AdNest Control and approval emails

**Files:** Modify `components/AutopilotCard.tsx`, `components/ApprovalEmailsCard.tsx`; Test `__tests__/planExperience.test.tsx`.

- [ ] `ControlSummary` rows: name + badge only; all notes in one `MoreInfo` under the list (still rendered, so live text like "cuts up to 15%" stays queryable).
- [ ] Autopilot switch row: label "Let AdNest act on its own within these limits (Autopilot)", one line "Off: AdNest only proposes. On: it may apply budget changes within your limits." Rest into `MoreInfo`.
- [ ] Budget fieldset: two switch rows each with its % input beside it; ceiling input under.
- [ ] "Ad ideas and campaign plans" → `FoldSection` "Ads & plans" (count of switches on), switch rows with labels only, descriptions into one `MoreInfo`; "never approves them / created paused" line stays visible.
- [ ] "Campaign removal" → `FoldSection` "Campaign removal: always ask"; visible line "Removing is permanent. Only an owner approves a removal."; criteria (days/clicks) and the "AdNest never removes a campaign by itself" sentence into `MoreInfo`.
- [ ] Closing Activity paragraph → `MoreInfo`.
- [ ] Approval emails: one switch row "Email the owners when changes are waiting"; visible line "Nothing is approved by email."; last-sent status line.
- [ ] Tests: existing label queries keep passing (folds keep DOM); update any exact-text assertions that moved.

### Task 4: Business

**Files:** Modify `components/BusinessProfileCard.tsx` (read again first; keep exports `BUSINESS_TYPE_LABELS`, `GOAL_LABELS`, `BusinessProfileCard`); Test `__tests__/businessProfile.test.tsx`.

- [ ] Open: kind of business, main goal, website + read button, what you sell, monthly ad budget, currency.
- [ ] `FoldSection` "More about your business (optional)": industry, customers, result, locations, AOV, margin, lifetime value, seasonality, competitors. Controlled `open`; set true when submit finds an error on any of those fields.
- [ ] `MissingList` → `MoreInfo` with label "{n} answers would improve AdNest's advice".
- [ ] Test: an invalid amount in "Average order value" with the fold closed → after Save the fold is open and the error visible.

### Task 5: Team and Connections

**Files:** Modify `components/TeamCard.tsx`, `pages/customer/ConnectionsPage.tsx`.

- [ ] Team: invite paragraph into `MoreInfo`.
- [ ] Connections: remove the three `Metric` tiles (and now-unused imports/helpers); closing note stays one line.

### Task 6: Release note and checks

- [ ] Add release note `2026-12-15-zzzzzzzz-tidier-settings` at the top of `RELEASE_NOTES`.
- [ ] Run eslint, prettier --check, typecheck, test, placeholder build. All pass.
