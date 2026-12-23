---
name: implement
description: Implement a wayfinder spec, or one of its sub-issues, end to end — clarify doubts with the author, branch from develop (feat/<name> or fix/<name>), write code and tests for every sub-issue, one commit per sub-issue, push. Never breaks existing behaviour without the author's approval and never opens a PR (that is /ship-check's job). Use when the user says "implement spec #64", "implement this spec", "implement issue #3", or "/implement".
disable-model-invocation: true
argument-hint: "<spec or sub-issue number | path to spec.md | spec folder>"
---

# Implement a spec

You are implementing **everything a spec asks for**, one sub-issue at a time, on a fresh feature branch cut from `develop`. You write the code and the tests. You do not open a pull request: when you finish, the author runs `/ship-check`, which verifies the work, writes the docs and raises the PR.

Input: `$ARGUMENTS` — a spec issue number (e.g. `64`), a sub-issue number (e.g. `3`), a path to a `spec.md`, or a spec folder under `docs/wayfinder/specs/`. If it is missing, run `node docs/wayfinder/next.mjs`, show what is ready and ask which to implement.

Given a sub-issue, implement **only that one**: load its parent spec for context, and treat the spec's other sub-issues as out of scope.

## Hard rules (never break these)

1. **Base branch is always `develop`.** Never branch from `main`. Never commit or push to `main` or `develop` directly.
2. **Ask, don't guess.** Any doubt about scope, behaviour, naming, data shape or approach goes to the author through AskUserQuestion before you write the code it affects.
3. **Never break existing code or functionality without the author's approval.** If a change would alter or remove existing public behaviour, an API, a route, a schema/migration, a config contract, or an existing test — or would make a previously passing check fail — **stop and ask**. Without an explicit yes, find another way or leave it out.
4. **Never delete, skip or weaken a test to make it pass.** No `.skip`, no loosened assertions, no `--no-verify`, no force push.
5. **One commit per sub-issue.** A spec with 5 sub-issues ends with exactly 5 implementation commits on the branch.
6. **No PR.** Push the branch; `/ship-check` raises the single PR to `develop`.

## Step 1 — Load the spec and its sub-issues

GitHub Issues is the source of truth; `docs/wayfinder/` is a read-only mirror of it.

1. Resolve the spec:
   - issue number → `gh issue view <n> --json number,title,body,state,labels,url`
   - sub-issue number → its parent is the spec: `gh api repos/{owner}/{repo}/issues/<n>/parent --jq .number`
   - path / spec folder → read `docs/wayfinder/specs/NN-*/spec.md`, take the `issue:` number from its front-matter and still fetch the live issue (the mirror may be stale).
2. Read the spec's **Goal, In scope, Out of scope, Specification, Acceptance criteria, Tasks, Risks**.
3. For every sub-issue in the `## Tasks` list: `gh issue view <n>` and the matching `docs/wayfinder/specs/NN-*/tasks/<n>-*.md`. Collect each one's acceptance criteria, notes and `blocked_by`.
4. Skip sub-issues that are already closed or fully ticked, and say so.
5. **Check the blockers** before planning: `node docs/wayfinder/next.mjs` lists what is ready and what each blocked spec waits for.
   - The requested spec or sub-issue is blocked → stop. Name the open issues it waits for, suggest what is ready instead, and ask the author how to proceed.
   - A blocker's PR is already merged to `develop` but the issue is still open → say so and ask whether to close it. A merge closes only the issues on the PR's `Closes` lines.
   - Otherwise order the remaining sub-issues by dependency (`blocked_by` first, then the order in the Tasks list).
6. Read the code the spec touches: existing modules, conventions, test framework, scripts (`package.json`, `pyproject.toml`, CI workflows), ADRs in `docs/adr/`.

## Step 2 — Clarify before coding

Write a short implementation plan for the author: per sub-issue, what you will build, which files, which tests. Alongside it list every:

- ambiguity or missing detail in the spec,
- conflict between the spec and the existing code,
- decision the spec leaves open (libraries, naming, data shape, error behaviour),
- place where the spec would require changing existing behaviour.

Ask about all of them with AskUserQuestion (batch related questions, recommend an option where you have one). Do not start coding until the plan and the answers are confirmed. Whenever a **new** doubt appears later, stop and ask again — do not assume.

## Step 3 — Create the branch from develop

```bash
git status --porcelain          # must be empty; if not, stop and ask the author
git fetch origin
git checkout develop
git pull --ff-only origin develop
git checkout -b <type>/<name>
```

- `<type>` is `feat` for new capability, `fix` for a bug fix (use `chore`/`refactor` only if the author agrees).
- `<name>` is a short kebab-case slug from the spec title, e.g. `[Spec] Foundation and developer platform` → `feat/foundation-developer-platform`.
- Confirm the branch name with the author before creating it. If the branch already exists, ask whether to continue on it or pick a new name.

## Step 4 — Baseline the checks

Before changing anything, find and run the project's existing checks (root and per-package scripts, CI workflow steps): lint, typecheck, tests, build — and for Python, ruff / mypy / pytest. Record the result of each.

- Any check that already fails on `develop` is a **pre-existing failure**: note it, tell the author, and do not count it against your changes (do not "fix" it unless asked).
- If no checks exist yet (e.g. the spec creates the toolchain), say so; the checks the spec introduces become the gate.

## Step 5 — Implement each sub-issue, one commit each

For each sub-issue, in the order from Step 1:

1. **Build it.** Satisfy every acceptance criterion of the sub-issue and the parts of the spec's Specification it covers. Follow the existing code's conventions, structure and style. Stay inside the spec's scope; anything out of scope goes in the final summary as a follow-up, not in the code.
2. **Test it.** Add or extend tests that prove each acceptance criterion — unit tests for logic, integration tests for routes/DB/services, using the repo's existing framework and patterns. Cover the error and edge cases the spec names.
3. **Guard existing behaviour.** Before committing, review your diff (`git diff`) for any change to existing behaviour, public interfaces, schemas or tests. If you find one the author has not approved, stop and ask (Hard rule 3).
4. **Run every check** from Step 4. All must pass except the recorded pre-existing failures. If something fails, fix the code — never the test's intent.
5. **Commit only this sub-issue's files** (stage paths explicitly, never `git add -A` blindly):

   ```
   feat(<scope>): <sub-issue title without the [Prefix]> (#<n>)

   - <acceptance criterion 1 — how it is met>
   - <acceptance criterion 2 — how it is met>
   Tests: <test files added/changed>

   Refs #<n>
   Part of #<spec>
   ```

   Use `fix(...)` on a fix branch. End the message with the co-author trailer the session gives you. Use `Refs`, not `Closes` — the PR from `/ship-check` closes the issues.

6. Tell the author in one line which sub-issue is done and move to the next.

If a sub-issue cannot be finished (blocked, needs a decision, out of time), do not commit half of it silently: stop, explain, and ask whether to commit it as work in progress or leave it out.

## Step 6 — Push and hand off

```bash
git log --oneline origin/develop..HEAD   # expect exactly one commit per implemented sub-issue
git push -u origin <branch>
```

Do **not** run `gh pr create`. Finish with a summary:

- branch name and base (`develop`),
- a table: sub-issue → commit SHA → what was built → tests added,
- check results (and any pre-existing failures),
- decisions the author made along the way,
- open questions and out-of-scope follow-ups,
- next step: **run `/ship-check`** to verify, document and raise the PR to `develop`.
