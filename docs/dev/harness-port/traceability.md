# Traceability of the Harness port

Every criterion of [#212](https://github.com/Rajnish-J/ADLC/issues/212) and its sub-issues, with the code and the proof.
The overview is in the [README](README.md).

Names in quotes are names of tests, `%s` and `%j` in them stand for the cases. Paths are short: most are in
`v2/apps/api/src/`, `v2/apps/web/src/` or `v2/apps/extension/src/`. AI providers, MCP servers, GitHub and VS Code were
stand-ins in all tests.

## #212 Move the features of Harness into ADLC

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | Every feature under "In scope" works in ADLC, and the parity check in #236 has no open row. | All sub-issues | `docs/HARNESS_PARITY.md` has no open row, but real services were never tried. See #236 | **Open** |
| 2 | A person without the right role cannot use any of the new features through the API. | `packages/contracts/src/rbac.ts`, checks in each service | permissionChecks.test.ts; rbac.test.ts; providers.db.test.ts "is for organization admins only", and a test like it for each new feature | Done |
| 3 | No secret stored by the new features can be read back by a client. | `cipher.ts`, answers without the field | providers.db.test.ts "stores the key encrypted and bound to its row, and never gives it back"; servers.db.test.ts "stores the credentials encrypted and bound to their row, and never gives them back"; variables.db.test.ts "is in no answer to the web app, and the audit log has only names"; web.db.test.ts "keep the key encrypted, and never give it back" | Done |
| 4 | Workflows, chats and runs from before this spec still work. | Migrations 0030 to 0040 only add | The older tests all still run and pass; attached.db.test.ts "does not change a chat that has nothing attached"; migrate.db.test.ts | Done |
| 5 | ADLC works without any of the new settings: no provider keys, no MCP servers, no web access. | Every new part is off or empty at first | providers.db.test.ts "uses the AI_* settings for their models and without a pick"; web.db.test.ts "are off at first, and belong to organization admins who are signed in to the web app"; status.db.test.ts "names everything as missing when nothing is set up" | Done |
| 6 | A person signs in to VS Code once, and a link from the web app opens the right folder there. | #237, #238 | Only tested with a stand-in for VS Code. Needs one try in the real one | **Open** |
| 7 | The Harness code can be read in this repository after the Harness repository is gone. | Tag `legacy-harness` | `git show legacy-harness:README.md` in a fresh clone | Done |

## #213 Record the decisions, and keep the Harness code for reference

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | The owner has answered the three questions, and the ADRs hold the answers. | ADRs 0015 to 0018 | The ADRs hold the answers of the owner | Done |
| 2 | ADR 0007 and ADR 0014 point to the ADRs that change them. | ADR 0007 and ADR 0014 | Both point to the new ADRs. CI job Docs checks the links | Done |
| 3 | The full Harness history was scanned for secrets before the push. A finding is shown to the owner first. | Tag `legacy-harness` | gitleaks over the whole history. It found made-up keys in three test files, which the owner saw and which `.gitleaks.toml` lists by value | Done |
| 4 | `git show legacy-harness:README.md` works in a fresh clone of ADLC after `git fetch --tags`. | Tag `legacy-harness` at GitHub | Done in a fresh clone after `git fetch --tags` | Done |
| 5 | CI does not run for the old code, and nothing of it is in the working tree. | `.github/workflows/ci.yml` runs for pull requests and `main`, not for tags | No file of Harness in `git ls-tree HEAD`. The list of CI runs has none for the tag | Done |
| 6 | `node docs/wayfinder/sync.mjs` was run, and its result is committed. | `docs/wayfinder/` | CI job Docs | Done |

## #214 Provider keys and model catalog

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | Keys are encrypted with the existing cipher and bound to their row. No response contains a key. | `apps/api/src/ai/providers.ts`, migration 0030 | providers.db.test.ts "stores the key encrypted and bound to its row, and never gives it back" | Done |
| 2 | A chat with a model of a second provider uses that provider's address and key, with a test against the fake provider. | `ai/models.ts`, `ai/client.ts` | providers.db.test.ts "uses the address and the key of the provider that its model belongs to" | Done |
| 3 | Without any stored provider, everything works as today with the `AI_*` settings. | `ai/models.ts` | providers.db.test.ts "uses the AI_* settings for their models and without a pick" | Done |
| 4 | An address on a private network is refused, unless the operator allows it for a local model server. | `net/addresses.ts`, `net/guardedFetch.ts` | providers.db.test.ts "works with stored providers alone, and refuses private addresses"; env.test.ts "allows AI providers on a private network only when it is asked to" | Done |
| 5 | Removing or switching off a provider gives chats that use it a clear message, not a crash. | `ai/models.ts` | providers.db.test.ts "says it clearly when the provider is off or gone, keeps the chat, and works with another model" | Done |
| 6 | Embeddings still use the configured embedding model, so stored vectors stay comparable. | `ai/client.ts` takes embeddings from the settings only | client.test.ts, part "embeddings"; search.db.test.ts | Done |
| 7 | Only an organization admin can list, change or test providers. | `ai/providers.ts` | providers.db.test.ts "is for organization admins only" | Done |

## #215 Providers page and a better model picker

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | An admin adds a provider, tests it and picks one of its models in a chat, without a restart. | `settings/providers/Providers.tsx` | providers.spec.ts "an admin adds a provider, and a chat uses its model" | Done |
| 2 | A person who is not an admin does not see the tab, and the API refuses them. | `settings/providers/page.tsx` | providers.spec.ts "people who are not admins do not see the providers" | Done |
| 3 | The picker works by keyboard and with a screen reader, and on a phone. | `chat/[id]/ModelPicker.tsx` | providers.spec.ts "the model picker fits on a phone", with keys, roles and names | Done |
| 4 | A chat whose model no longer exists says so and offers the default model. | `chat/models.ts` | models.test.ts "says when the model of a chat is gone or does not work" | Done |
| 5 | With only the `AI_*` settings, the picker looks right with one provider. | `chat/models.ts` | models.test.ts "groups the models by provider, after the default one" | Done |
| 6 | The demo data has providers and models too. | `apps/api/src/db/seed.ts` | seed.db.test.ts "adds AI providers that nobody can use, once, and only when their made-up keys can be encrypted" | Done |

## #216 Readable answers: Markdown, tool details, usage, export

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | HTML in an answer is shown as text. Links with `javascript:` or `data:` do nothing. The content security policy is not loosened. | `chat/[id]/Markdown.tsx` | answers.test.ts "shows HTML as text"; answers.spec.ts; csp.spec.ts | Done |
| 2 | Images from other servers are not loaded, so an answer cannot send data out through an address. | `chat/[id]/Markdown.tsx` | answers.test.ts "loads no image, and links only to safe addresses" | Done |
| 3 | A half-finished code block or table does not break the page while the answer arrives. | `chat/[id]/Markdown.tsx` | answers.test.ts "can show an answer at any point while it is written" | Done |
| 4 | Long tool results are cut on the page, with a way to see the rest that the server kept. | `chat/answers.ts` | answers.test.ts "cuts a long result on the page, and offers the rest" | Done |
| 5 | A provider that reports no token usage leaves the numbers out instead of showing zero. | `chat/answers.ts` | answers.test.ts "leaves out tokens that the provider did not count" | Done |
| 6 | Usage is stored with the message, so it is still there after a reload. Older messages show without it. | `apps/api/src/chat/` | chat.db.test.ts "keeps what it took and how long its tools ran, and no tokens when the provider does not count them" | Done |
| 7 | The export has the text, the tool calls and the dates, and no hidden instructions. | `chat/[id]/ExportMenu.tsx` | answers.test.ts "exports the text, the tool calls and the dates"; answers.spec.ts | Done |

## #217 Pin, delete and rate chats

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | Only the person who owns a chat can pin, delete or rate in it. | `apps/api/src/chat/store.ts` | chat.db.test.ts "are deleted for good by their owner, with everything in them" and "can be given, changed and taken back, and its note reaches the following answers only while it is there" | Done |
| 2 | Deleting removes the messages, ratings and memory of the chat. An answer that is being written is stopped first. | `chat/store.ts`, migration 0031 | chat.db.test.ts "are deleted for good by their owner, with everything in them" and "stop an answer that is being written before they are deleted"; personal.db.test.ts "goes with its chat, or with its person" | Done |
| 3 | A deleted chat cannot be opened by its address, and an open tab says that it is gone. | `chat/[id]/ChatView.tsx` | chat-upkeep.spec.ts "a chat is pinned, its answer rated, and it is deleted for good" | Done |
| 4 | A deletion is in the audit log without the content. | `chat/store.ts` | chat.db.test.ts "are deleted for good by their owner, with everything in them" | Done |
| 5 | After a note such as "answer shorter", the next request to the model contains the note, with a test. | `chat/store.ts` | chat.db.test.ts "can be given, changed and taken back, and its note reaches the following answers only while it is there" | Done |
| 6 | Taking a rating back also removes the memory it made. | `chat/store.ts` | The same test | Done |

## #218 Attach agents, skills and tools to a chat

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | What is attached and the mode are stored with the chat and survive a reload. | `chat/attached.ts`, migration 0035 | attached.db.test.ts "is stored with the mode, and gives the instructions, model and skills to the chat"; chat-setup.spec.ts | Done |
| 2 | Changes need an approval in every mode, as today. No mode switches approvals off. | `chat/toolset.ts` | attached.db.test.ts "%s asks before a change" | Done |
| 3 | In *chat only*, the request to the model has no tools, with a test on the request. | `chat/toolset.ts` | attached.db.test.ts "chat only sends no tools, and runs none that the model makes up" | Done |
| 4 | A person can attach only what they may see in the project of the chat. The API checks this for every message, not only when attaching. | `chat/attached.ts` | attached.db.test.ts "can only be what the person may see and use in the project of the chat" and "is checked against the role the person has by then" | Done |
| 5 | An agent, skill or server that was deleted or switched off is left out with a note, and the chat goes on. | `chat/attached.ts` | attached.db.test.ts "is left out with a note when it is gone by the next message, and can still be removed" | Done |
| 6 | Tools of an MCP server that change something need an approval. A tool that does not say what it does counts as one that changes something. | `packages/code/src/mcpTools.ts` | attached.db.test.ts "gives its tools, and only those that say that they read run without a yes"; mcpTools.test.ts "count as a change unless the server says that they only read" | Done |
| 7 | The menu works by keyboard and with a screen reader. | `chat/slash.ts`, `MessageBox.tsx` | chat-setup.spec.ts uses the menu by keyboard, role and name; slash.test.ts | Done |

## #219 MCP servers: registry and connections

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | Credentials are encrypted and never returned. Errors of a server are cleaned of them before anyone sees them. | `mcp/servers.ts`, `mcp/connections.ts` | servers.db.test.ts "stores the credentials encrypted and bound to their row, and never gives them back"; connections.test.ts "are taken out of results, errors and descriptions, however they are written" | Done |
| 2 | The platform refuses addresses on private networks, also after a redirect and when a name resolves to one, with tests. | `net/guardedFetch.ts` | connections.test.ts "is refused, also when a name resolves to one" and "is not reached through a redirect, which takes no credentials along either" | Done |
| 3 | A server that hangs or fails does not stop the answer. The model and the person get a short reason. | `mcp/connections.ts` | connections.test.ts "by a tool that hangs costs only the time for a call, and the others go on"; attached.db.test.ts "that does not answer, or whose tool fails, does not stop the chat" | Done |
| 4 | After a failure the server is not tried again at once on every message. | `mcp/connections.ts` | connections.test.ts "is left alone for a while, and a test does not wait for that" | Done |
| 5 | A changed or removed server closes its connection, and its tools are gone from the next message on. | `mcp/connections.ts` | connections.test.ts "is closed when the server was changed or removed, also in the middle of a call" | Done |
| 6 | A changed command in VS Code asks again. In a folder that is not trusted, nothing starts. | `apps/extension/src/mcp/localServers.ts` | localServers.test.ts "asks once for the same command, and again when it changed" and "does not happen in a folder that is not trusted, and nobody is asked" | Done |
| 7 | Tests use an MCP server made for the test, not one on the internet. | `mcp/fakeMcpServer.ts` | connections.test.ts and servers.db.test.ts use it | Done |

## #220 MCP page and Tools page

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | An admin connects the GitHub server through the guided setup and sees its tools. | `settings/mcp/GuidedSetup.tsx` | mcp-tools.spec.ts "the guided setup tests the token before it saves anything". The server of GitHub itself was never reached | **Open** |
| 2 | A tool that is switched off is not offered to a model, and a call to it is refused, with tests for both. | `tools/switches.ts` | tools.db.test.ts "takes a tool away from the model and refuses a call to it, in a chat that is open" and "refuses a call that the model made before the switch, and a card from before it" | Done |
| 3 | Members can look at the Tools page. Only an organization admin can change it. | `tools/routes.ts` | mcp-tools.spec.ts "members can look at both pages, also on a phone, and change nothing"; tools.db.test.ts "belongs to organization admins who are signed in to the web app, and is in the audit log" | Done |
| 4 | Each change is in the audit log with who, what and when. | `tools/switches.ts`, `mcp/servers.ts` | tools.db.test.ts "belongs to organization admins who are signed in to the web app, and is in the audit log"; servers.db.test.ts "writes every change to the audit log" | Done |
| 5 | New tools of a known server are marked as new after a test. | `tools/service.ts` | tools.db.test.ts "marks a tool as new when a later test finds it" | Done |
| 6 | The pages have an empty state, an error state and demo data. | `settings/mcp/Servers.tsx`, `settings/tools/Tools.tsx`, `db/seed.ts` | servers.test.ts "says how each server is"; seed.db.test.ts "adds an MCP server that is switched off, once" | Done |

## #221 Automatic tool selection

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | The selection only ever leaves tools out. It never adds one that the person, the mode or the Tools page does not allow, with tests. | `chat/select/select.ts` | select.test.ts "never adds a tool that is not among those it got"; selection.db.test.ts "never offers a tool that the mode, the switches or the person do not allow" | Done |
| 2 | If the selection fails or takes too long, all allowed tools are offered and the answer goes on. | `chat/select/select.ts` | select.test.ts "leaves nothing out when the model fails, writes something else or takes too long"; selection.db.test.ts "offers everything when the picking fails, and the answer goes on" | Done |
| 3 | With few tools, nothing is selected and no extra model call is made. | `chat/select/select.ts`, from 25 tools on | selection.db.test.ts "is used only after a yes, which counts for this chat", which sees no extra request | Done |
| 4 | Attached tools are always offered. | `chat/select/select.ts` | selection.db.test.ts "always offers a tool that is attached by itself" | Done |
| 5 | Yes on the card counts for this chat only. No is remembered for this chat. | `chat/tools/request.ts` | selection.db.test.ts "is used only after a yes, which counts for this chat" and "is not asked about again after a no" | Done |
| 6 | The tokens of the selection are counted in the usage of the answer. | `chat/select/select.ts` | selection.db.test.ts "offers what the message needs, and counts what the picking took" | Done |
| 7 | A set of example messages measures how often the needed tool is picked. The result is written in the pull request. | `chat/select/examples.ts` | words.test.ts "has a needed tool among its picks whenever it is sure, and is sure about many messages". The result is in the pull request | Done |

## #222 Read web pages and search the web

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | While web access is off, no model is offered the tools, and a call to them is refused. | `web/access.ts` | web.db.test.ts "has no tools for the web and hears nothing of them while it is off, and a call is refused" | Done |
| 2 | Addresses on private networks, local names and other protocols than http and https are refused. This is checked for every redirect and for the address a name resolves to, with tests. | `net/guardedFetch.ts`, `web/page.ts` | web.test.ts "refuses private and local addresses and other protocols"; net.test.ts "refuses a name that resolves to a private address, before it connects" and "checks the address of every redirect" | Done |
| 3 | Time, size and number of redirects are limited. Only text is read. | `web/page.ts` | web.test.ts "reads only text, and only so much of it", "checks every redirect, and follows three" and "does not wait forever, and stops when the person leaves" | Done |
| 4 | Text from a page is marked as data in the prompt. A page with instructions in it does not lead to a change without an approval, with a test. | `chat/tools/web.ts` | web.db.test.ts "makes no change for a page that asks for one, without the yes of the person" | Done |
| 5 | With a list of allowed domains, everything else is refused, also after a redirect. | `web/page.ts` | web.test.ts "stays on the allowed domains, also after a redirect" | Done |
| 6 | Tests do not need the internet. | Servers made by the tests | web.test.ts and net.test.ts use local servers and names of their own | Done |

## #223 Personal and conversation memory

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | Personal and conversation memory is seen by its owner only. Leads, admins and other members cannot read it, with tests for every endpoint and for search. | `memory/personal.ts`, `memory/search.ts` | personal.db.test.ts "is its owner only, whatever the role of someone else"; personal-memory.spec.ts | Done |
| 2 | An assistant never writes to project memory without the proposal and the acceptance that exist today. | `chat/tools/own.ts` only writes to `personal_memories` | personal.db.test.ts "comes with what the team pinned, and only with what was accepted"; chat.db.test.ts "holds a change back until it is approved, and records it as made in a chat" | Done |
| 3 | The chat shows when something was remembered, with a way to undo it. | `chat/[id]/RememberedLine.tsx` | personal-memory.spec.ts "something is remembered, undone, changed and forgotten, and nobody else sees it" | Done |
| 4 | When there is more than fits, newer and pinned items win, and the limit is tested. | `memory/given.ts` | given.test.ts "prefers pinned and then newer items, and gives each level its own room" | Done |
| 5 | Reading other chats never crosses to another person or another project. | `chat/tools/own.ts` | personal.db.test.ts "are those of the same person in the same project" | Done |
| 6 | Memory and search from before this change give the same results as before. | `memory/search.ts` | search.db.test.ts, from before this change and not changed | Done |
| 7 | Deleting a person removes their personal memory. | Migration 0032 | personal.db.test.ts "goes with its chat, or with its person" | Done |

## #224 Memory insights page

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | The preview uses the same code as the chat, so it cannot differ, with a test. | `memory/given.ts` | insights.db.test.ts "is exactly what the chat sends, for every assistant" | Done |
| 2 | A person sees only their own personal and conversation items in the numbers and in the preview. | `memory/insights.ts` | insights.db.test.ts "counts the items of the project and only the own ones of the person" | Done |
| 3 | A source that was deleted or that the person may not see is named without a link. | `memory/insights.ts` | insights.db.test.ts "says where each item came from, without a link to what is gone"; insights.test.ts "links a source, and only names one that is gone" | Done |
| 4 | The view has an empty state, demo data, and works on a phone. | `memory/InsightsView.tsx` | insights.test.ts "has something to say when nothing is remembered"; memory-insights.spec.ts "the preview follows what a person remembers, also on a phone" | Done |

## #225 Coding agent: agent loop and access to models

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | The endpoint refuses people without the permission, and projects whose owner did not allow it. It has a rate limit. | `ai/codingAgentRoutes.ts` | codingAgent.db.test.ts "needs a role that may edit code" and "needs the yes of the project, for each request"; rateLimit.test.ts | Done |
| 2 | The endpoint accepts only models of the catalog, and never returns the key or the address of a provider. | `ai/codingAgent.ts` | codingAgent.db.test.ts "are only those of the catalog" and "never give away the key or the address of their provider" | Done |
| 3 | The agent does not start in a folder that is not trusted. | `agent/session.ts` | session.test.ts "does not start in a folder that is not trusted, and asks nobody" | Done |
| 4 | Cancelling stops the model request and the running tool. | `agent/loop.ts` | loop.test.ts "ends the request to the model, and the work can go on" and "stops the running tool, and does not start the next one" | Done |
| 5 | A lost connection or a refused request ends in a state from which the person can go on. | `agent/session.ts` | session.test.ts "can go on after the platform was away, and after the sign-in ended"; codingAgent.db.test.ts "can go on after the provider broke off" | Done |
| 6 | A tool that fails gives the error to the model. It does not end the loop. | `agent/loop.ts` | loop.test.ts, part "a call that does not work" | Done |
| 7 | A conversation that gets too long for the model is shortened without breaking pairs of tool calls and results. | `agent/conversation.ts` | conversation.test.ts "first loses old results, and keeps the latest ones" and "then loses old steps, and says so once" | Done |
| 8 | Tokens and the model are counted for each request. | `agent/loop.ts` | loop.test.ts "counts the tokens and the model of each request, and says when nobody counted" | Done |
| 9 | The loop is tested with the fake provider, without VS Code. | `agent/loop.ts` does not know VS Code | loop.test.ts; codingAgent.db.test.ts "works until it is done, and knows the tokens and the model of each request" | Done |

## #226 Coding agent: file, patch and search tools

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | The guard refuses paths outside the folder: `..`, absolute paths, symbolic links and junctions, other drives and Windows device names. It is tested on Windows and Linux. | `agent/paths.ts` | paths.test.ts, on Windows and, in CI, on Linux | Waits for CI |
| 2 | `.git` and files that hold secrets, such as `.env`, cannot be read or changed by the agent. | `agent/paths.ts` | files.test.ts "lets no tool near %s"; git.test.ts "keeps files with secrets closed" | Done |
| 3 | When one part of a patch does not fit, no file is changed, and the model learns which part and why. | `agent/patch.ts` | files.test.ts "changes nothing when one part does not fit, and says which and why" | Done |
| 4 | An edit whose text is found more than once is refused, with the number of places. | `agent/text.ts` | text.test.ts "is refused when its text is in several places, with their number" | Done |
| 5 | A file with unsaved changes in the editor is not overwritten without a word. | `agent/editor.ts` | editor.test.ts "works on what the person typed and did not save"; files.test.ts "says so when it also saves what the person typed" | Done |
| 6 | Line endings and the encoding of a file stay as they were. | `agent/text.ts` | files.test.ts "keeps the line ends and the encoding of the file that it replaces"; editor.test.ts "keeps the encoding" | Done |
| 7 | Search leaves out what `.gitignore` leaves out, and results and large files are cut at a limit that is named. | `agent/search.ts` | search.test.ts "is what .gitignore says, and files with secrets" and "names its limits" | Done |

## #227 Coding agent: code reading and project overview tools

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | TypeScript, JavaScript, Python and SQL are read with the parser that ADLC already has. | `packages/code/` | code.test.ts "lists what TypeScript and SQL declare" and "lists what Python declares, with lines and classes"; reader.test.ts "reads JavaScript with require" | Done |
| 2 | For other languages, the tools say that the answer comes from a text search. | `agent/codeText.ts` | code.test.ts "says for other languages that it comes from a text search" | Done |
| 3 | A file with a syntax error still gives what can be read. | `agent/code.ts` | code.test.ts "still gives what can be read of a file with a syntax error" | Done |
| 4 | The tools only read, need no approval, and use the path guard of #226. | `agent/tools/code.ts`, `agent/tools/project.ts` | code.test.ts "goes through the guard"; project.test.ts "looks at one folder, and not outside" | Done |
| 5 | Results name the file and the line. | `agent/tools/code.ts` | code.test.ts "says what each line does, and where it is" | Done |
| 6 | They answer within a few seconds in a repository of the size of ADLC. The measured time is in the pull request. | `agent/code.ts` | Measured on this repository. The times are in the pull request | Done |

## #228 Coding agent: command and git tools

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | No command runs without a yes to exactly that command. A changed command asks again. | `agent/ask.ts` | commands.test.ts "asks for exactly the command, and where it runs"; session.test.ts "asks once for a command that was allowed for the session, and again for another one" | Done |
| 2 | The agent has no tool for push, reset, force, deleting a branch or dropping a stash. `run_command` refuses these as well, also with git options in front or as a second command. | `agent/commandRules.ts` | commandRules.test.ts; git.test.ts "has no way to delete an entry" | Done |
| 3 | A command has a time limit. Stopping it also stops what it started, on Windows and Linux. | `agent/shell.ts` | commands.test.ts "stops it with everything it started, when the %s says so", on Windows and, in CI, on Linux | Waits for CI |
| 4 | Output is cut at a limit, and the end is kept, because that is where errors are. | `agent/shell.ts` | commands.test.ts "keeps the end of a long output" | Done |
| 5 | Secrets in the output are removed before the model gets it. | `agent/tools/commands.ts` | commands.test.ts "takes secrets out of what the model gets" | Done |
| 6 | Git arguments that start with `-` or point outside the folder are refused. | `agent/git.ts` | git.test.ts "takes a path with the sign of an option for a path" and "takes no name that is an option" | Done |
| 7 | A commit has the person's name, and shows its message and files before the yes. | `agent/tools/git.ts` | git.test.ts "stages the named files, and commits after showing who, what and which" | Done |

## #229 Coding agent: use it in runs and in the VS Code chat

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | A story goes through a whole workflow with this agent, without another coding agent installed. | `runs/ownAgent.ts` | ownAgent.test.ts "does a whole run, and records each call, the model and the tokens"; journey.test.ts | Done |
| 2 | A tool that the catalog agent does not list is not offered, and a call to it is refused. | `agent/chosen.ts` | ownAgent.test.ts "offers only the tools that the agent lists, and refuses the others" | Done |
| 3 | The recording has every tool call, the model and the tokens. The scorecards can use them. | `runs/ownAgent.ts` | ownAgent.test.ts "does a whole run, and records each call, the model and the tokens"; evidence.test.ts | Done |
| 4 | Policies of the project stop this agent as they stop the others. | `runs/ownAgent.ts` | ownAgent.test.ts "is stopped by the rules of the project before it does something" | Done |
| 5 | Closing VS Code in the middle of a step loses no reported work, and the step can be taken up again. | `runs/ownAgent.ts` | ownAgent.test.ts "takes up a step after VS Code was closed in the middle of it, and keeps what it counted" | Done |
| 6 | In the VS Code chat outside a run, nothing is reported to a story. | `apps/extension/src/chat/coding.ts` | coding.test.ts "changes the code after a yes, goes on with the conversation, and reports nothing" | Done |
| 7 | Runs with the other coding agents work as before. | `apps/extension/src/runs/` | ownAgent.test.ts "works beside other coding agents, and passes the run on"; requests.test.ts, whose older tests still pass | Done |

## #230 More settings for a workflow step

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | Existing workflows open, run and are saved unchanged. No version of the format is needed for them. | `packages/contracts/src/workflowSpec.ts` | workflowSpec.test.ts "fill in the settings an agent step leaves out"; its older examples still pass | Done |
| 2 | A step can only leave out tools of its catalog agent. It cannot add any. | `app/workflows/validate.py` | test_workflow_validate.py "test_a_step_can_leave_out_tools_and_cannot_add_any" | Done |
| 3 | A prompt can only insert values. It cannot run code or read anything else, with tests. | `app/workflows/prompts.py` | test_workflow_prompts.py "test_nothing_but_the_known_values_is_inserted" | Done |
| 4 | Results put into a prompt are cut at a limit and marked as data. | `app/workflows/prompts.py` | test_workflow_prompts.py "test_long_values_are_cut" and "test_what_is_inserted_is_not_read_again_and_stays_in_its_fence" | Done |
| 5 | After an error in a step that goes on, later steps and conditions can see that it failed. | `app/workflows/compiler.py` | test_workflow_compiler.py "test_after_an_error_a_run_can_go_on_and_everybody_sees_it" | Done |
| 6 | A coding agent that cannot follow a setting, such as the model, says so before the run starts. | `apps/extension/src/runs/stepSettings.ts` | stepSettings.test.ts "names what a coding agent does not follow"; requests.test.ts "says so too when the run was started on the web" | Done |
| 7 | A condition made with the form and the same condition as text give the same result. A text the form cannot show stays text. | `components/workflow/conditionForm.ts` | test_workflow_conditions.py "test_what_the_form_of_the_editor_writes_gives_the_same_result"; conditionForm.test.ts "leaves %j as text" | Done |

## #231 Open, list and merge pull requests

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | Pull requests are opened and merged with the token of the person, so GitHub shows who did it. | `repos/pullRequests.ts` | pullRequests.db.test.ts "is done as the person, and written down" | Done |
| 2 | The API checks the role: developers and up can open, leads and up can merge. Both are in the audit log. | `packages/contracts/src/rbac.ts` | pullRequests.db.test.ts "needs a role and a connected account" and "needs a lead"; rbac.test.ts | Done |
| 3 | A merge names the commit the person saw. When the branch moved on, it is refused. | `repos/pullRequests.ts` | pullRequests.db.test.ts "names the commit that the person saw, and is written down" | Done |
| 4 | Conflicts, failed checks, protected branches, missing reviews and a missing permission each give a message that says what to do. | `repos/pullRequests.ts` | pullRequests.db.test.ts "explains a missing permission, and no rights of the person", and one case for each other reason in the part "merging one" | Done |
| 5 | A branch without changes, or with an open pull request, does not make a second one. | `repos/pullRequests.ts` | pullRequests.db.test.ts "does not make a second one" | Done |
| 6 | Without the new permission, everything else on the Code page works as before. | `repos/pullRequests.ts` | pullRequests.db.test.ts "say that the permission is missing, and the rest of the code goes on" | Done |
| 7 | One pull request was opened and merged in a real test repository. The pull request of this task links to it. | None | The GitHub App does not have the permission yet, and no test repository was used | **Open** |

## #232 Pick a repository from a list, download as ZIP

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | All repositories can be reached, also with more than 100, with paging or search on the server. | `repos/choices.ts` | choices.db.test.ts "are asked for as the person, all pages of them, the last change first" | Done |
| 2 | The list has only what both the person and the GitHub App or token can reach. When one is missing, the dialog says how to give access. | `repos/choices.ts` | choices.db.test.ts "say where to give access when the person, or the app, reaches none" and "of somebody else have no private ones that the person cannot see" | Done |
| 3 | A person without a GitHub connection gets the way to connect, and the field for the address. | `code/RepositoryPicker.tsx` | choices.db.test.ts "needs a GitHub account, and says so"; repositoryChoices.test.ts "points to the address when there is no connection" | Done |
| 4 | The ZIP has the files of the branch, without `.git` and without drafts that are not committed. | `repos/archive.ts`: GitHub makes the ZIP from the branch | choices.db.test.ts "is passed on to a viewer, without an address or a token of GitHub" | Done |
| 5 | Only members who may read the code can download it. No link with a token reaches the browser. | `repos/archive.ts` | choices.db.test.ts "is refused to people outside the project, and for a branch that is not there" and "is passed on to a viewer, without an address or a token of GitHub" | Done |
| 6 | A large repository does not fill the memory of the API. The file is passed on while it arrives. | `repos/archive.ts` | github.test.ts "takes no more from GitHub than is read, and stops when the reader leaves"; session.test.ts "passes on a large zip for as long as it takes, with its name" | Done |

## #233 Starter templates for new projects

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | For each template, a test makes a project and checks that its own test passes. | `apps/extension/templates/` | templates.install.test.ts, CI job Templates | Done |
| 2 | A folder that is not empty is refused. No file is ever overwritten. | `newProject/templates.ts` | newProject.test.ts "refuses a folder with something in it"; templates.test.ts "never overwrites a file" | Done |
| 3 | A push goes only to a repository without commits, after a yes that names it. | `newProject/git.ts` | newProject.test.ts "pushes to an empty repository after a yes that names it, and links it" and "never pushes to a repository with commits, on whatever branch" | Done |
| 4 | When the push fails, the local project stays, and the message says how to try again. | `newProject/index.ts` | newProject.test.ts "keeps the project when the push fails, and can try again" | Done |
| 5 | Names with spaces, accents or a leading number give valid package names. | `newProject/templates.ts` | templates.test.ts, part "the name of the package" | Done |
| 6 | No container is started, and Docker is not needed. | `apps/extension/templates/` | templates.test.ts "has a README, a .gitignore and an environment with one test, and starts no container" | Done |
| 7 | The versions in the templates are current, and one place lists them. | `templates/versions.json` | templates.test.ts "names no version itself"; `node scripts/template-versions.mjs` on 2027-01-01: all are the newest | Done |

## #234 Stored values of environment variables

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | No response to the web app contains a secret value. Only the extension can fetch it, for a person with the permission. | `environments/variables.ts` | variables.db.test.ts "is in no answer to the web app, and the audit log has only names" and "works only from VS Code, and only for developers and up" | Done |
| 2 | Each fetch, change and deletion is in the audit log, with the name and never the value. | `environments/variables.ts` | variables.db.test.ts "is in no answer to the web app, and the audit log has only names" | Done |
| 3 | Values never reach an AI provider, evidence, recordings, memory or logs, with tests. | `environments/variables.ts` | variables.db.test.ts "can be read by one file of the API only, so no prompt, evidence or memory can get it" and "is not written to the log of the API"; fill.test.ts "makes the file for this person only, and its values are known to the redaction" | Done |
| 4 | VS Code writes only to a file that git ignores, and never replaces a value that is already there without asking. | `environment/fill.ts` | fill.test.ts "refuses a file that could be committed" and "leaves a value alone that came while the question was open" | Done |
| 5 | The import handles quotes, comments, `export`, several lines and names that are there twice, and shows what it will do before it saves. | `environments/envText.ts` | envText.test.ts "reads the usual forms", "reads a value over several lines, and counts the lines after it" and "says which names are there twice, and takes the last one"; variables.test.ts "shows what an import would do, and no value of a secret" | Done |
| 6 | A person who leaves the project can no longer fetch values. The page says that values they already have should be changed. | `environments/variables.ts` | variables.db.test.ts "ends with the membership, and tells leads which values the person still has"; variables.test.ts "says whose values should be changed, and when nothing can be stored" | Done |
| 7 | A project that uses only names works as before. | `apps/extension/src/environment/` | window.test.ts "are not offered to those who may not use them, and the check works without the platform"; environments.spec.ts | Done |

## #235 Projects table, platform status page, pointer cursor

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | The table shows only projects the person may see, and works by keyboard and on a phone. | `projects/ProjectsTable.tsx` | overview.spec.ts "projects as a table, by keyboard and on a phone, remembered after a reload"; the list comes from the same route as before | Done |
| 2 | The status page shows no secret, no part of one, and no address with a password. A test checks the whole answer. | `platform/status.ts` | status.db.test.ts "says what is set up, and nothing of the settings" | Done |
| 3 | Other people do not see the status page, and the API refuses them. | `platform/status.ts` | status.db.test.ts "is for organization admins only"; overview.spec.ts "an admin sees the status of the platform, and others do not" | Done |
| 4 | A part that does not answer is shown as such within a few seconds. It does not block the page. | `platform/status.ts` | status.db.test.ts "does not wait for a part that never answers, and does not say why one fails" | Done |
| 5 | The cursor is set in one place, not on each button. | `apps/web/src/app/globals.css` | cursor.test.ts "globals.css alone decides about the hand cursor" | Done |

## #236 End-to-end test, parity check and retiring Harness

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | Both tests pass in CI, without a real AI provider. | `e2e/new-features.spec.ts`, `apps/extension/src/journey.test.ts` | CI jobs Browser and JavaScript | Waits for CI |
| 2 | One full story was done with a real AI provider, and what was found is written down. | None | No real AI provider was there | **Open** |
| 3 | Every row of the parity table is done, or the owner has agreed to leave it out. | `docs/HARNESS_PARITY.md` | Every row is done, different or left out with the yes of the owner | Done |
| 4 | The security review covers the new boundaries, with no open finding that is high. | `docs/SECURITY_REVIEW.md`, `docs/THREAT_MODEL.md` | Part "The features of Harness", no open finding that is high | Done |
| 5 | `git show legacy-harness:README.md` works in a fresh clone. | Tag `legacy-harness` | Done in a fresh clone | Done |
| 6 | No link in ADLC points to the Harness repository. | The whole repository | A search for the address of the Harness repository finds nothing | Done |
| 7 | The owner has the final list of what to do before the deletion: open branches, stashes and local `.env` files, and data to keep from its database. | `docs/HARNESS_PARITY.md` | Part "Before the Harness repository is deleted" | Done |

## #237 Sign in to VS Code once and stay signed in

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | A person signs in from VS Code without copying a token. | `platform/browserSignIn.ts`, `auth/computers.ts`, `connect/page.tsx` | extension.test.ts "asks in the web app and connects, without a token in any link"; computer-sign-in.spec.ts "a computer signs in with a yes in the browser, and is removed again" | Done |
| 2 | After a restart of VS Code and of the computer, the extension is connected without any question. | `platform/connection.ts` | extension.test.ts "is remembered by the next window". Never tried with a real restart | **Open** |
| 3 | With the clock moved forward by several years without any use, the sign-in still works, with a test. | `auth/computers.ts`, migration 0040 | computers.db.test.ts "still works after years without any use, unlike a token that was copied" | Done |
| 4 | No network, a sleeping computer or a restart of the API never signs a person out. The extension tries again by itself. | `platform/connection.ts` | connection.test.ts "keeps the sign-in while offline and tries again until it works" and "stays signed in through years offline" | Done |
| 5 | Several windows that are open at the same time do not sign each other out, with a test. | `platform/connection.ts` | connection.test.ts "does not sign out a window that hears late about a new sign-in" and "follows a sign-in and a sign-out in another window" | Done |
| 6 | No link ever contains the token. The code in a link works once, for a few minutes, and only for the window that asked, with tests for a stolen and a repeated code. | `auth/computers.ts` | computers.db.test.ts "takes a code once", "is no use to somebody who stole the code, and does not hurt the window that asked" and "refuses a code after a few minutes, and forgets it" | Done |
| 7 | The secret is kept only in the secret storage of VS Code, and hashed in the database. | `platform/connection.ts`, `auth/tokens.ts` | extension.test.ts "keeps the token in secret storage and nowhere else"; tokens.db.test.ts "creates a prefixed token that is shown once and stored only as a hash" | Done |
| 8 | After removing a computer in the web app, its next call is refused, and VS Code offers to sign in. | `auth/computers.ts` | computers.db.test.ts "ends when the person removes the computer"; extension.test.ts "offers to sign in when somebody removed the computer" | Done |
| 9 | A new sign-in is in the audit log, and the person is notified, as for a token today. | `auth/computers.ts` | computers.db.test.ts "is in the audit log and tells the person, without the token"; notifications.test.ts "says on which computer VS Code was signed in" | Done |
| 10 | A sign-in made before this change works until its end date. | `auth/tokens.ts` | computers.db.test.ts "needs an end date for every token that was copied"; connection.test.ts "leaves a pasted token alone when the computer gets its own sign-in" | Done |

## #238 Open VS Code from a link, ready to work

| # | Criterion | Code | Proof | State |
| --- | --- | --- | --- | --- |
| 1 | With VS Code closed, one click on a story leads to the open folder with that story shown. | `open/index.ts`, `open/OpenInVsCode.tsx` | open-in-vscode.spec.ts and open.test.ts, with a stand-in. Never tried with VS Code closed | **Open** |
| 2 | The link survives the sign-in and the change to another window or folder. It is done once, not twice. | `open/waiting.ts` | open.test.ts "opens the remembered folder, and the window there shows the story once" and "starts the sign-in, and goes on after it"; waiting.test.ts "gives a link once, to a window with its folder" | Done |
| 3 | A folder counts as the project only when its git remote matches the linked repository, or the person chose it. | `open/repository.ts` | open.test.ts "takes a folder that is no copy only after a yes, and asks again when the repository is another one"; repository.test.ts "looks at every remote of a folder" | Done |
| 4 | A link never starts a run, a command or an agent without a yes in VS Code, and never trusts a folder by itself. | `open/index.ts` | open.test.ts "shows a story as plain text, and starts nothing" and "asks before it starts a run that waits, and only the person who asked for it" | Done |
| 5 | A link cannot change the address of the platform or the person who is signed in. A link for another platform says so and stops. | `linkHandler.ts` | open.test.ts "stops at a link for another platform, and changes nothing" | Done |
| 6 | A link to something the person may not see gives the same message as one that does not exist. | `open/index.ts` | open.test.ts "does not know the project of others by another message" | Done |
| 7 | The links that exist today for runs, tests, benchmarks, restoring and environments work as before, and also start the sign-in when it is needed. | `linkHandler.ts` | open.test.ts "does the same for the links to runs"; the older tests of each link still pass | Done |
| 8 | It is tested on Windows and Linux. | CI jobs JavaScript (Linux) and Windows | open.test.ts on both | Waits for CI |
