# 0010: Role-based access control

**Status:** accepted, 2026-12-23 ([#15](https://github.com/Rajnish-J/ADLC/issues/15), spec
[#66](https://github.com/Rajnish-J/ADLC/issues/66)). The repo owner chose the matrix, who creates projects, and the
exemption for a person's own account.

## Context

The API knows who is calling ([0006](0006-identity-linking-and-session-model.md)), but not what they may do. The web
app, the API and later the AI assistants, the extension and the orchestrator must all give the same answer. Roles are
already in the database: `users.org_role` and `project_members.role`.

## Decision

### One matrix

`PERMISSION_MATRIX` in `v2/packages/contracts/src/rbac.ts` is the only place that says what a role may do. `can()` reads
it, and everything else calls `can()`.

| Permission                                                                                                                                                                                                                                                                                                         | org_admin | owner | lead | developer | viewer |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------- | ----- | ---- | --------- | ------ |
| `org.manage`, `project.create`                                                                                                                                                                                                                                                                                     | yes       | no    | no   | no        | no     |
| `project.update`, `evidence.delete`, `repo.manage`                                                                                                                                                                                                                                                                 | yes       | yes   | no   | no        | no     |
| `project.manage_members`, `board.edit`, `story.create`, `story.assign`, `agent.configure`, `workflow.edit`, `run.approve`, `pull_request.merge`, `debug.configure`, `environment.configure`, `context.manage`, `memory.curate`, `quality.view`, `benchmark.manage`, `policy.manage`, `policy.except`, `audit.view` | yes       | yes   | yes  | no        | no     |
| `story.pickup`, `code.edit`, `pull_request.open`, `environment.use_values`, `evidence.read`                                                                                                                                                                                                                        | yes       | yes   | yes  | yes       | no     |
| `story.edit`, `story.transition`, `run.start`, `run.cancel`, `work.report`, `debug.run`, `memory.write`, `policy.personal`                                                                                                                                                                                         | yes       | yes   | yes  | own       | no     |
| `project.view`                                                                                                                                                                                                                                                                                                     | yes       | yes   | yes  | yes       | yes    |

- An org admin may do everything in every project of their organization, member or not. Anyone else who is not a member
  of a project may do nothing in it.
- **Own** means the story is assigned to the person. For `run.cancel` and `debug.run` it means they started
  the run. For `policy.personal` it means that the rules are for their own runs. For `run.start` without a story, the service passes the caller as the owner. A check without a target is refused.
- **Story moves:** a move marked `lead` in `STORY_TRANSITIONS` needs `story.assign`; the others need
  `story.transition`. Use `canTransitionStory()`.
- **Members:** a lead may add, change or remove only developers and viewers. Use `canChangeMember()`, which checks both
  the old and the new role.
- **Agents and skills** can ask for a minimum project role. Use `canUseAgent()`.

### Enforcement is in the services

- Every service that changes something calls `loadProjectAccess()` and `assertCan()` (`v2/apps/api/src/auth/access.ts`)
  itself, before it writes and in the same transaction. A check in the route is not enough, because assistants and jobs
  call services too.
- Roles are read from the database on every request, never from a token.
- A refusal is a 403 with the shared error body: `{ "error": "forbidden", "message": "..." }` (`ApiErrorSchema`).
- A project the caller may not see answers **404**, exactly like one that does not exist. A 403 would reveal which
  project keys are in use.
- The web app hides controls with `<Can>` or disables them with `can()`. That is a courtesy, not a defense.

### A person's own account is exempt

Signing in and out, creating or revoking personal access tokens, and changing one's own display name and preferences
need no permission. They only touch the caller's own rows, and every role needs them. A permission every role holds
could never refuse anyone.

## Consequences

- The project, story, catalog, run and repository services
  ([#20](https://github.com/Rajnish-J/ADLC/issues/20), [#21](https://github.com/Rajnish-J/ADLC/issues/21),
  [#23](https://github.com/Rajnish-J/ADLC/issues/23), [#24](https://github.com/Rajnish-J/ADLC/issues/24),
  [#26](https://github.com/Rajnish-J/ADLC/issues/26)) must call the guard, and test a refused role. `updateProject()`
  in `v2/apps/api/src/projects/service.ts` is the example to follow.
- `permissionChecks.test.ts` fails when a file in the API writes to the database without calling `assertCan()`, unless it
  is on the test's list of exceptions: sign-in, sessions, access tokens, the yes to one's own computer (`auth/computers.ts`), one's own sign-in accounts (`auth/identities.ts`), one's own profile (`users/service.ts`), one's
  own chats (`chat/store.ts`), what is remembered for oneself (`memory/personal.ts`,
  [#223](https://github.com/Rajnish-J/ADLC/issues/223)), one's own notifications (`notifications/service.ts`), one's own GitHub authorization (`repos/userTokens.ts`), the seed, the memory reindex
  (`memory/reindex.ts`), the repository syncs (`repos/jobs.ts` and `repos/sync.ts`) and the audit writer. Chats and personal
  memory are private to their owner, and every query in both is limited to that person. The reindex runs from the command line with no
  signed-in person and only writes vectors. Syncs run in the background, also when the API starts, with no signed-in
  person, and only mirror what GitHub holds. Whatever calls `RepoSyncRunner.enqueue()` has to check the caller first
  ([#26](https://github.com/Rajnish-J/ADLC/issues/26)). GitHub's webhooks (`repos/webhooks.ts`) have no signed-in
  person either: a signature made with `GITHUB_WEBHOOK_SECRET` proves the sender, and all they can do is queue a sync
  or mark an uninstalled connection revoked. The code index (`context/indexer.ts` and `context/jobs.ts`) follows the
  syncs in the same way, with no signed-in person, and holds only what it read in their files. Whatever calls
  `CodeIndexRunner.enqueue()` has to check the caller first ([#165](https://github.com/Rajnish-J/ADLC/issues/165)). `makePackage()` (`context/packages.ts`) stores
  what a search found. It is part of reading the code, so whatever calls it has to check that the caller may do that. The writer (`audit/record.ts`) only adds the entry of a change that its caller has already
  checked. What VS Code reports about a computer (`environments/computers.ts` and `environments/service.ts`,
  [#193](https://github.com/Rajnish-J/ADLC/issues/193)) is the person's own too: every query is limited to them, a report
  about a project needs access to it, and one for a run needs their own run. The test looks at whole files, so a second unchecked function in a file that has a check still needs a
  reviewer.
- Every service that changes something also calls `recordAudit()` in the same transaction
  ([#16](https://github.com/Rajnish-J/ADLC/issues/16)). `auditCoverage.test.ts` fails when a file writes to the database
  without it. It looks at whole files too. Its exceptions are the seed, the memory reindex, which changes no data a
  person wrote, and chats with what is remembered for one person (`memory/personal.ts`): keeping a conversation is not a
  change to platform data. What an assistant changes is audited
  by the service that makes the change. Notifications (`notifications/service.ts`) are an exception too: one is written
  in the transaction of the audited change that causes it, such as a new access token, and marking them seen changes
  only the person's own. The code index (`context/indexer.ts`) and the context packages (`context/packages.ts`)
  are exceptions as well: the platform makes them from the files, and can make them again. That a person asked for a new index is recorded.
  So is what VS Code says about a computer (`environments/computers.ts` and `environments/service.ts`): it is a state that
  comes every few seconds, and only its person sees it. The settings for environments are recorded.
- #20 must also keep the last owner of a project from being removed. The matrix does not cover that.
- `loadProjectAccess()` does not find archived projects. Restoring one needs its own query.
- The Python orchestrator checks catalog changes with the same rules ([#31](https://github.com/Rajnish-J/ADLC/issues/31)). They are
  generated from this matrix into `app/rbac.json`. After a change, run `npm run rbac:generate`; a test fails when the file
  is out of date.
- Changing what a role may do is a code change with a review, not a setting.

## Alternatives considered

- **Roles and permissions in the database:** each organization could adapt them, but nobody asked for that, and the web
  app would have to load the rules before it can draw a button.
- **Checks in a route hook only:** less code per service, but every caller that is not a route would skip them.
- **403 for a hidden project:** more helpful to someone who lacks access, but it reveals project keys.
- **Reusing `story.assign` for approving runs, as v1 did:** fewer permissions, but the two could never be separated.
