# Threat model

What v2 protects, who might attack it, and what stops them. It covers the web app, the API, the orchestrator and the VS
Code extension. The [security review](SECURITY_REVIEW.md) has the evidence for each control and the open findings.

Update this page in the pull request that changes a trust boundary: sign-in, permissions, stored credentials, the
orchestrator, or what the extension listens on.

**Scope.** One organization, one API instance, no production deployment yet. The hosting platform, the database server,
GitHub, Google and the AI provider are trusted to do their part. Someone with full control of a developer's computer or
of the server is out of scope.

## What is worth protecting

| Asset | Where it is | If it leaks or changes |
| --- | --- | --- |
| GitHub tokens (fine-grained, refresh) | Database, encrypted | Read or write access to customers' code |
| GitHub App private key, `REPO_CREDENTIAL_KEY` | Environment of the API | Access to every connected repository |
| `AUTH_SIGNING_KEY`, `AUTH_SESSION_SECRET` | Environment of the web app | The signing key can speak for the web app, and so for any user |
| `ORCHESTRATOR_TOKEN` | Environment of the API and the orchestrator | Full control of runs |
| Keys of AI providers, credentials of MCP servers and of web search ([ADR 0016](adr/0016-several-ai-providers.md), [ADR 0017](adr/0017-mcp-servers-and-web-access.md)) | Database, encrypted | Cost at the provider, and access to the systems behind the servers |
| Stored values of environment variables ([ADR 0018](adr/0018-stored-values-of-variables.md)) | Database, encrypted; `.env` files of developers | Access to whatever the values open |
| Sessions and personal access tokens | Browser cookie, VS Code secret storage; hashes in the database | Acting as that person |
| Source code, stories, memory, chat | Database | Loss of confidential work |
| Evidence of runs: commands, test output, logs ([ADR 0011](adr/0011-evidence-of-a-run.md)) | Database, after redaction | Confidential work, and secrets that redaction missed |
| Audit log | Database, append-only | Nobody can tell what happened |

## Who might attack

- **Someone on the internet** without an account.
- **Another website** open in the browser of a signed-in person.
- **A member** who wants more than their role allows, or something of a project they are not in.
- **Text an AI model reads**: a story, a file, a memory entry, a web page or the answer of an MCP server that holds
  instructions (prompt injection).
- **Another program or web page** on a developer's computer, while a run is open.
- **A package or a CI action** that turns malicious or has a known hole.

## Trust boundaries

```mermaid
flowchart LR
  subgraph dev[Developer's computer]
    B[Browser]
    X[VS Code extension]
    H[Coding agent]
  end
  subgraph server[Server]
    W[Web app]
    A[API]
    O[Orchestrator]
    D[(Postgres)]
  end
  G[GitHub, Google]
  M[AI providers]
  T[MCP servers, web pages]

  B -- "1 session cookie" --> W
  W -- "2 signed token, 5 minutes" --> A
  X -- "3 personal access token" --> A
  A -- "4 shared token" --> O
  O -- "4 shared token" --> A
  H -- "5 loopback, secret per agent" --> X
  A --> D
  O --> D
  G -- "6 signed webhook" --> A
  A -- "7 GitHub tokens" --> G
  A -- "8 prompts" --> M
  O -- "8 prompts" --> M
  A -- "9 calls, guarded addresses" --> T
  X -- "9 local commands" --> T
```

## Web app

| Threat | What stops it | What is left |
| --- | --- | --- |
| Someone injects their own sign-in into another browser | `state` and PKCE in a `__Host-` cookie that lasts 10 minutes and works once; the provider is checked too | None known |
| "Connect GitHub" is finished by another person in the same browser | The flow is tied to the session that started it | None known |
| Another site sends a request as the signed-in person | `SameSite=Lax`, and one same-origin check for every request that is not GET, HEAD or OPTIONS | A GET route must never change anything; reviewers have to watch this |
| A stolen or forged cookie | `HttpOnly`, `Secure`, encrypted; the API checks the session on every request, so sign-out works at once | A cookie stolen from the computer works until sign-out or expiry (7 days idle, 30 at most) |
| Script injection | React escapes text, and what agents and models write is shown as plain text. A Content-Security-Policy runs only scripts with the nonce of the request ([#133](https://github.com/Rajnish-J/ADLC/issues/133)) | Inline styles are allowed, which Monaco needs |
| Our pages inside another site | `frame-ancestors 'none'` | None known |
| A return address that leads to another site | Only a path of this app is accepted | None known |

## API

| Threat | What stops it | What is left |
| --- | --- | --- |
| Forged tokens | Ed25519 signatures. The API holds only public keys, and checks algorithm, type, issuer, audience and lifetime | A leaked signing key needs the emergency steps in [ADR 0006](adr/0006-identity-linking-and-session-model.md) |
| A database leak gives access | Sessions and access tokens are stored as SHA-256 of 32 random bytes; GitHub tokens with AES-256-GCM | Code, stories and chat are readable in the database |
| Taking over an account with a matching email | Only verified emails; automatic linking only when Google runs the mailbox | A stale GitHub address on an allowed domain can still sign up as a new user |
| Doing more than the role allows | Services check permissions themselves, whoever calls them; a project one may not see is "not found" | None known |
| A leaked access token is used to get more | It cannot create or list tokens, or change roles and organization settings; it expires. The owner is notified in the web app when a token is created ([#135](https://github.com/Rajnish-J/ADLC/issues/135)) | The notification is only in the web app; there is no email |
| An encrypted token is moved to another row | Needs write access to the database; the table and row id are authenticated with the value, so it does not decrypt there ([#136](https://github.com/Rajnish-J/ADLC/issues/136)) | None known |
| A repository address or its content attacks the server | Only `https://github.com`; git runs without a shell, over https only, without the platform's secrets | git itself must be kept up to date |
| Credentials in logs | GitHub tokens are passed to git in its environment, never as an argument, and are redacted from messages and logs | Matching is by shape |
| A secret in the output of a command is stored | Redacted on the computer and again by the API, with the same rules; content of files that usually hold secrets is dropped; output is recorded only after an owner switched it on, and deleted after 30 days or what the project chose ([ADR 0011](adr/0011-evidence-of-a-run.md)) | A secret without a known shape that is in no `.env` file. An owner can delete the evidence of a run |
| The content of a file with secrets is stored as part of what a run changed | The patch is sent only after an owner switched it on; files that usually hold secrets are left out on the computer and again by the API; the rest is redacted twice; viewers do not get it; it is deleted at the same end date as output ([#172](https://github.com/Rajnish-J/ADLC/issues/172)) | A secret in a file with an ordinary name, without a known shape and in no `.env` file |
| Made-up evidence for the run of someone else | Only the person who started the run, from the window that claimed it, while they may still run workflows, and up to an hour after its end | The person can make up evidence for their own run: it comes from their computer |
| Text in a log or a page gives the model orders while it looks for the cause of a failure | Nothing goes to the model before an owner switched it on; the evidence is sent as numbered data; the answer can only be causes that cite existing evidence; causes that fixed rules are sure of stay in the list; the model has no tools here | The words of a cause can still be wrong or misleading. The page shows the evidence next to it |
| Code goes to the AI provider without the project wanting it | The search by meaning is off until an owner switches it on, which the audit log keeps; the page shows first how much code it is; secrets are taken out by their shape; files that usually hold secrets are never copied to the platform ([#162](https://github.com/Rajnish-J/ADLC/issues/162)) | A secret without a known shape in a file with an ordinary name. Switching it off does not take back what the provider already has |
| Someone reads code of a project they are not in, through the search or a package | Every search, package and map checks the project first, and reads only the index of its repository | None known |
| Somebody loosens a rule, or lets a secret through, without anyone noticing | Only owners, leads and organization admins can. A personal rule can only add. An exception is for one place, has a reason, a person and an end of at most a year, and nobody can switch off the rule about secrets. The activity of the project and the audit log keep each change ([#186](https://github.com/Rajnish-J/ADLC/issues/186)) | A lead can make an exception for a real secret. Its reason and its person stay on the page |
| The rules that a person set for themselves are shown to others | The page **Governance** shows a person's rules, and what those found, only to that person | The page of a run shows each rule that found something in it, also a personal one, to everyone who may see the run. A lead may have to decide about it |
| Numbers about coding agents are used to judge people | No answer of the scorecards names a person or can be grouped by one. Only owners, leads and organization admins see them ([#181](https://github.com/Rajnish-J/ADLC/issues/181)) | Each number leads to its runs, and a run says who started it |
| The key of an AI provider leaks through the app ([#214](https://github.com/Rajnish-J/ADLC/issues/214)) | Only organization admins can store one. It is encrypted and bound to its row, never part of an answer, an error, a log or the audit log, and can only be replaced | `REPO_CREDENTIAL_KEY` together with the database opens all of them |
| The credentials of an MCP server leak, or an error of the server repeats them ([#219](https://github.com/Rajnish-J/ADLC/issues/219)) | Encrypted, bound to their row and never returned; errors are cleaned of them before anyone sees them | The server itself sees them, and everything that is sent to it |
| An address that a person or a model chose leads into the network of the server ([#219](https://github.com/Rajnish-J/ADLC/issues/219), [#222](https://github.com/Rajnish-J/ADLC/issues/222)) | One guard for AI providers, MCP servers and web pages: only http and https, no private, local or reserved address. It checks what a name resolves to, connects to exactly that, and checks each redirect again | An operator can allow private addresses for AI providers |
| An answer in a chat runs code in the browser, or sends data out through an address in it ([#216](https://github.com/Rajnish-J/ADLC/issues/216)) | HTML in an answer is shown as text. Images are never loaded, only linked. A link leads only to a web page, a mail address or a page of the app, and shows its address. The Content-Security-Policy stays as strict as before | A person can still click a link that carries data in its address |
| A chat that was deleted is still somewhere ([#217](https://github.com/Rajnish-J/ADLC/issues/217)) | Only the person whose chat it is can delete it. Messages, drafts, ratings and notes go with it, and an answer under way is stopped first. The audit log says who deleted which chat, not what was in it | Backups of the database keep it until they are replaced, and the AI provider got what was sent to it |
| What is remembered about a person is read by someone else ([#223](https://github.com/Rajnish-J/ADLC/issues/223)) | It is in a table of its own, which no list, search or agent of a project reads. Every query is limited to the signed-in person, and no role has a way around that | Whoever can read the database, and the AI provider, can read it |
| Text from a tool makes an assistant remember something that changes all later chats ([#223](https://github.com/Rajnish-J/ADLC/issues/223)) | The assistant is told to remember only what the person said. The chat shows each item at once, with Undo, and the memory page lists them all. Nothing remembered can skip an approval, and text that looks like a secret is refused | A person who does not look can miss an item. It can change how answers sound, not what an assistant may do |
| A web page or the answer of an MCP server gives the assistant orders ([#218](https://github.com/Rajnish-J/ADLC/issues/218), [#222](https://github.com/Rajnish-J/ADLC/issues/222)) | Both are off until an organization admin adds them. Their text is marked as data. A tool that changes something waits for the yes of the person, and one that does not say what it does counts as one that changes something | The answer can still be wrong or misleading. What the model sends to a server or an address can hold content of the project |
| A stored value of a variable is read by someone who should not ([#234](https://github.com/Rajnish-J/ADLC/issues/234)) | Encrypted and bound to its row. The web app never gets a secret value; VS Code gets it for developers and up. Each fetch is in the audit log | A person who leaves the project still has what they fetched. The page says that such values should be changed |
| Forged webhooks | HMAC signature over the exact body, compared in constant time | A replayed webhook only syncs again, or marks an uninstalled connection as revoked again |
| Flooding, and cost through the AI provider | Size limits on requests, time limits on calls, and [limits on how often](DEPLOYMENT.md#request-limits) per person and, for bad tokens and webhooks, per address | Sign-in is limited only by the [reverse proxy](DEPLOYMENT.md#reverse-proxy), which each deployment has to set up. There is no budget for the AI provider: set one there |
| Covering one's tracks | A database trigger refuses to change or delete audit entries | The owner of the database can remove the trigger |

## Orchestrator

| Threat | What stops it | What is left |
| --- | --- | --- |
| Someone calls it directly | It listens on `127.0.0.1` by default; every route but `/health` needs the shared token; production refuses a short one | In a container it listens on every address, so the network has to keep others out |
| A confused API asks for something the person may not do | Catalog changes made for a person check the permission again | For runs, the check of the API is the only one |
| A person who lost access goes on with a run | The API checks access again for every step and result, and their open runs are cancelled when they lose access ([#134](https://github.com/Rajnish-J/ADLC/issues/134)) | When the orchestrator cannot be reached at that moment, the run stays open, but still cannot go on |
| Bad work passes a gate because the judge was not there | Gates fail closed by default | `"failClosed": false` in the gate policy switches this off |
| An agent says that the tests pass, but they did not | A gate can check the results that the extension reports for exactly the code that was handed in | An agent can weaken or delete a test, and the person's own computer runs them. A person still reviews the change |
| A run goes around a rule | The orchestrator checks after each step and again before the end, on every branch of a workflow. A check that cannot run, or facts that are missing, stop the run ([#183](https://github.com/Rajnish-J/ADLC/issues/183)) | The facts come from the person's own computer, see [below](#vs-code-extension) |
| Text in the work talks the judge into a high score | A person approves the steps that the workflow marks for approval | A judge that is a model can be misled. Do not use a gate as the only control for risky work |

## VS Code extension

| Threat | What stops it | What is left |
| --- | --- | --- |
| A web page or another computer reaches the MCP server | It listens on `127.0.0.1` only, on a random port, only during a run. It refuses any request with an `Origin`, or with another `Host` | None known |
| Another program on the computer uses it | A random secret for each agent, which ends with the run | A program of the same user can read the secret in the agent's settings file during a run |
| The access token goes to another server | Kept in VS Code's secret storage together with the address, never in a setting; https only, except on this computer | None known |
| Opening a hostile repository | Runs need a trusted folder; settings files that git tracks are never touched, and links out of the folder are not followed | The coding agent has the rights that the person gave it |
| Text in a log or test output that gives a coding agent orders | The tools for tests quote it in a fence and call it no instruction, and a cause must cite evidence that exists ([#158](https://github.com/Rajnish-J/ADLC/issues/158)) | The agent can still believe it. It has the rights that the person gave it |
| Code or a decision that a step gets as its context holds orders | `context.md` and the tools mark the content as data, and name the file of each piece. A person can see each package on the page **Context** and leave a piece out ([#167](https://github.com/Rajnish-J/ADLC/issues/167)) | The agent can still follow it, as with any file it opens itself |
| A test command of the project's settings does harm | Only owners and leads can set it. VS Code shows the exact command, with signs that hide something made visible, and runs it only after a yes, and again when it changed; only in a trusted folder | It runs with the developer's rights. What a script behind it does, such as `npm test`, can change without a new question |
| The trace of a browser holds cookies and bodies | Only console errors and the method, address and status of failed requests are read, without the values of the query; the trace is deleted after the tests | A secret in the path of an address, when it has no known shape |
| A link makes VS Code restore files or start a run | The link only names a run and a step. The platform checks that the person may see the run, and nothing happens before a yes in a dialog that shows the new folder ([ADR 0012](adr/0012-replay-of-a-run.md)) | None known |
| The files that are saved for each step leave the computer | They are git objects under `refs/adlc` in the local repository, which `git push` does not send, and are deleted after 30 days | `git push --mirror` sends them |
| What an earlier run wrote gives the next agent orders | The history of a story is marked as data and cut to 6,000 characters | The agent can still follow it, as with any text it reads |
| An agent changes what it should not, runs a command that is not allowed, or writes a secret into a file | [Rules](adr/0013-quality-measures-and-policies.md) that the platform checks when a step is handed in, with facts from git and not from the agent. A rule that cannot be checked counts as broken. Claude Code is refused before it does it ([#183](https://github.com/Rajnish-J/ADLC/issues/183)) | What is only found later has already happened on the computer. Commands of other agents cannot be seen. A secret without a known shape is not found |
| A person gets around the rules of the project | The result of each check is kept with its rule, and every exception and change of a rule is in the audit log | The facts come from the person's own computer, so one who changes the extension can send others. Reviews and the checks of the repository stay necessary |
| An agent adds a package that nobody wanted, or one with a known hole | New packages are found in the lock files, and known holes with the audit of npm or pnpm ([#184](https://github.com/Rajnish-J/ADLC/issues/184)). A project can make that a rule that blocks | For other package managers, holes are "not checked". The audit sends the names of all packages to the registry. Code of a package can run as soon as the agent installs it |
| The secret that a check found leaks through the platform | Only the file, the line, the kind and a slow keyed hash are sent, never the value | Someone who may read the results of the project could guess a very weak password from the hash |
| A benchmark runs commands that somebody else set | Only owners and leads can make its tasks. VS Code shows every command before the first try and asks again when one changed. Links only name a benchmark ([#182](https://github.com/Rajnish-J/ADLC/issues/182)) | They run with the person's rights, once for each try and without another question. The folder of a try is no sandbox: the agent can reach the rest of the computer as in any run |
| The coding agent of ADLC runs a harmful command ([#228](https://github.com/Rajnish-J/ADLC/issues/228)) | Only in a trusted folder, and only after a yes to exactly that command. It has no tool for push, reset or force, and `run_command` refuses these words too | **Refusing words in a command is not a wall:** a script or another spelling gets past it. The yes of the person is the control. An allowed command has the rights of the person |
| The coding agent of ADLC reads or changes what it should not ([#226](https://github.com/Rajnish-J/ADLC/issues/226)) | Every path goes through one guard: nothing outside the folder, also through links; no `.git`, no files that usually hold secrets. Changes are shown before the yes | A command that was allowed is not bound by the guard. A secret in a file with an ordinary name can be read |
| Code goes to an AI provider through the coding agent without the project wanting it ([#225](https://github.com/Rajnish-J/ADLC/issues/225)) | Off until the owner switches on `codeToAi`, a setting apart from the one for evidence. The API checks it for each request | Switching it off does not take back what the provider already has |
| An MCP server that is a local command does harm ([#219](https://github.com/Rajnish-J/ADLC/issues/219)) | The platform never starts one. VS Code asks for the exact command, only in a trusted folder, and again when it changed | It runs with the rights of the person |
| The secret of a run is committed | git ignores the settings files during a run, and they are cleaned up after it | None known |
| Text in a story or a file tells the agent what to do | Plans can need approval, and each step and changed file is on the run page | The agent acts on the developer's computer with their rights. **This is the largest risk that is left** |

## Supply chain

| Threat | What stops it | What is left |
| --- | --- | --- |
| A package with a known hole | Lockfiles, an audit on every pull request and every week, and Dependabot security updates | A new malicious version is not a known hole yet |
| A secret in a commit | gitleaks over the whole history in CI, and GitHub's push protection | Secrets without a known shape |
| A CI action is replaced | Workflows have read-only access and no secrets; every workflow pins its actions to a commit, and a test checks it ([#137](https://github.com/Rajnish-J/ADLC/issues/137)) | A pinned commit is trusted as it was reviewed; Dependabot proposes the updates |
| A change is merged without checks | A [ruleset](DEPLOYMENT.md#branch-protection) for `develop` and `main` requires a pull request and the checks, with no bypass | No second person has to approve, and an administrator can switch the ruleset off |
