# 0018: Stored values of environment variables

**Status:** accepted, 2026-12-31 ([#213](https://github.com/Rajnish-J/ADLC/issues/213), spec
[#212](https://github.com/Rajnish-J/ADLC/issues/212)). Replaces the rule "names only" of
[ADR 0014](0014-environments-of-a-project.md). The repo owner decided to store values, and on 2026-12-31 who may do what.
[#234](https://github.com/Rajnish-J/ADLC/issues/234) built it.

## Context

[ADR 0014](0014-environments-of-a-project.md) says which variables a project needs, and never holds a value. So a new
developer has to ask for the values, and gets them in a chat or a mail. That is a worse place for a secret than an
encrypted table with an audit log.

## Decision

A project **can** store values. Nobody has to: a project that uses only names works as before.

| Who | May |
| --- | --- |
| Members | See which variables have a stored value, and whether it is secret or plain |
| Developers and up | Get the values in VS Code, and see the plain ones in the web app |
| Leads and up | Add, change and delete them |

- Each value is **secret** or **plain**. A secret value is never shown in the web app after it was saved. It can only be
  replaced.
- All values, the plain ones too, are encrypted with the cipher of [ADR 0009](0009-github-integration.md), bound to their row.
- Only the VS Code extension can fetch a secret value, with an access token and never with the session of the web app.
- Each fetch, change and deletion is in the audit log, with the names and never a value.
- VS Code writes a value only into a file that git ignores, after a yes that names the variables and the file. It never
  replaces a value that is already there: it only adds lines at the end, and a value that is set is not missing. Only files
  called `.env` or `.env.*` are written, because ADLC takes the values of exactly these out of evidence and logs.
- A secret can become plain only together with a new value.
- Values never go to an AI provider, into evidence, recordings, memory or logs. The coding agent of ADLC cannot read the file
  ([ADR 0015](0015-coding-agent-in-vs-code.md)).

**What stays from ADR 0014:** the file `.adlc/environment.yaml` holds names only, and the check of a computer sends names
only.

## Consequences

- A developer who had a value still has it after they leave the project. The page names the person and the values
  that were not changed since, from the audit log. It cannot change them where they come from.
- `REPO_CREDENTIAL_KEY` now protects these values too. Someone with this key and the database can read them all.
- This is for development. Values of production belong into the secret store of the hosting platform.

## Alternatives considered

- **Names only, as before.** Safest for the platform, but the values then travel through chats.
- **A connection to a secret store.** Better for large teams. It needs an account there for each developer, and can be added
  later behind the same page.
- **Showing a secret value to leads.** Convenient, but whoever sees the screen has it, and the audit log cannot tell whether
  it was read.
