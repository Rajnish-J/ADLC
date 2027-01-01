# 0013: Quality: measures, fair benchmarks and policies

**Status:** accepted, 2026-12-30 ([#179](https://github.com/Rajnish-J/ADLC/issues/179), spec
[#178](https://github.com/Rajnish-J/ADLC/issues/178)). The repo owner decided the rules on 2026-12-29, and the exact
definitions on 2026-12-30.

## Context

A team chooses between coding agents by feeling, and a rule such as "never touch the migrations" is a sentence that an
agent may ignore. The *Quality* page has to give numbers that nobody misreads, and rules that a run cannot get past. Both
fail in the same way: they promise more than they can keep. So this record says what each number means and what each rule
can do.

## Decision

### Measures

They count runs with the purpose `work` that have ended, by the day they ended. Benchmark runs never count.

| Measure | Definition | Not reported when |
| --- | --- | --- |
| Finished | Completed runs ÷ completed and failed runs | |
| Finished at first try | Runs where nothing was sent back ÷ completed and failed runs | |
| Gates passed | Gates that said yes ÷ gates that gave a verdict | The run has no gate with a verdict |
| Tests green at the end | Runs whose last tests all passed, on the code that was handed in last ÷ runs with tests | No tests ran, or it is not known on which code |
| Rework | Average for each run of: plans and results that a person sent back, gates that said no and were followed by more work, and each time somebody tried the run again | |
| Working time | The median of the time from start to end, without waiting for people | The run never started |
| Tool calls, tokens | The median for each run | The coding agent does not tell. It is never shown as 0 |
| Policy problems | Results of a rule that were not excepted, by effect | The run was never checked |

- **Nothing was sent back** means: the run completed, no gate and no person said no, no step was done twice, it does not
  try another run again, and no other run tries it again. A run that repairs itself after a failed gate is finished, with
  rework.
- **Cancelled and expired runs** are shown as a number of their own. They are in no measure, because a person ended them, or
  nobody began.
- **Tests that were removed or skipped** are always shown next to *Tests green at the end*: runs that ended with fewer tests
  or more skipped ones than they began with, or that deleted a file with tests.
- **Several agents in one run:** the run counts for each of them. Only tool calls and tokens are those of the one agent.
- **Before and after:** each step keeps a hash of the instructions that its agent had, so that two versions of them can be
  compared. Older runs have none.
- **There is no total score.**
- **Few runs:** below 10 runs with data for a measure, the answer is "too few runs" and has no number. Each number comes
  with the runs behind it.
- **People:** no answer names a person, and nothing can be grouped by person.

### Benchmarks

- A **task** is a start commit, a text and test commands. It is saved only when its tests fail at the start commit and
  pass with the known solution.
- A **setup** is a coding agent, a workflow with its version, the version of the agents' instructions and, where it is
  known, a model.
- **The same start:** each try has a repository of its own with one commit. The history, other branches, tags and the
  address of the remote are not in it, so the solution cannot be looked up there.
- **Tries:** at least 3 for each task and setup before anything is concluded. The page says whether a difference is more
  than chance, with an exact test, and otherwise that nothing can be concluded.
- **An AI judge** can be asked too. Its opinion stands apart from the checks and never decides alone.
- **Changed since:** a benchmark with another version of a task or a setup is not compared without a warning.
- **Plans** are approved by the platform, and the run says so. Rules hold as in every run. A try that a rule stops has not
  solved its task. A rule that asks for an approval stops it too, because nobody is there to answer.
- **What a try does not get:** the memory of the project, the context package and the tools that search the code of the
  platform, because they can hold how the task was solved. It also teaches the memory nothing.
- **How a try is checked:** after the agent is done, the test files of the known solution are put into the folder, over
  whatever the agent made of them, and the commands of the task run. Only they decide.
- **Broken is not failed:** a try that could not be checked, such as when a program is missing, is counted apart. When a
  folder cannot be made ready, the whole benchmark stops, because every other try would fail the same way.
- **The order** of the setups changes with each round, so that none is always first.
- **Working time** is the time spent on steps.

What this cannot rule out:

- An agent with access to the web can look for the solution in a public repository.
- An agent can change what the tests stand on, such as their configuration. The recording of the run shows it.
- Submodules and files in Git LFS are not in the folder, and neither is what git ignores, such as `.env`. The commands
  that make the folder ready have to bring what the task needs.
- Most coding agents wait until the person sends the first message, so a benchmark is not fully unattended.

### Rules

| Rule | Finds | Default |
| --- | --- | --- |
| Secrets | A secret in what the run added | **Block, everywhere. Nobody can switch it off** |
| Protected paths | A change to a file in a protected place | None |
| Commands | A command that is not allowed | None |
| Size | More changed files than allowed | None |
| New packages | A new package, or one with a known hole | Note |
| Risky changes | Checks that were switched off, tests that were skipped, and similar | Note |
| Required checks | A run that ends without green tests, a passed gate or an approval | None |
| Allowed agents | A coding agent that the project does not allow. The run does not start | All allowed |

- **Effects:** *block* ends the run, *needs approval* stops it until a person decides, *note* only writes it down.
- **Layers:** everywhere, then the project, then the person who started the run. All of them are checked, and the
  strictest effect wins. A personal rule can add, never loosen.
- **Who answers *needs approval*:** an owner, a lead or an org admin. When only personal rules ask, the person who started
  the run may answer too. When a rule of the project asks, its owners and leads get a notification.
- **Asked once:** an approval holds for the files as they are. When one of them changes again, the run asks again.
- **Paths** are counted from the root of the repository, wherever the open folder is in it. `db/` is every folder with that
  name, `web/db/` only that one, `*` stands for a part of a name and `**` for any folders. Large and small letters are the
  same.
- **Exceptions** are for one place: a rule and a file, and for a secret also the exact finding. Each has a reason, a person
  and an end date of at most a year, and is in the audit log. There is no exception for a whole rule.
- **A result keeps the rule** as it was when it was checked, with its version.

### What the security checks look at

Only at what is new since the run began. What was there before, and what only moved, is nobody's finding.

- **Secrets:** a list of our own that finds few false alarms, because a finding stops the run. Where gitleaks is
  installed, it is asked too, with the settings that the project had when the run began. So a run cannot allow itself a
  secret.
- **New packages:** from the lock files of npm, pnpm, yarn, uv, Poetry, Cargo, Composer and Bundler, and from
  `go.mod`, `requirements.txt` and `package.json`. Known holes come from `npm audit` and `pnpm audit`, which send the names
  and versions of the packages to the registry, as an install does. For the others the answer is "not checked".
- **Risky changes:** a switched-off TLS check, a shell with text from outside, a skipped test, a check that was switched
  off, and a permission check that is gone. They go by patterns, so they are hints for a reviewer.
- **Programs from the repository are never used** for this. An agent could put one there that says that all is well.

An exception can name one finding: this secret, this package or this kind of change in this file.

**Two checks for gates** use the same results: `policy_clean` passes when no rule of the project found anything, and
`security_checks` when none of the three above did. Both count notes, so a team can let a note pass while the work goes on,
and still hold it at the review. The [gate policy](0008-orchestrator.md) asks for them, and no default does. Rules that
people set for themselves do not count there.

### Guidelines are not rules

Guidelines are text of the project and of the person. The agent gets both with every step, marked whose they are. No
program can check them, and the page says so. What has to hold is a rule.

### What a rule promises

| | Claude Code, ADLC | Other coding agents |
| --- | --- | --- |
| Protected paths | Refused before a tool changes the file. A command that changes it is found when the step is handed in | Found when the step is handed in |
| Commands | Refused before it runs. One that ran all the same is found when the step is handed in | **Cannot be seen.** The page says so |
| All other rules | Found when the step or the run ends | The same |

- **When a step is handed in, the platform decides**, and the run cannot go on around it. The facts come from git and the
  extension, never from what the agent says about itself.
- **The refusal in Claude Code is a help, not the wall.** When its hook gets no answer, the tool goes ahead. Claude Code
  could refuse then, but the entry stays in its settings when VS Code crashes, and would stop every later session in that
  folder.
- **The coding agent of ADLC** asks the rules inside the extension before each tool, so it always gets an answer. What its
  commands change is still found only when the step is handed in.
- **A rule that cannot be checked fails closed:** its effect counts as if it had found something, and the result says why.
  So a run needs git, and an extension that can check. Both are asked for before a run starts. The exception is *Commands*
  with an agent that tells nothing: it could never pass, so the result is "not checked" and the run goes on.
- **Pausing the recording does not pause the rules.** The names of changed files and what was found are still sent.
- **Everything that changes in the repository counts**, also what the person changes while the run works, and files that
  git was told to overlook. Files that `.gitignore` names are not seen.

### What leaves the computer

For a secret: the file, the line, its kind and a fingerprint. The fingerprint is a keyed hash that differs in each project,
so that an exception can name the finding. **The value is never sent.** For a command: only which rule it broke. For each
changed file: its path and a keyed hash of its content, which differs in each run.

Binary files are checked by name only. New text of more than about 5 MB in one file, or 32 MB in a run, is "not checked".

### Who may do what

| | Org admin, owner, lead | Developer | Viewer |
| --- | --- | --- | --- |
| See scorecards and benchmarks, make benchmarks | yes | no | no |
| See rules, problems and exceptions | yes | yes | yes |
| Change the rules and guidelines of the project, grant exceptions | yes | no | no |
| Set own rules and guidelines | yes | yes | no |

## Consequences

- **A person who controls the computer can get around all of this**: change the extension, or send another list of files.
  Rules protect from an agent that does what it should not, not from its owner. A review and the checks of the repository
  stay necessary.
- A run in a folder without git, or with an older version of the extension, cannot start any more.
- An action that is only found later has already happened on the computer. The run stops, and nothing is undone.
- Small teams see "too few runs" for weeks. That is meant.

## Alternatives considered

- **One score for each agent.** Easy to read, and it hides what it is made of.
- **Rules only as text for the agent.** No program could say whether they were kept.
- **Checking only in CI.** Finds it after the pull request, and knows nothing of the run.
- **A git worktree for each try.** Shares the history, so the solution would be one `git log` away.
