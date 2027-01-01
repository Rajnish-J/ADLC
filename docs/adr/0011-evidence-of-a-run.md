# 0011: Evidence of a run: what is captured, redacted and kept

**Status:** accepted, 2026-12-29 ([#149](https://github.com/Rajnish-J/ADLC/issues/149), spec
[#148](https://github.com/Rajnish-J/ADLC/issues/148)). The repo owner decided the rules below.
[#150](https://github.com/Rajnish-J/ADLC/issues/150) built the store, the endpoints and the settings. See
[As built](#as-built) for what still waits for later issues.

## Context

Debugging, recordings and quality measures ([#147](https://github.com/Rajnish-J/ADLC/issues/147)) need to know what a
coding agent did in a run. Today almost nothing of that leaves the developer's computer, on purpose: the hooks of the
extension count tools and collect file names, and forget what a tool was given. `RunEvent.summary` must never hold the
raw input of a tool, because it could hold secrets.

Evidence is one recorded fact about a run, for example a command and how it ended, a changed file or a test result.

## Decision

### What is captured

| Level | What | When |
| --- | --- | --- |
| Always | Tool name, start, end and result; file paths; exit codes; test names and results | In every project, new or old |
| Extended | Command lines, output of commands and tests, log lines, console errors, failed requests without bodies | Only after the owner of the project switches it on |
| Never | Content of files that look like secrets, environment values, request and response bodies, headers, what the model thinks | |

- The developer sees in VS Code that extended capture is on, and can pause it for a run. A pause is shown as a pause.
- Only runs are captured, never other work in the same folder.

### Redaction

- **Twice:** on the computer before sending, and on the server before storing, with the same rules.
- By the shape of known secrets, and by the values in the `.env` files of the folder. Those values are compared on the
  computer only and are never sent.
- Content that cannot be redacted is dropped, not sent. The event says so.

### Who may see it, and how long

- Events: every member of the project. Output and logs: developers and above.
- Events stay with the run. Long content is deleted after 30 days. A project can choose 1 to 90. The event stays and says
  that the content is gone.
- The owner of the project or an org admin can delete the evidence of a run. The run stays and says so, and the audit log
  names who did it.

### The AI provider

Sending evidence to the AI provider is a switch of its own in each project. It is off until the owner of the project
switches it on, because the data then leaves the platform. Without it, a diagnosis uses only fixed rules.

## As built

- **Contract:** `v2/packages/contracts/src/evidence.ts`. Each type of evidence has its own fields, and any other field is
  refused. So there is no place for a header, a body or the input of a tool.
- **Rules for secrets:** `v2/packages/core/src/redact.ts`, one set for the extension and the API. Both are tested with
  `v2/tests/redaction-cases.json`. The output of a command that names a file such as `.env` is dropped as a whole.
- **Log lines and console text are content, never part of the event,** because every member can read an event. A command
  line is part of the event.
- **A project with capture off refuses the whole batch** with `409 capture_off` and names the items. Nothing is left out
  silently.
- **Order:** the orchestrator numbers the events while the row of the run is locked. The order of a batch counts, not the
  clock of the computer. The same id counts once.
- **Late evidence:** a run takes evidence until one hour after its end.
- **After a deletion** the run takes no more evidence. Otherwise a window that sends its batch again would bring it back.
- **A new number of days** counts for what is recorded after the change.
- **Long content** is cut to 100,000 characters: the start and the end stay.
- **Test runs and diagnoses hold evidence too** (tables of [#155](https://github.com/Rajnish-J/ADLC/issues/155)): the
  command, errors and quotes from logs. They follow the same rules and have an `expires_at`. The sweeper
  deletes them at their end date, and they go when an owner deletes the evidence of a run. A diagnosis ends with the
  first text that it may quote. What stays: the numbers, names and signatures of the tests, and that there was a session.
- **Evidence goes to the AI provider** only for a diagnosis ([#157](https://github.com/Rajnish-J/ADLC/issues/157)), and only
  with `evidenceToAi` on. At most 24,000 characters go there, the closest to the failure first.

- **Test runs** are sent since [#156](https://github.com/Rajnish-J/ADLC/issues/156): the results always, and the output,
  new log lines and browser errors only with extended capture. The question before the first test command says which, and
  comes again when that changes. At most 500 tests of one run are sent as events, and those that failed come first.
- **Reading output** has a permission of its own since [#158](https://github.com/Rajnish-J/ADLC/issues/158):
  `evidence.read`, for developers and above. A diagnosis and the error of a test quote output, so a viewer gets neither:
  only which tests failed, and that there was a session.
- **A failure can be compared without its text:** the extension sends the signature of a failure also with basic capture.
  It is a hash of the text without secrets, numbers and paths.
- **What was learned from a solved failure is memory, not evidence**
  ([#160](https://github.com/Rajnish-J/ADLC/issues/160)). The proposed item has the name of the test, the title of the
  cause and the words of the person who solved it. Every member reads it, it has no end date, and it is embedded like any
  other item. The person can leave it out (`remember: false`). It never holds the evidence for the cause.
- **A search for failures with a like meaning** sends the failure to the AI provider, so it happens only when the project
  allows that. The search for the same failure compares signatures in the database, and always works.
- **What a coding agent gets from its own computer** has no secrets either. The errors in the answer of `adlc_run_tests`
  went through the same redaction as what is sent.

- **What a coding agent does** is sent since [#172](https://github.com/Rajnish-J/ADLC/issues/172). Only Claude Code
  and the [coding agent of ADLC](0015-coding-agent-in-vs-code.md) tell their tools and commands, and only the second one
  its model and tokens. For every other agent there are only the changed files, which git finds. The
  [notes on the recording](../dev/recorder-capture/README.md#what-each-agent-offers) say what each agent offers.
- **The content of changed files (the patch)** follows the rules for output: only with extended capture, read by
  developers and above, deleted at the same end date and with the evidence of the run. A file that usually holds secrets
  is in the list with its name, and never in the patch.
- **What git finds is about the folder,** so it includes what the person changes there during the run.
- **A pause** ends the recording until the person goes on. Results of steps and tests are still sent, without output, and
  so are the files that the agent names. The rules of the project hold too, so the names of changed files are still sent
  with each step ([ADR 0013](0013-quality-measures-and-policies.md)). After a pause the patch is left out for the rest of
  the run, because it would show what changed meanwhile.
- **What a step got as its context** is sent in every project since
  [#167](https://github.com/Rajnish-J/ADLC/issues/167): the id of the package, and how many pieces, tokens and changed
  files it had. Or why there was none. The code is not part of it.
- **What waits to be sent** is in `.adlc/runs` on the computer, after redaction. Git ignores that folder.

Still to come: only the evidence of a diagnosis and the patch can be read in full. The rest of the long content follows
with [#173](https://github.com/Rajnish-J/ADLC/issues/173).

## Consequences

- Every feature works in a new project from the start, with less detail until an owner switches on more.
- Redaction by shape misses secrets without a known shape. This is why extended capture is off by default.
- The [threat model](../THREAT_MODEL.md) names captured evidence as something to protect, with the threats and controls.

## Alternatives considered

- **Capture everything, redact later.** Easier to debug, but a missed secret is then stored already.
- **Keep everything on the computer.** The safest, but the web app, leads and the diagnosis would have nothing to work with.
- **Let every developer decide for themselves.** Runs of one project could then not be compared. The pause covers the
  single case.
