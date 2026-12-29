# 0012: Replay of a run: play back, restore, try again

**Status:** proposed, 2026-12-29 ([#174](https://github.com/Rajnish-J/ADLC/issues/174), spec
[#170](https://github.com/Rajnish-J/ADLC/issues/170)). The repo owner decided the rules below. Nothing of it is built yet:
[#175](https://github.com/Rajnish-J/ADLC/issues/175) builds it and accepts this ADR.

## Context

"Replay" can promise too much. A coding agent does not answer the same way twice, and most agents have no setting for
that. Databases and other services do not go back in time either. The product needs words that keep these things apart.

## Decision

| Word in the product | What it does |
| --- | --- |
| **Play back** | Shows what happened. Runs nothing |
| **Restore** | Puts the files as they were at the start of a step into a new git worktree |
| **Try again from here** | Starts a new governed run from a step, with the restored files |

- **The same result is not promised.** The agent may do something else, and the page says so before it starts. The product
  never says "reproduce".
- **What is restored:** tracked files, and new files that git does not ignore. Not databases, services or installed
  packages. The page says so before it starts.
- **The person's folder is never touched.** A worktree with changes is never deleted without asking.
- **Where states are kept:** as git objects in the local repository, under a hidden ref, and not on the platform. The
  extension deletes them after 30 days.
- **On another computer** it works only when the start commit is there and the patch was captured. Otherwise the button
  says why not.
- **A new run is a full run.** It has its own approvals, gates and budget. Earlier approvals do not count. It uses the
  workflow version of the first run, and the current one can be chosen.

## Consequences

- [ADR 0008](0008-orchestrator.md) stays true: a run that was cut off is never continued by itself.
- After 30 days, or on a computer without the states, a person can only start from the beginning.

## Alternatives considered

- **The same result every time.** Needs recorded answers of the model and of every service, which the agents do not offer.
- **Keep states on the platform.** Works on every computer, but stores the source code of every step.
- **Keep states until the story is done.** Long stories would fill the disk.
