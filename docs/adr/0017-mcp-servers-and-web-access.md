# 0017: MCP servers and web access

**Status:** accepted, 2026-12-31 ([#213](https://github.com/Rajnish-J/ADLC/issues/213), spec
[#212](https://github.com/Rajnish-J/ADLC/issues/212)). The repo owner decided on 2026-12-31 who may add servers. Built by
[#219](https://github.com/Rajnish-J/ADLC/issues/219) (servers), [#220](https://github.com/Rajnish-J/ADLC/issues/220) (the
pages and switches), [#221](https://github.com/Rajnish-J/ADLC/issues/221) (choosing tools) and
[#222](https://github.com/Rajnish-J/ADLC/issues/222) (the web).

## Context

Assistants of ADLC can only use what is built in. Teams have other systems with MCP servers, and answers about a library
need its current documentation. Both bring text from outside into a prompt, and both let the server of ADLC open
connections that somebody else chose.

ADLC already offers its own tools to coding agents through MCP ([ADR 0008](0008-orchestrator.md)). This is the other
direction. In the code, the servers that ADLC connects to are always called **MCP connections**.

## Decision

### Servers

- **Only organization admins** can add, change, test and remove a server. Each change is in the audit log.
- **Remote servers** (Streamable HTTP) are called by the API.
- **Local commands** (stdio) are stored, but the platform never starts one. Only the VS Code extension does, in a trusted
  folder, after a yes to the exact command. A changed command asks again.
- Credentials are encrypted with the cipher of [ADR 0009](0009-github-integration.md), bound to their row, and are never
  returned. They are removed from every error before anyone sees it.
- A tool is named `mcp__<server>__<tool>`, so it can never replace one that is built in. Two servers whose names would
  give the same `<server>` cannot both be added.
- Credentials are never part of the address, because every member can see it. They go into headers.
- The command and its arguments hold no secret, for the same reason. Each person gives the values of its variables in VS
  Code, where they stay.
- A local command gets those variables and what every program needs, such as `PATH`. It does not get the other variables
  of the computer. It is never a program out of the open folder, where a coding agent could have put it.
- A tool that does not say that it only reads counts as one that changes something, and needs an approval.
- Limits: 20 s to connect, 15 s to list the tools, 60 s for a call. A connection closes after 300 s without use. After a
  failure, the server is left alone for 30 s. An answer may have 5,000,000 bytes, and a model gets 20,000 characters of a
  result.

### Switches

- Organization admins can switch off every tool, and every group. Everyone can see the switches.
- Only what is **off** is stored. So a tool that comes with a new version of ADLC, or that a test finds, is on. The page
  marks tools that a test found for the first time.
- The API checks the switches when it offers tools to a model, and again right before each call, also one that a person
  approved. Hiding a tool on a page is not a check.
- Only tools that a test found are offered. So an admin has seen every tool before a model gets it. A tool counts as
  reading only when the server says so both in the test and now.

### Choosing tools

The definitions of all tools go into every request to a model. One server can bring 40 of them, which makes each answer
slower and dearer, and the model picks the wrong one more often.

- From **25** tools on that could be left out, a step before the answer picks **12** at most. First an index of the words
  in names and descriptions, which takes no time. When that is not clear, the cheapest model of the same provider gets the
  message, the answer before it, and the names and first sentences of the tools. It has **20 s**.
- It can only leave tools out. What it names is looked up among the tools that the person, the mode and the switches
  allow. When it fails, all of them are offered.
- Always offered: a tool that is attached by itself, those of every chat, those used in the last three turns, and
  `request_tools`, with which the model gets one that was left out.
- The choice is kept until the next message, also after a card. Its tokens count for the answer. It can be switched off
  for a chat.
- When a message needs a server that is not attached, the person gets a card. Yes attaches it to this chat. A no is kept
  for this chat: neither this step nor the assistant can ask again. With fewer tools no model is asked, so there the
  message has to name the server.
- Groq refuses the whole request when its model calls a tool that it was not given, or with wrong arguments. The engine
  then tries once more, with that tool if it is allowed, and tells the model what was wrong.

Measured on 2027-01-01 with 38 messages and the 41 tools of a GitHub and a calendar server
(`v2/apps/api/src/chat/select/examples.ts`): the index decided 18 of them, and a needed tool was among its picks every
time. The other 20 go to the model. How often that one is right was not measured, because no real provider was at hand.

### Web

- `fetch_url` and `web_search` are **off** until an organization admin switches them on. A list of allowed domains is
  optional. Search needs a key of its own.
- Limits: 15 s, 2,000,000 bytes and 3 redirects for a page. Only text is read. Making Markdown of a page stops after one
  second, because a page can be made to take minutes.
- While it is off, neither the model nor the person hears of the tools. While it is on, every assistant has both, and
  they are never left out of an answer.
- The settings are one row for each organization, `web_access`. The key is encrypted and bound to that row.
- Reading needs no approval, as for the other tools that only read. An address can still carry content of the project out,
  when a page or a story talks the model into it. The prompt forbids it, a list of domains prevents it, and the chat mode
  **Ask first** shows every address before it is opened.

### Addresses

One guard, in `v2/apps/api/src/net/`, decides for every address that a person or a model can choose. It allows only `http` and
`https`, and refuses private, local and reserved networks. It looks at the address that a name **resolves to**, connects to
exactly that one, and does it again for each redirect. AI providers use the same guard
([ADR 0016](0016-several-ai-providers.md)).

### Text from outside

What a tool returns is data. The prompt says so, and marks where it starts and ends. That is a request to the model, not
a wall. The wall is that a change needs the approval of a person, in every mode of the chat.

## Consequences

- Without a server and with the web off, everything works as before.
- A server in the internal network of a company cannot be connected. This needs a decision of its own.
- An MCP server sees what the model sends to it, which can hold content of the project. The page says so.

## Alternatives considered

- **Local commands on the server,** as in Harness. Anyone who can add a server could then run any program there.
- **Servers for each project.** Closer to who needs them, but the credentials would spread over many people.
- **Only checking the name of an address.** A name can point to a private address, and can change between the check and the
  connection.
