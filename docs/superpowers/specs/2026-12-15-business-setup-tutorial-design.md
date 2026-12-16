# Business setup tutorial (design)

## Why

AdNest's advice depends on the business profile, and owners leave it empty. The owner wants
every organization walked through the Business questions as a step-by-step tutorial after
sign-up, including organizations that signed up before this existed (on their next sign-in).
Users cannot skip the tutorial as a whole, but can skip any step that does not apply.

## Goals

- Owners of an organization whose setup is not finished are sent to the tutorial from every
  `/app` page until they finish it.
- One step per screen, progress ("Step 3 of 7"), Back / Next / "Skip, doesn't apply".
- Steps are pre-filled with saved answers; each Next saves, so leaving halfway loses nothing.
- Finishing marks the **organization** done (owner's answer, 2026-12-15): other owners and
  members never see it afterwards.

## Non-goals

- No required answers; every step can be skipped.
- No change to the Business page in Settings (another session is redesigning it).
- No tutorial for members (they cannot save the profile) or admins (no organization).

## Anti-goals

- Trapping someone: Settings and Sign out stay reachable from the tutorial.
- Losing typed answers when a step is saved (PUT replaces every answer, so each save sends the
  whole form, not just the step).

## Approaches considered

- **Organization flag + full-screen wizard (chosen):** a nullable
  `organizations.business_setup_completed_at`, set once through an owner-only, audited API
  call; the web app redirects owners from `/app` to `/welcome` while it is null. Existing
  organizations have null, so they see it on next sign-in.
- Derive "done" from the profile's `missing` list: no migration, but a skipped step stays
  missing, so the tutorial would never end. Rejected.
- Per-person flag in `user_metadata`: each owner would see it again; the owner chose per
  organization. Rejected.

## The how (decided)

- Migration adds `business_setup_completed_at timestamptz` (null) to `organizations`. The table
  has table-level select (no column grants), so no new grant.
- `organizationSchema` gains `business_setup_completed_at: timestamptz | null`; it flows to
  `/me` and `/org`.
- `POST /org/business-setup/complete`: owners only (`requireOrgOwner`), sets the timestamp if
  null and writes audit action `organization.business_setup_completed`; already set returns
  the organization unchanged, no audit. Repository method `markBusinessSetupComplete(id)`, in
  the fakes too.
- Web: `/welcome` route (signed-in customers, outside the app frame, like Settings).
  `RequireBusinessSetup` wraps `/app`: owner + organization + null timestamp → `/welcome`.
  `/welcome` sends anyone who does not need it to `/app`.
- Steps: 1 kind of business + industry; 2 website (+ "Read my website" after it is saved);
  3 what you sell + who your customers are; 4 main goal + what counts as a result; 5 where you
  sell or serve; 6 money (currency, monthly budget, order value, margin, customer value, with
  the store hints); 7 busy times + competitors. Starts at the first step with no saved
  answers.
- Skip puts that step's fields back to their saved values and moves on. The last step saves,
  calls complete, and lands on `/app` with a toast; if any steps were skipped the toast says
  they can be filled in later in Settings → Business.
- The form-to-API conversion (`toValues`, building the PUT body) moves from
  `BusinessProfileCard.tsx` into `lib/businessProfileForm.ts`, used by both.

## Left to the builder

Exact wording, layout of each step, and the release note (visible change).
