# 0012: Replay of a run: play back, restore, try again

**Status:** accepted, 2026-12-30. Proposed 2026-12-29 ([#174](https://github.com/Rajnish-J/ADLC/issues/174), spec
[#170](https://github.com/Rajnish-J/ADLC/issues/170)). The repo owner decided the rules, and
[#175](https://github.com/Rajnish-J/ADLC/issues/175) built restoring and trying again. The section
[As built](#as-built) says how, and where it is less than decided.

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

## As built

- **Saving.** When an agent step begins, the extension writes all files that git does not ignore as a commit under
  `refs/adlc/<run>/<step>`. It uses an index of its own, so the files, the index, the branches and the stash stay as they
  are. The event `files.saved` tells the platform that there is something to restore, and nothing about the files.
- **When nothing is saved:** without git, in a repository without a commit, or when the agent may already have started
  because saving took longer than 10 seconds. The page then offers no restore.
- **Restoring.** After a yes, the extension makes a worktree next to the repository, in `<repository>-adlc/`, on a branch
  `adlc/<run>-<step>` that starts at the commit of that time. What was not committed then shows as changes. It opens in a
  new window.
- **Trying again.** The new run waits 15 minutes for its folder. Only a window whose folder was made with the files of that
  step can take it, and a folder serves one run. The steps before it are copied as done and name the run they came from.
  Approvals are not taken over, so a person is asked again.
- **What the agent learns.** The tool `adlc_get_run_history` tells what was tried before, in at most 6,000 characters.
- **Cleaning up.** Saved files go after 30 days. A folder that was made more than 30 days ago is deleted only after a yes,
  whether it has changes or not. Its branch stays when it has commits.
- **On another computer nothing can be restored.** The decision above allowed it with the captured patch. That patch covers
  the whole run and not one step, so it cannot give the files of a step. VS Code says why, and that a new run can start
  from the beginning.
- **Submodules:** git keeps only which commit each was at. Their folders are empty after a restore, and the question says
  so before.

## Consequences

- The saved files are normal git objects. `git push` does not send them, but `git push --mirror` would, and
  `git log --all` shows them.
- A new file with a secret that git does not ignore is in the saved files too. It stays on the computer, where the file is.
- [ADR 0008](0008-orchestrator.md) stays true: a run that was cut off is never continued by itself.
- After 30 days, or on a computer without the states, a person can only start from the beginning.

## Alternatives considered

- **The same result every time.** Needs recorded answers of the model and of every service, which the agents do not offer.
- **Keep states on the platform.** Works on every computer, but stores the source code of every step.
- **Keep states until the story is done.** Long stories would fill the disk.
