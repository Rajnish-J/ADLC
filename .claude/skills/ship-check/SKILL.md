---
name: ship-check
description: Verify an /implement branch against its wayfinder spec, run every test, tick the verified checkboxes on the spec and sub-issues (GitHub, then sync), write detailed docs in docs/dev/<feature>/ and the overview in docs/DEVELOPMENT.md, then raise the single PR to develop. Use when the user says "ship-check", "validate the implementation", "verify spec #64 and raise the PR", or "/ship-check".
disable-model-invocation: true
argument-hint: "[spec issue number] (defaults to the spec referenced by the current branch's commits)"
---

# Ship-check: verify, document, raise the PR

You are the gate between an implementation branch and `develop`. You prove the branch does everything its spec asks, prove every test passes, record that on GitHub and in the docs, and only then open **the one pull request to `develop`**. You never target `main` — the author merges `develop` into `main` themselves.

Input: `$ARGUMENTS` — optionally a spec issue number. Otherwise infer it from the branch's commits.

## Hard rules

1. **PR base is always `develop`.** Never `main`. Never push to `develop` or `main` directly.
2. **Tick only what you verified.** A checkbox is ticked only when you found the code *and* a passing test (or a concrete check) that satisfies it.
3. **Any failing check or unmet criterion stops the run** before ticking boxes or opening the PR. Report it instead.
4. **Ask before changing code.** Small gap fixes only with the author's approval; large gaps go back to `/implement`. The same "never break existing behaviour without approval" rule applies.
5. **Never weaken or skip a test**, never `--no-verify`, never force push without asking.

## Step 1 — Locate the branch and the spec

```bash
git branch --show-current               # must NOT be main or develop
git status --porcelain                  # must be clean; if not, ask
git fetch origin
git log --oneline origin/develop..HEAD  # the implementation commits
```

- Find the spec number from `$ARGUMENTS` or the commits' `Part of #<spec>` / `Refs #<n>` lines; confirm with the author if unsure.
- Load the spec and each sub-issue exactly like `/implement` Step 1 (`gh issue view`, plus `docs/wayfinder/specs/NN-*/`).
- If the branch covers only some of the spec's sub-issues, check those sub-issues in full. Still judge the spec's own criteria (Step 2); one that waits for another sub-issue stays open and does not stop the run.
- Check that each implemented sub-issue has its own commit. Report missing or merged-together commits.
- If `origin/develop` has moved ahead, ask whether to rebase or merge it in; on conflicts, stop and ask.

## Step 2 — Cross-check every requirement

For **every** acceptance criterion in the spec and in each sub-issue (and the spec's Specification section):

1. Find the code that implements it (file paths, functions).
2. Find the test or check that proves it.
3. Mark it **Done**, **Partial** or **Missing**.

**Spec criteria:** judge every still-unticked acceptance criterion of the spec against all the work on `develop` plus this branch, not only this branch's commits. An earlier PR may already meet it. Mark it Done only with the code and a passing test as proof.

Build the traceability table, which goes into the docs and the PR:

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #2 | Root `package.json` uses npm workspaces | `v2/package.json` | `npm install` in CI log | Done |

Also check that:
- nothing out of scope was added,
- no existing behaviour changed without approval (`git diff origin/develop...HEAD` on existing files; ask the author about anything suspicious),
- no new TODO/FIXME, debug logging, secrets or commented-out code slipped in.

If anything is Partial or Missing: list it, then ask the author — fix now (small, with approval, as an extra commit on the branch referencing the sub-issue) or stop and return to `/implement`.

## Step 3 — Run all the tests and checks

Run every check the project has (root and per-package scripts and the CI workflow steps): lint, typecheck, unit and integration tests, build, and for Python ruff / mypy / pytest. Tests that need Postgres use the hosted `DATABASE_URL` in `v2/.env`. Never start Docker or Docker Desktop (`npm run db:up` included) without the user's explicit permission; if the database cannot be reached, ask.

Record for each: command, pass/fail, test counts, duration. If anything fails, **stop**: report the failures with output, and do not continue to Step 4.

## Step 4 — Tick the checkboxes on GitHub, then sync

GitHub Issues is the source of truth; `docs/wayfinder/` is a generated mirror. Edit the issues, never the mirror.

For the spec issue and every sub-issue:

```bash
gh issue view <n> --json body --jq .body > "$TMP/issue-<n>.md"
# edit the file: change "- [ ]" to "- [x]" ONLY for criteria marked Done in Step 2 (the spec's own included);
# in the spec's "## Tasks" list, tick a sub-issue only when all its criteria are Done
gh issue edit <n> --body-file "$TMP/issue-<n>.md"
```

- Use the session scratchpad for the temp files. Change nothing in the body except those checkboxes, and diff before writing.
- Leave the issues **open**. `develop` is the default branch, so merging the PR closes every issue on its `Closes` lines, and the project board moves them to Done.
- Then refresh the mirror and stage it:

```bash
node docs/wayfinder/sync.mjs
git add docs/wayfinder/
```

## Step 5 — Write the feature docs

Create `docs/dev/<feature-slug>/README.md`, where `<feature-slug>` is the branch name without its prefix (`feat/foundation-developer-platform` → `docs/dev/foundation-developer-platform/`). Write it in detail for an engineer who has never seen this work:

1. **Overview** — what the feature is and why; links to the spec issue, each sub-issue, the branch.
2. **What was built** — one section per sub-issue: what changed, key design choices, the commit SHA.
3. **Files changed** — grouped by area, from `git diff --stat origin/develop...HEAD`.
4. **Architecture and decisions** — how the pieces fit (a mermaid diagram if it helps), decisions the author made during `/implement`, alternatives rejected, links to ADRs.
5. **How to run and use it** — setup, env variables, commands, endpoints or UI paths, examples.
6. **Traceability** — the table from Step 2.
7. **Test report** — every command run in Step 3 with its result and counts; the new or changed tests, each with one line on what it proves; how to rerun them.
8. **Known limitations and follow-ups** — anything deferred, out of scope or open.

Add extra files in the same folder only if a topic is too long for one page, and link them from the README.

## Step 6 — Update the parent overview `docs/DEVELOPMENT.md`

Create it if it does not exist, with a short intro ("Implementation log of the v2 build: one row per shipped spec, details in `docs/dev/`") and this table:

| Feature | Spec | Summary | Branch | PR | Docs | Date |
|---|---|---|---|---|---|---|

Add this feature's row, or update it if it is already there (newest first). Fill the PR column after Step 7, or use the branch link until the PR exists and amend before pushing. Keep the overview short: one line per feature, the detail lives in `docs/dev/`.

## Step 7 — Commit, push, raise the PR to develop

```bash
git add docs/dev/<feature-slug>/ docs/DEVELOPMENT.md docs/wayfinder/
git commit   # docs(<scope>): ship-check docs and spec status for #<spec>  (+ co-author trailer)
git push -u origin <branch>
gh pr create --base develop --head <branch> --title "<spec title without [Spec]>" --body-file "$TMP/pr.md"
```

The PR body (`pr.md`):

```markdown
## Summary
<2–4 lines: what this spec delivers>

## Sub-issues
| Sub-issue | Commit | Summary |
|---|---|---|

## Verification
<traceability table from Step 2>

## Tests
<commands, pass counts from Step 3>

## Docs
- docs/dev/<feature-slug>/README.md
- docs/DEVELOPMENT.md

Closes #<sub-issue> · Closes #<sub-issue> · … · Closes #<spec> (the spec only when all its sub-issues are done; otherwise `Part of #<spec>`)

🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

Use the PR footer the session gives you if it differs. If a PR for this branch already exists, update its body with `gh pr edit` instead of creating a second one. Then put the PR link into the `docs/DEVELOPMENT.md` row, commit (`docs: link PR in development overview`) and push.

## Step 8 — Report

Give the author: the PR URL, the traceability summary (N/N criteria done), test results, the issues ticked, the docs paths, and any follow-ups. Remind them that `develop` → `main` is theirs to raise.

Then tell them what to start next. Run this with every issue the PR completes, so it shows what opens once they are closed:

```bash
node docs/wayfinder/next.mjs --assume-closed <n>,<n>
```

End the report with these two parts:

1. **After merging** — say which issues the merge will close. Blocked work opens only when its blocking issues are closed.
2. **Start next** — recommend **one** sub-issue: its number and title, its spec, one line on why (prefer the current spec, then the sub-issue that unblocks the most other work), and the command `/implement <n>`. Below it, list any other ready sub-issues, and name a spec that newly opened because of this PR. If a spec appears under "Ready to close", say so.
