# 0011: Evidence of a run: what is captured, redacted and kept

**Status:** proposed, 2026-12-29 ([#149](https://github.com/Rajnish-J/ADLC/issues/149), spec
[#148](https://github.com/Rajnish-J/ADLC/issues/148)). The repo owner decided the rules below. Nothing of it is built
yet: [#150](https://github.com/Rajnish-J/ADLC/issues/150) builds it and accepts this ADR.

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

## Consequences

- Every feature works in a new project from the start, with less detail until an owner switches on more.
- Redaction by shape misses secrets without a known shape. This is why extended capture is off by default.
- The [threat model](../THREAT_MODEL.md) names captured evidence as something to protect. The pull request that builds it
  adds the threats and controls.

## Alternatives considered

- **Capture everything, redact later.** Easier to debug, but a missed secret is then stored already.
- **Keep everything on the computer.** The safest, but the web app, leads and the diagnosis would have nothing to work with.
- **Let every developer decide for themselves.** Runs of one project could then not be compared. The pause covers the
  single case.
