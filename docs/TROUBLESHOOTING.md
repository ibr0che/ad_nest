# Working notes and troubleshooting

Moved from the working context file on 2026-12-12 (full text).

## Working notes

- Multi-file edits: a small Node script written with the Write tool to the scratch directory,
  doing exact replacement, run with `node`. **Replace with a function** (`s.replace(a, () =>
b)`): a plain string replacement turns `$$` into `$` (it once broke the SQL tests' `$$`
  quotes). Make scripts safe to rerun and check removals took effect. A script that fails on
  one pair writes nothing for that file: fix the anchor and rerun.
- **`node -e` and heredocs with backticks, `${…}` or `\n` break in Git Bash**; regular
  expressions there lose their backslashes (seen again 2026-12-10). Put such text in a file
  with Write, or use Edit. `cat > file` with no heredoc hangs. Node needs Windows paths
  (`C:/Users/...`).
- **Before `Write`, check the path does not already exist** (a new `audit.ts` once replaced
  the activity-log schema).
- Prettier reformats after edits: re-read the exact text before a second edit. Prettier cannot
  format `.sql` (leave them).
- **Postgres regex repetition bounds go up to 255**: `{1,300}` in a check constraint is
  accepted by `create table` but fails every insert.
- Shared schemas must not import in a cycle (`entitlements.ts` ↔ `autopilot.ts` ↔
  `approval.ts`); operating modes live in `entitlements.ts` for that reason.
- A plan's JSON fields added later are optional and read with a helper that gives the old
  meaning when absent (`conversionTrackingOn`): stored plans and old requests need no
  migration.
- A write can fail with `UNKNOWN: unknown error, open …` while the dev server has the file
  open; check and rerun. The Vite dev server can keep a half-written file (blank page, "does
  not provide an export named …") or reload mid-check: `touch` the files, have the owner
  refresh, or check again.
- **New dependencies**: pnpm 12 refuses packages released in the last day. When `pnpm add`
  offers a `minimumReleaseAgeExclude` entry, refuse and pick an older version; a lockfile
  holding refused entries blocks every later install until restored. An unapproved install
  script stops `pnpm install` (`ERR_PNPM_IGNORED_BUILDS`): list it in `allowBuilds` (`false`
  unless needed), or CI breaks too.
- React's lint rules forbid `Date.now()` while rendering (`react-hooks/purity`); use an effect
  with a timer.
- `core.autocrlf=true` makes files CRLF on checkout and Prettier then fails;
  `pnpm exec prettier --write .` fixes it with no content change.
- `pnpm lint` also checks other sessions' worktrees under `.claude/worktrees/` and fails on
  them; check this checkout with `pnpm exec eslint apps packages` and
  `pnpm exec prettier --check apps packages <changed root files>`. `pnpm test` stops at the
  first failing package, so a failure in `apps/api` skips the web tests: run them on their own.
- Other sessions may edit this checkout at the same time (2026-12-04 and 2026-12-10): when a
  file changed on disk, read it before editing and do not revert it; touch only your own files.
- A second API copy sometimes runs on port 3000 from another session's preview pane; it is not
  the owner's `pnpm dev`.
- **Looking at the app**: the built-in browser pane at `localhost:5173`, after the owner signed
  in. Fine for checking: Sync (read-only), writing ad ideas, landing pages or plans, editing
  plans, asking the AI (one unit of AI usage and real OpenRouter money; a complex one ~$0.06),
  proposing, sandbox previews (one billed sandbox, 10 min). Approvals, rejections and switching
  Autopilot on stay the owner's. Only one change may wait per campaign. Set a `<select>` with
  `form_input`; click by `ref` (coordinates miss after re-renders). Screenshots can be stale;
  read the DOM. Stored rows: `await import('/src/lib/supabase.ts')` in the page and select
  (read only, RLS-limited; no cost or task type); API calls from the page with the session
  token work too. With the owner's go-ahead, admin-only columns in the **local** database:
  `docker exec supabase_db_adnest psql -U postgres -d postgres -c "select …"` (read only). An
  API error's text is in `read_network_requests`. The owner's `pnpm dev` log is not readable;
  the API restarts on every API file change (`tsx watch`), which also deletes held sandboxes.
- Tests: fake sample campaigns are synced on 2026-06-02 (stale for freshness rules) and the
  fake records decisions at a fixed time; set `synced_at` / `decided_at` where it matters.
  Metering settles after the response (`vi.waitFor`). An AI budget raise on sample campaigns
  is high risk and calls the reviewer: fakes must answer `task: 'HIGH_RISK_REVIEW'` (see
  `aiSuggestions.test.ts`) or count as UNAVAILABLE. Sandbox tests use a fake provider
  (`sandbox.test.ts`, `landingPagePreview.test.ts`); `sandboxDaytona.test.ts` mocks
  `@daytona/sdk`. Meta tests (`metaIntegration.test.ts`) use a fake `fetch` routed by path.
  Campaign creation tests (`campaignCreate.test.ts`) fake Google's mutate and read-back.
- The fakes can hide a Supabase query bug (2026-11-29: the real plans list returned drafts only
  and left out columns while tests passed). `supabaseRepositories.test.ts` pins column lists;
  add new columns to `APPROVAL_COLUMNS` and its kin in `repositories/supabase.ts`, not only the
  types.
- Queries fetched outside TanStack do not refresh after a mutation. The API allows at most 100
  rows a page; a web query asking for more fails silently. Live vendor reads (Meta accounts)
  belong outside the `'org'` query keys that every mutation refreshes.
- Vendor docs: a `web-fetch` subagent with exact URLs and facts to confirm, marking anything
  not seen as unverified. Huge reference pages are only partly read (Google's campaign fields
  page is 1.46M characters); npm's site refuses automated fetches (use `npm view`).
  OpenRouter's `/api/v1/models` and `/api/v1/endpoints/zdr` are public; Meta's `/me/adaccounts`
  reference pages return 404.
- `gh` is not installed here.
- **When a change people will notice is built, add a note at the top of `RELEASE_NOTES`**
  (`apps/web/src/lib/releaseNotes.ts`; id `yyyy-mm-dd-<slug>`, never changed once deployed;
  plain words, 1–5 points). Fixes and internal work get none. Tell the owner the wording.
- When reporting to the owner, write plainly: what changed, what was and was not tested, what
  they need to do.
