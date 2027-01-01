# 0015: A coding agent of ADLC's own, in VS Code

**Status:** accepted, 2026-12-31 ([#213](https://github.com/Rajnish-J/ADLC/issues/213), spec
[#212](https://github.com/Rajnish-J/ADLC/issues/212)). The repo owner decided where it works and answered the question about
consent on 2026-12-31. To be built by [#225](https://github.com/Rajnish-J/ADLC/issues/225) to
[#229](https://github.com/Rajnish-J/ADLC/issues/229).

## Context

ADLC hands the steps of a run to a coding agent that the developer already has, such as Claude Code. Without one, nobody
can work on a story. The old application Harness had an agent of its own, but it ran on the server, for one person
without sign-in, on copies of the code that the server kept.

ADLC has many people. Code is worked on in VS Code, with the tools, the credentials and the open files of the developer.

## Decision

**The agent runs inside the ADLC extension.** The platform keeps no checkout and starts no container for it.

| Topic            | Rule                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------ |
| **Models**       | Through a gateway of the API. The extension signs in as the person, and provider keys never leave the server       |
| **Which models** | Only those of the catalog ([ADR 0016](0016-several-ai-providers.md))                                               |
| **Who**          | People who may edit code in the project: developers and up                                                         |
| **Where**        | Only in a trusted folder                                                                                           |
| **Changes**      | Each tool that changes something waits for a yes. A person can allow one exact command for the rest of the session |
| **Files**        | One guard for every path: nothing outside the folder, no `.git`, no files that hold secrets                        |
| **Git**          | It can add, commit, branch and stash. It has no tool for push, reset, force or deleting a branch                   |

### Consent

- Code goes to an AI provider only when the owner of the project switched it on. It is **off** until then, and the audit
  log keeps each change.
- **It is a setting of its own, `codeToAi`.** `evidenceToAi` ([ADR 0011](0011-evidence-of-a-run.md)) covers the output of a
  run, and an owner who allowed that did not think of the whole source code. Neither setting switches on the other.
- The API checks the setting for each request to the gateway, not only when the agent starts.

### The gateway

- It takes a conversation and a list of tools, and streams the answer. It does not run tools and does not keep the
  conversation. It counts the tokens and the model of each request.
- It never returns the key or the address of a provider, also not in an error.
- It has a limit on how often a person can call it, apart from the limit for other requests.
- The request names the model by its id from the catalog. The gateway refuses every other one.
- The counts go back with each answer and into the log of the API, without any text. A provider that does not count gives
  no number, and not zero. The recording of a run keeps them ([#229](https://github.com/Rajnish-J/ADLC/issues/229)).

### The loop

- It ends in one of four ways: done, stopped, limit reached or failed. After each of them the conversation can go on.
- An answer of the model is only kept together with the results of all its calls. Providers refuse a call without a result.
- A conversation that gets too long loses old results first and old steps after that. What the person said stays.
- It uses at most 200,000 tokens of a model that takes more, because the whole conversation is paid for again at each step.
- The instructions go from what never changes to what changes most, so that a provider can reuse the start of a request.

### Files

- The guard has the same rules on every system. It refuses absolute paths, `..`, other drives, names of Windows devices,
  every link and junction, `.git`, `.adlc` for changes, and names of files that usually hold secrets. It uses the name that
  the disk has, so that a short name or other capitals lead to the same answer.
- A change is worked out first and shown. After the yes it goes through VS Code in one edit, so that one undo takes it
  back. When the file is not as it was shown any more, nothing happens. When a part fails, all files are put back.
- The bytes that an edit does not touch stay: the encoding, and the end of each line. A file with both kinds of line ends is
  written without the editor, which would make them the same. There is no undo for it.
- Searches run in a thread of their own with a time limit. A model can write a pattern that never ends.

### Code

- The parser of the code index moved from the API to the package `@adlc/code`, so that both read code in the same way. Its
  grammars are WebAssembly files. They come with the extension and add about half a megabyte to the packed file.
- The tools read the folder as it is now, with what is not saved or committed. The index knows the code as it was last
  pushed, and knows more about how files are related. The agent gets both and is told when to use which.
- What was read is kept until a file changes. In a repository of the size of ADLC (1,200 files with code), the first
  question takes about two seconds and later ones less than half a second.
- Languages without a grammar are searched as text, line by line. The answer says so. More grammars would be 1 to 5
  megabytes each.

### Commands and git

- The commands for tests, linter, build, types and format are in the description of the environment
  ([ADR 0014](0014-environments-of-a-project.md)), under `commands`. Without them, they are proposed from the scripts of
  `package.json` and the tools in `pyproject.toml`. The person sees where a command comes from.
- A command is one line without signs that nobody can see. It runs as it was shown. Allowing it for the session counts for
  the same text in the same folder.
- Git has tools of its own with fixed arguments. A name of a commit is turned into its hash first, so it can be no option.
  A diff leaves out files that the path guard keeps closed.
- A commit is refused when something else is staged than what was shown. It has the name that git knows for the person.
- `git stash pop` deletes an entry, so there is only `apply`.

### In a run

- The agent is one more entry in the list of coding agents. The list knew two ways to connect, `mcp` and `files`. This is
  a third, `builtin`.
- Rules of the project, evidence, checkpoints and gates treat it like the others. The facts for a rule still come from git.

## Consequences

- A developer needs nothing but the extension and a provider that an administrator has set up.
- The agent acts with the rights of the developer on their computer. The path guard, the yes to exact commands and the
  trusted folder limit what goes wrong. They are not a sandbox: a program that was allowed to run can do anything the
  person can.
- Looking for dangerous words in a command helps against accidents only. The yes of the person is the control.
- It costs money for each request. There is no budget in ADLC: set one at the provider.

## Alternatives considered

- **On the server, with a container for each project,** as Harness did. It needs checkouts, containers and credentials for
  every person's code on the platform, and people would have to leave their editor.
- **The key of the provider in the extension.** No gateway is needed, but each developer would hold the key.
- **One consent for evidence and code.** Fewer settings, but projects that allowed the first would silently allow the
  second.
- **The language models of VS Code.** They need a subscription to another product, which this agent is meant to replace.
