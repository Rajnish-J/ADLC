# Release notes

## v0.1.0: v2 replaces v1

The first release of the rebuilt ADLC. v2 is now the only code in the repository, and it needs no particular cloud
vendor. It is ready to run on your own computer. It is not ready for production yet: see
[what is still open](#open-before-production).

### What you can do

- **Plan:** projects, members and roles, stories, tasks and boards, with live updates and an audit log.
- **Run governed workflows** of agent steps, approvals and quality gates. A run survives a restart while it waits.
- **Manage agents, skills and memory** for each project, written on the platform or read from a repository.
- **Work with code:** browse, edit and commit to a linked GitHub repository.
- **Chat** with assistants that look things up and prepare changes, with any OpenAI-compatible model.
- **Use VS Code:** the extension hands the steps of a run to your coding agent, and shows your stories.
- **Sign in** with Google or GitHub, and connect the extension with a personal access token.

To set it up, follow [INSTALL](https://github.com/Rajnish-J/ADLC/blob/v0.1.0/docs/INSTALL.md), then
[USAGE](https://github.com/Rajnish-J/ADLC/blob/v0.1.0/docs/USAGE.md).

### Coming from v1

- **Nothing is carried over.** v2 has a new database, new settings and new sign-in. There is no migration of v1 data.
  Do not reuse keys from v1.
- **v1 is retired, not lost.** All of it is at the tag
  [`legacy-v1`](https://github.com/Rajnish-J/ADLC/tree/legacy-v1). Read a file with `git show legacy-v1:<path>`.
- **Support for v1's cloud vendor is gone.** The
  [removal note](https://github.com/Rajnish-J/ADLC/blob/v0.1.0/docs/removed-in-v2.md) lists each part and what replaces it.
- **The v1 helper scripts and agents for boards and pull requests are gone** from `.claude/`. Work is planned in GitHub
  Issues.

### Open before production

- **Requests are not limited:** the API, sign-in and chat can be called without a limit
  ([#132](https://github.com/Rajnish-J/ADLC/issues/132)).
- **Branches are not protected:** nothing enforces the checks on `develop` and `main`
  ([#138](https://github.com/Rajnish-J/ADLC/issues/138)).
- **The first organization** has to be created by hand, because only the demo data creates one.
- **Hosting is not decided,** and the API and the web app have no container image yet.

The full lists are in
[DEPLOYMENT](https://github.com/Rajnish-J/ADLC/blob/v0.1.0/docs/DEPLOYMENT.md#open-before-production) and the
[security review](https://github.com/Rajnish-J/ADLC/blob/v0.1.0/docs/SECURITY_REVIEW.md#open-findings).
