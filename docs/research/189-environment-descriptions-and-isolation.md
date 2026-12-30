# Research: environment descriptions and isolation

- **Issue:** [#189](https://github.com/Rajnish-J/ADLC/issues/189), part of spec [#188](https://github.com/Rajnish-J/ADLC/issues/188)
- **Unblocks:** [#190](https://github.com/Rajnish-J/ADLC/issues/190) (scope), [#191](https://github.com/Rajnish-J/ADLC/issues/191) (description), [#192](https://github.com/Rajnish-J/ADLC/issues/192) (check, start, stop), [#194](https://github.com/Rajnish-J/ADLC/issues/194) (CI and deployments)
- **Researched:** 2026-12-30, from documentation. Nothing was installed or started, and no container was used

Numbers in brackets point to the [sources](#8-sources).

## 1. Summary and recommendations

| Question | Recommendation |
|---|---|
| Is an own file needed? | Yes, a small one: `.adlc/environment.yaml`. No format that people already have covers tools, names of variables, services and their health without containers (§2) |
| What about the files that exist? | Read them once to **propose** the file: `package.json`, `.env.example`, `pyproject.toml`, `docker-compose.yml` (§3) |
| How to keep two runs apart? | A git worktree and free ports (§4) |
| A database for each run? | Not in the first version. Warn when two runs share one (§5) |
| How to stop a service? | Its whole process tree, and only a process whose id **and** start time are the ones that were written down (§6) |
| Which rights on GitHub? | **Actions: read** and **Deployments: read**. The App of [ADR 0009](../adr/0009-github-integration.md) has neither (§7) |

**Three traps**

1. **A process id is not an identity.** The system gives it to another program later. A stop after a restart of VS Code
   could end a program that ADLC never started.
2. **A worktree is less than an environment.** It separates files. Ports, databases and ignored files such as `.env` stay
   shared or are missing [9] [10].
3. **More rights for the App do not arrive by themselves.** The owner of each installation must accept them. Until then,
   reading CI fails and everything else must go on working.

## 2. What the existing formats describe

| Format | Tools | Names of variables | Services | Health and order | Without containers |
|---|---|---|---|---|---|
| Dev Containers | through the image | `secrets`: name, description and link, only as a recommendation [2] | through Compose | no | no |
| Compose | through the image | with values, or from a file | yes | yes: `healthcheck`, `depends_on` with `service_healthy` [3] | no |
| devbox | yes, with Nix | with values | yes, with process-compose [4] | through process-compose | yes |
| mise | yes | `required = true`, with a help text [5] | `[daemons]`, **experimental** [6] | yes | yes |
| Procfile | no | no | a name and a command [7] | no | yes |
| `.env.example` | no | yes, with examples in comments. No common way to say "required" | no | no | yes |

**mise is the closest.** It knows required variables, services, readiness and a port for each worktree. It is not the
choice for now, for these reasons:

- Its services are marked experimental: "can change in any release" [6].
- Every developer has to install mise, and it needs a second program, pitchfork, for the services [6].
- `mise.toml` normally holds **values** in `[env]`. Our rule is names only, and a check cannot promise that for a file with
  another purpose.

**So an own file is needed, but it must stay small.** It names what to look for and what to run. It does not install
anything, and it has no templates, inheritance or conditions. If the services of mise become stable, a proposal made
from `mise.toml` is the first thing to add.

## 3. What a proposal can read

| File | What it gives | What it cannot give |
|---|---|---|
| `package.json` | The Node version in `engines`, the lock file, scripts that start with `dev` or `start` | Ports, health |
| `.env.example` | Names, and the comment above as the explanation. Its values must not be copied | Whether a variable is required |
| `pyproject.toml` | The Python version, `uv.lock` | How the service is started |
| `docker-compose.yml` | Names, ports, `depends_on` | A command that runs without a container |

A proposal is a start and not an answer. A person reads it before it is saved.

## 4. Keeping runs apart

| Way | Separates | Costs |
|---|---|---|
| git worktree | files, branch | packages are installed again; ignored files are missing |
| worktree and free ports | also the services | the project must take its ports from variables |
| containers | also programs and the system | an image, a container program, a yes from the person |
| small virtual machines | everything | a service that runs them; out of scope in the spec |

Reports from teams with several agents agree: worktrees are the usual start, and ports and databases are where they stop
helping [9] [10] [11]. The recommendation is the second row. The extension already makes worktrees to restore a step
([ADR 0012](../adr/0012-replay-of-a-run.md)).

- **Ports:** ask the system for a free one, and hand it to the services through placeholders. A project with fixed ports
  cannot have two environments, and the check should say so.
- **`.env`:** a new worktree has none. Copying it is a decision of the person, because it puts secrets in a second place.

## 5. A database for each run

| Way | Works with | Problem |
|---|---|---|
| A schema | any Postgres | migrations and extensions often name `public` |
| A template database | an own server | the copy fails while anyone is connected to the source [8] |
| A branch of a hosted database | providers such as Neon, where it is copy-on-write [12] | needs a key with rights over the database |

Each way needs either more rights or changes in the project. This supports the decision in #190: runs share the
developer's database, and ADLC warns. The comparison needs the address of the database, so it must happen on the
computer.

## 6. Processes, ports and logs from Node

| Topic | Linux and macOS | Windows |
|---|---|---|
| Stop a whole tree | `detached: true` makes a new process group, and a negative id signals the group [1] | no groups, and a group id is an error [1]. `taskkill /T /F` ends the tree |
| Ask it to stop politely | `SIGTERM`, then `SIGKILL` after a while | not possible: `SIGTERM` ends it at once [1] |
| A parent that is gone | the group is still there | `taskkill /T` does not find its children [13] |
| Is it alive? | `process.kill(id, 0)` [1] | the same |
| Is it still the same one? | start time from `ps -o lstart=` | start time from PowerShell |
| Who holds a port? | `lsof`, or `ss` on Linux | `Get-NetTCPConnection` |

- `kill()` alone is not enough: on Linux the children of a killed process live on, for example when a shell started
  them [1]. `npm run` is such a case.
- The register of started processes must be written **before** the service is reported as started, or a crash in between
  leaves a process that nobody knows.
- The name of who holds a port is a help and not a promise: the system may hide processes of other users.
- Logs need a limit for each service, and secrets removed before anything leaves the computer.

The extension already does the first row in `apps/extension/src/debug/process.ts`.

## 7. GitHub: CI runs and deployments

GitHub publishes which endpoint needs which permission [14]. For an App installation:

| What | Endpoint | Permission |
|---|---|---|
| Runs of a repository | `GET /repos/{owner}/{repo}/actions/runs` | Actions: read |
| Jobs of a run | `GET …/actions/runs/{run_id}/jobs` | Actions: read |
| Files of a run | `GET …/actions/runs/{run_id}/artifacts`, `GET …/actions/artifacts/{artifact_id}/{archive_format}` | Actions: read |
| Environments | `GET /repos/{owner}/{repo}/environments` | Actions: read |
| Deployments | `GET /repos/{owner}/{repo}/deployments` | Deployments: read |
| State of a deployment | `GET …/deployments/{deployment_id}/statuses` | Deployments: read |
| Event `workflow_run` | webhook | Actions: read [15] |
| Event `deployment_status` | webhook | Deployments: read [15] |

- The App of ADR 0009 has Email addresses, Metadata and Contents. **Both permissions are missing.**
- A token for an installation can only ask for rights that the installation has. Asking for more fails as a whole. The
  token for CI must therefore be **separate** from the one that syncs files, or an App without the new rights stops
  syncing.
- GitHub sends no event when a deployment becomes inactive [15]. The page must ask again now and then, and not rely on
  events only.
- A download of an artifact answers with a redirect to another host. The token must not be sent there.
- Fine-grained personal access tokens have the same two permissions.

## 8. Sources

1. Node.js, [`child_process`](https://nodejs.org/docs/latest-v24.x/api/child_process.html) (`options.detached`, `subprocess.kill`) and [`process.kill`](https://nodejs.org/docs/latest-v24.x/api/process.html#processkillpid-signal)
2. Dev Containers, [declarative secrets](https://github.com/devcontainers/spec/blob/main/docs/specs/declarative-secrets.md) and [reference of `devcontainer.json`](https://containers.dev/implementors/json_reference/)
3. Compose, [workload specification](https://github.com/compose-spec/compose-spec/blob/main/workload_spec.md) and [startup order](https://docs.docker.com/compose/how-tos/startup-order)
4. devbox, [services](https://www.jetify.com/docs/devbox/guides/services)
5. mise, [required variables](https://github.com/jdx/mise/blob/main/docs/environments/index.md)
6. mise, [daemons](https://github.com/jdx/mise/blob/main/docs/daemons.md)
7. Heroku, [the Procfile](https://devcenter.heroku.com/articles/procfile), and [foreman](https://dyn.manpages.debian.org/trixie/ruby-foreman/foreman.1)
8. PostgreSQL, [template databases](https://www.postgresql.org/docs/current/manage-ag-templatedbs.html)
9. Upsun, [git worktrees for parallel agents](https://developer.upsun.com/posts/ai/git-worktrees-for-parallel-ai-coding-agents) (read as a search result only)
10. Augusto Chirico, [worktrees and infrastructure](https://dev.to/augusto_chirico/claude-code-loves-worktrees-your-infrastructure-doesnt-kfi) (read as a search result only)
11. MindStudio, [parallel agents with worktrees](https://www.mindstudio.ai/blog/parallel-ai-coding-agents-git-worktrees) (read as a search result only)
12. Neon, [branching](https://neon.com/use-cases/branching-workflows.md) (read as a search result only)
13. execa, [`kill-descendants.js`](https://app.unpkg.com/execa@10.2.0/files/lib/terminate/kill-descendants.js) (read as a search result only)
14. GitHub, [permissions required for GitHub Apps](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps), checked in the [data behind the page](https://github.com/github/docs/blob/main/src/github-apps/data/fpt-2022-11-28/server-to-server-permissions.json)
15. GitHub, [webhook events](https://docs.github.com/en/webhooks/webhook-events-and-payloads) (read as a search result only)
