# 0014: Environments of a project: check, start, stop and look

**Status:** accepted, 2026-12-30 ([#190](https://github.com/Rajnish-J/ADLC/issues/190), spec
[#188](https://github.com/Rajnish-J/ADLC/issues/188)). The repo owner decided the scope on 2026-12-29. The research is in
[#189](../research/189-environment-descriptions-and-isolation.md). [#191](https://github.com/Rajnish-J/ADLC/issues/191) to
[#195](https://github.com/Rajnish-J/ADLC/issues/195) built it.
**Changed by [ADR 0018](0018-stored-values-of-variables.md):** a project can store values. The file and the check still
hold names only.

## Context

Agents lose time on problems that are not in the code: a port in use, a missing variable, a database that does not
answer. A project knows what it needs, but it is spread over a README, `.env.example` and the heads of people.

This feature could grow without end, up to hosting and cloud resources. It also runs commands from a file in the
repository on a person's computer, next to their secrets. Both need clear limits.

## Decision

**Where it stops.** ADLC checks, starts, stops and looks. Environments run on the developer's computer only. ADLC does not
host anything, does not start deployments, and does not touch cloud resources.

| Topic | Rule |
| --- | --- |
| **Description** | `.adlc/environment.yaml` in the repository. The extension can propose it, and a person saves it |
| **Secrets** | Names only in the file and the check ([ADR 0018](0018-stored-values-of-variables.md) lets a project store values). The file cannot hold a value of a variable that a person must set |
| **Drivers** | Processes by default. Containers only with the setting of the project, the setting of the computer, and a yes |
| **Isolation** | A git worktree and free ports for a run that wants an environment of its own |
| **Database** | Shared. ADLC warns when two runs on a computer use the same one |
| **CI and deployments** | From GitHub, to read |

### Secrets

- The check looks at whether a variable is set. It never sends, stores, logs or shows its value, and neither the address
  of a database that it tries to reach.
- Values that a service needs and that are not secret, such as the address of another local service, can be plain text
  with placeholders for ports. Anything that looks like a secret there is refused.
- Whether two runs share a database is compared on the computer. Only the answer leaves it, never the address or a hash
  of it.
- Output of services has secrets removed before an agent or the platform gets it.
- An environment of its own needs its `.env`. It is copied on the computer after a yes, and deleted with the folder.

### Commands of the repository

- They run only in a trusted folder, after a yes to the exact commands. Any change to them asks again.
- An agent can ask to start services through a tool. It gets the same question, and cannot answer it.
- ADLC stops only processes that it started. It writes down the process id and the start time, and both must match.

### The check before a run

- It is off by default. The project can ask for it, or a workflow.
- When it is asked for, the run waits at its start until the check passes. Nothing is lost: after the fix, the same run goes
  on. The wait does not use the working time of the run.
- Only these runs need an extension that knows the check. Without the setting, nothing changes.
- A try of a benchmark has nobody who could fix something, so a failed check skips it and says why.

### Who sees what

A person sees the checks and environments of their own computers. Others, leads and admins included, do not. Leads and
owners change the settings of the project.

## Consequences

- A project without the file works as before. The page then explains how to make one.
- The GitHub App needs two more permissions, *Actions: read* and *Deployments: read*. Without them, the page says so and
  everything else works. [ADR 0009](0009-github-integration.md) names them.
- Projects with fixed ports can be checked and started, but not twice at the same time.
- Two runs can still disturb each other's data. The warning is all there is in the first version.
- Windows has no polite stop for a process tree. Services there are ended at once.

## Alternatives considered

- **Dev Containers or Compose as the description.** Well known, but both need containers, which must not be the default.
- **mise.** Knows required variables, services and ports for worktrees. Its services are experimental, every developer
  must install it, and its file normally holds values. To be looked at again when they are stable.
- **No file, only a guess from what is there.** Cannot tell which variables are required or how to know that a service is
  ready.
- **A database for each run.** Needs rights over the database server or changes in the project.
- **A failed check cancels the run.** Simple, but the person has to start again after each fix.
