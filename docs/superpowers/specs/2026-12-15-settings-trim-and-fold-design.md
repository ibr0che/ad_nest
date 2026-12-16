# Settings: trim and fold (design)

## Why

The Settings pages are long walls of text. Users get lost. Every page should be scannable in a
few seconds: see what is on or off, change it, and read the detail only if they ask for it.

## Goals

- At most one short line of help under any control. Longer explanations move behind a small
  "Learn more" fold.
- On/off choices look like switches in tidy rows (label left, switch right).
- Long forms show the essentials; optional parts sit in folded sections.
- Same look on every card: title, then controls. No descriptive line under page or card titles
  (owner decision in docs/DECISIONS.md); help lives in "Learn more" folds.

## Non-goals

- No change to what is saved, the API, validation, permissions or the Settings routes/paths.
- No tabs, no new pages, no side panels.

## Anti-goals

- Hiding a safety fact a user needs to decide (removal is permanent, new campaigns start paused,
  nothing is approved by email). These stay visible as one short line or in the fold right next
  to the control.
- A validation error inside a folded section the user cannot see.

## Approaches considered

- **Trim and fold (chosen):** cut text, move detail into folds, switches, folded optional
  sections. Lowest risk; saving logic unchanged.
- Tabs inside long pages: shorter screens, but settings get missed and one Save across tabs
  confuses.
- Phone-style row list with side panels: cleanest look, near rewrite, highest risk.

## Page by page

- **Shared pieces (new, small):** `ui/switch.tsx` (a native checkbox styled as a switch,
  `role="switch"`, so existing `checked`/`onChange` code keeps working; no new dependency),
  `MoreInfo` (native `<details>` "Learn more" fold) and `FoldSection` (native `<details>`
  section with a title and an optional count). Native `<details>` keeps inputs mounted, so form
  values and text stay in the DOM.
- **Nav:** names unchanged; "AdNest Control" stays (owner's rename of 2026-12-15).
- **Profile:** picture, name and email in one "Your profile" card. Picture with buttons on top,
  name field, email row with a "Change" button that reveals the new-email field.
- **Appearance:** three clickable tiles (Light, Dark, System) instead of the dropdown.
- **Security:** password card; sign out becomes a plain row at the bottom of the same page,
  no card of its own.
- **Organization & team:** the invite paragraph moves into a "Learn more" fold.
- **Connections:** drop the three metric tiles at the top (the cards already show status and
  last sync); keep the provider cards; the closing note shrinks.
- **Business:** essentials open (kind of business, main goal, website + read button, what you
  sell, monthly budget). The rest under a folded "More about your business (optional)"
  section, which opens itself when one of its fields has an error. The "AdNest would advise
  better knowing" list becomes a single line ("3 answers would improve AdNest's advice") with
  the list in a fold.
- **AdNest Control:** keep the "What AdNest does" summary list (announced 2026-12-15) and its
  live updates, but each row shows only the name and its badge; the row notes go into one
  "Learn more" fold under the list. Big Autopilot switch with one short line. Budget
  limits open. "Ads & plans" and "Campaign removal" as folded sections showing their on/off
  count. Each option a switch row with one line; long rules (removal criteria, sync timing)
  move into "Learn more". The "exactly what AdNest may and may not do" fold stays. Approval
  emails becomes a single switch row.

## Owner answers (2026-12-15)

Keep earlier choices: no description lines, keep "AdNest Control", keep the summary list
(compacted).

## Left to the builder

Exact wording of the one-liners (plain words, house style), spacing, and which existing tests
need their text queries updated. Release note entry required (visible change).
