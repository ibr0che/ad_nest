---
description: Refactor CLAUDE.md into one current, consistent, shorter picture of the project, checked against the repository.
argument-hint: "[optional: what to focus on, e.g. 'shorten the features section']"
---

Refactor `CLAUDE.md` at the repository root: Claude's working notes for AdNest. It is kept out
of git (`.gitignore`), so this only changes the local file. Extra instructions from the owner,
if any: $ARGUMENTS

## Goal

One current, consistent picture of the project that a new session can act on, not a log of
what happened day by day. Shorter where it can be, never vaguer: every fact a session needs to
avoid a mistake stays.

## Steps

1. **Read all of `CLAUDE.md`** before changing anything.
2. **Check it against the repository**, instead of trusting it:
   - `git status --short` and `git log --oneline -5`: what is committed and what is not.
   - `pnpm exec supabase migration list --remote` (read-only): which migrations are applied;
     compare with `supabase/migrations/`.
   - Every file, folder, function, route, env variable or table the file names: confirm it
     still exists (Glob / Grep). Fix or remove references that no longer match.
   - `package.json` scripts, for the commands section.
   - Never open, read or print any `.env` file (`apps/api/.env`, `apps/web/.env`, …). Only
     `.env.example` files may be read.
3. **Rewrite**, keeping this order of sections (merge or drop a section only when empty):
   1. What AdNest is (a short paragraph).
   2. Rules from the owner (binding): keep every rule and its reason; reword only for clarity.
   3. Stack and commands.
   4. How the code is organized.
   5. Features and how they work: one entry per feature, its files and its rules.
   6. Security model (do not weaken): keep every rule.
   7. External APIs: facts that differ from older knowledge, with the date they were checked.
   8. What has been seen working, and what has not.
   9. State of the repository and database (from step 2, dated today).
   10. Decisions the owner has made (do not undo).
   11. Open questions for the owner.
   12. What is left before customers.
   13. What comes next (the owner's order).
   14. Working notes (how to work here, pitfalls).
4. **While rewriting:**
   - Where two notes disagree, keep the newest one, and remove the older one.
   - Fold "built on <date>" step notes into the feature they describe; keep the date only where
     it matters (a vendor fact checked, an owner decision, something seen working).
   - Keep everything marked unverified, not seen working, or a known weakness; never turn
     "not tested" into "works".
   - Keep owner decisions, their reasons, and anything the owner said "for now" about.
   - Write plainly: short sentences, no marketing words; one fact once.
   - Do not invent facts. If something cannot be checked, keep it and say it is unchecked.
5. **Format:** `pnpm exec prettier --write CLAUDE.md`, then
   `pnpm exec prettier --check CLAUDE.md`.
6. **Report** to the owner in plain words: the line count before and after; which
   contradictions or stale notes were removed or corrected (name each); anything found wrong
   while checking against the repository; and anything kept as unchecked. Do not paste the
   whole file.

## Do not

- Change any file other than `CLAUDE.md`.
- Commit, push, apply migrations or start dev servers.
- Drop a rule from the owner, a security rule, or an owner decision because it seems obvious.
