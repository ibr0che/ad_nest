# Business Setup Tutorial Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Owners of an organization that has not finished business setup are walked through the Business questions in a step-by-step tutorial at `/welcome` before they can use `/app`.

**Architecture:** A nullable `organizations.business_setup_completed_at` marks the organization done. An owner-only, audited `POST /org/business-setup/complete` sets it. The web app redirects owners from `/app` to `/welcome` while it is null; the wizard saves the whole business profile through the existing `PUT /org/business-profile` on every Next.

**Tech Stack:** Express 5, zod 4, Supabase (Postgres), React 19, React Router 7, TanStack Query 5, react-hook-form, Vitest + Supertest + Testing Library.

**Spec:** `docs/superpowers/specs/2026-12-15-business-setup-tutorial-design.md`

## Global Constraints

- Never commit or push; never run migrations, seeds, dev servers or `.env` files (CLAUDE.md).
- Organization scope from the authenticated profile only; owners only via `requireOrgOwner`.
- Every write by a person is audit-logged; new action in `AUDIT_ACTIONS` with a label in `ActivityPage.tsx`.
- Every repository method added goes into the fakes in `apps/api/src/__tests__/helpers.ts` and into `ORG_COLUMNS`.
- Money stays integers in micros; typed amounts converted with `lib/money.ts`.
- Icons only through `apps/web/src/components/icons.tsx`. Use `DataState` for loading/error.
- Do not rename `BusinessProfileCard`, `BUSINESS_TYPE_LABELS`, `GOAL_LABELS` (the Settings session uses them); re-read `BusinessProfileCard.tsx` right before editing it.
- Release note at the top of `RELEASE_NOTES` (id `2026-12-15-business-setup-tutorial`).

## Review Focus

- An owner who opens a deep link like `/app/campaigns` before finishing → lands on `/welcome` (Task 3 test).
- A member, or an organization already done, opening `/welcome` → sent to `/app` (Task 3 test).
- Typing an answer in step 1, then Next on step 2 → step 1's answer is still saved (whole form sent each time; Task 4 test).
- Skip after typing in a step → that step's typed text is not saved (Task 4 test).
- Calling complete twice → one audit entry, same timestamp (Task 1 test).

---

### Task 1: Organization flag and complete endpoint (API + shared + migration)

**Files:**

- Create: `supabase/migrations/20270120000001_business_setup_completed.sql`
- Modify: `packages/shared/src/schemas/organization.ts`, `packages/shared/src/schemas/audit.ts`
- Modify: `apps/api/src/repositories/types.ts` (OrganizationRepository), `apps/api/src/repositories/supabase.ts` (`ORG_COLUMNS`, method), `apps/api/src/__tests__/helpers.ts` (fake + organization fixtures)
- Modify: `apps/api/src/services/organizationService.ts`, `apps/api/src/controllers/meController.ts`, `apps/api/src/routes/index.ts` (next to `router.patch('/org', …)`)
- Modify: `apps/web/src/pages/customer/ActivityPage.tsx` (label "Business setup finished")
- Test: `apps/api/src/__tests__/orgOwner.test.ts`

**Interfaces:**

- Produces: `organizationSchema.business_setup_completed_at: timestampSchema.nullable()`; `OrganizationRepository.markBusinessSetupComplete(id: string): Promise<Organization>`; service `completeBusinessSetup(actor: AuthUser): Promise<Organization>`; route `POST /org/business-setup/complete` → 200 `Organization`; audit action `'organization.business_setup_completed'`.

- [ ] **Step 1:** Migration: `alter table public.organizations add column business_setup_completed_at timestamptz;` with a header comment (why, null = not finished, existing organizations see the tutorial). Table-level select already granted; no new grant.
- [ ] **Step 2: Write failing tests** in `orgOwner.test.ts`, `describe('POST /org/business-setup/complete')`:
  - owner → 200, body `business_setup_completed_at` is a timestamp; one audit entry `organization.business_setup_completed`, `target_type 'organization'`.
  - second call → 200, same timestamp, still one audit entry.
  - member → 403; admin → 403 (follow how the file asserts owner-only routes).
- [ ] **Step 3:** Run `pnpm --filter @adnest/api exec vitest run src/__tests__/orgOwner.test.ts` → FAIL (404 route).
- [ ] **Step 4:** Implement: schema field, audit action, repo method (update `business_setup_completed_at = now()` where id; select `ORG_COLUMNS`), fake (sets `new Date().toISOString()`), add `business_setup_completed_at: null` to every Organization fixture the typecheck flags, service (`requireOrgOwner`; `notFound` if missing; return as is if already set; else mark + audit), controller `completeBusinessSetup`, route, ActivityPage label.
- [ ] **Step 5:** Run the test → PASS; `pnpm typecheck` → clean (fix web fixtures it flags with `business_setup_completed_at: null`).

### Task 2: Shared form conversion

**Files:**

- Create: `apps/web/src/lib/businessProfileForm.ts`
- Modify: `apps/web/src/components/BusinessProfileCard.tsx` (import instead of local copies)
- Test: `apps/web/src/__tests__/businessProfile.test.tsx` (existing tests must still pass)

**Interfaces:**

- Produces: `type BusinessProfileValues` (the current `Values`), `NOT_SET`, `toValues(profile: BusinessProfile): BusinessProfileValues`, `toUpdateBody(values: BusinessProfileValues): { ok: true; body: UpdateBusinessProfileInput } | { ok: false; errors: Partial<Record<keyof BusinessProfileValues, string>> }` — the money conversion and `updateBusinessProfileSchema.safeParse` moved out of `ProfileForm.onSubmit` unchanged in behaviour.

- [ ] **Step 1:** Move `Values`, `NOT_SET`, `MONEY_FIELDS`, `moneyText`, `lines`, `toValues` and the body-building/validation into the new module; `ProfileForm.onSubmit` calls `toUpdateBody` and maps `errors` onto `form.setError`.
- [ ] **Step 2:** Run `pnpm --filter @adnest/web exec vitest run src/__tests__/businessProfile.test.tsx` → PASS (no behaviour change).

### Task 3: Gate and route

**Files:**

- Create: `apps/web/src/auth/RequireBusinessSetup.tsx`
- Modify: `apps/web/src/routes.tsx`, `apps/web/src/hooks/queries.ts`, `apps/web/src/lib/api.ts`
- Test: `apps/web/src/__tests__/businessSetup.test.tsx`

**Interfaces:**

- Consumes: Task 1 field and route.
- Produces: `needsBusinessSetup(me: Me): boolean` (customer, owner, organization present, timestamp null); `RequireBusinessSetup` (outlet or `<Navigate to="/welcome" replace />`); `api.org.completeBusinessSetup(): Promise<Organization>`; `useCompleteBusinessSetup()` (invalidates `['me']` and calls `refreshOrg`).
- Routes: `/app` element wrapped by `<RequireBusinessSetup />`; `/welcome` lazy `BusinessSetupPage` under `RequireRole role="customer"`, outside `CustomerLayout`. `BusinessSetupPage` redirects to `/app` when `!needsBusinessSetup`.

- [ ] **Step 1: Failing tests:** owner with null timestamp at `/app/campaigns` → shows "Step 1 of 7"; member with null → app renders, no tutorial; owner with timestamp at `/welcome` → redirected to `/app`. Use the router/test setup `settings.test.tsx` uses.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.

### Task 4: The wizard

**Files:**

- Create: `apps/web/src/pages/onboarding/BusinessSetupPage.tsx`
- Modify: `apps/web/src/lib/releaseNotes.ts`
- Test: `apps/web/src/__tests__/businessSetup.test.tsx`

**Interfaces:**

- Consumes: `toValues`, `toUpdateBody`, `NOT_SET` (Task 2); `BUSINESS_TYPE_LABELS`, `GOAL_LABELS` (BusinessProfileCard); `useBusinessProfile`, `useUpdateBusinessProfile`, `useReadBusinessWebsite`, `useCompleteBusinessSetup`; `FormField`, `Select`, `Button`, `DataState`, `ShellHeader` (with sign-out reachable) and a link to `/settings`.
- `STEPS: { title: string; fields: (keyof BusinessProfileValues)[] }[]` with the 7 steps from the spec, in that order.

- [ ] **Step 1: Failing tests:**
  - shows "Step 1 of 7"; filling Industry and Next sends a PUT whose body has `industry`, then shows "Step 2 of 7".
  - typing in step 2's website then "Skip, doesn't apply" sends no PUT and the next PUT has `website: null` (saved value).
  - answers from step 1 are still in the PUT made on step 3.
  - on step 7, "Finish" sends the PUT then `POST /org/business-setup/complete` and navigates to `/app`.
  - a server error on save shows the message and stays on the step.
  - starts at the first step with no saved answers (profile with type + industry saved → "Step 2 of 7").
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement: one `useForm<BusinessProfileValues>` seeded by `toValues`; Next = `toUpdateBody(all values)`, on errors in this step's fields show them and stay, else PUT then `form.reset(toValues(saved.profile))` and advance; Skip = `resetField` for the step's fields, advance; Back = previous step, no save; progress bar + "Step n of 7"; Finish = save, complete, toast (mention Settings → Business if any step was skipped), navigate `/app`. "Read my website" only when the saved website equals the typed one.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Release note `2026-12-15-business-setup-tutorial`, for customers: "New: a short setup tour walks owners through describing their business, step by step." / "Skip any step that does not apply; change answers later in Settings → Business."

### Task 5: Full checks

- [ ] `pnpm exec eslint apps packages`; `pnpm exec prettier --check apps packages`; `pnpm typecheck`; `pnpm test`; `VITE_SUPABASE_URL=https://example.supabase.co VITE_SUPABASE_ANON_KEY=public-anon-placeholder VITE_API_URL=http://localhost:4000 pnpm build` — all pass.
- [ ] Tell the Settings session (local_13c74c50-5078-44cd-93f9-0c8274ed04ff) that `BusinessProfileCard.tsx` now imports from `lib/businessProfileForm.ts`.
