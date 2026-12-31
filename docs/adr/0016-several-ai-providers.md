# 0016: Several AI providers, with keys in the app

**Status:** accepted, 2026-12-31 ([#213](https://github.com/Rajnish-J/ADLC/issues/213), spec
[#212](https://github.com/Rajnish-J/ADLC/issues/212)). Changes [ADR 0007](0007-ai-provider.md). The repo owner decided on
2026-12-31 who may add keys. Built by [#214](https://github.com/Rajnish-J/ADLC/issues/214). The pages follow in
[#215](https://github.com/Rajnish-J/ADLC/issues/215).

## Context

[ADR 0007](0007-ai-provider.md) has one provider for the whole installation, set in the environment of the server. To try
another model, somebody has to change the environment and restart. People want to choose between providers for each chat.

## Decision

**What stays from ADR 0007:** one client, one wire format, only the common subset, and no vendor SDK. A provider is a base
address that speaks the OpenAI Chat Completions format.

**What changes:**

- Providers are rows in the database: a name, a kind (Anthropic, OpenAI, Groq or any compatible address), the address, the
  key, and whether it is on.
- **Only organization admins** can see, add, change, test and remove them. Each change is in the audit log, without the key.
- Keys are encrypted with the cipher of [ADR 0009](0009-github-integration.md), bound to their row. After it was saved, a key
  is never shown again. It can only be replaced.
- The model that a person picks decides the provider. A model of a stored provider is named `<id of the provider>/<model>`.
  A name without a provider belongs to the `AI_*` settings, so existing chats keep their model.
- The `AI_*` settings stay, as the fallback. An installation without stored providers works as before.
- **Embeddings** always use the `AI_*` settings. Vectors of two models cannot be compared, so no person can pick this.
- A **catalog** in the code says what a model is good at, how much text it takes and what it costs, with the date when the
  prices were checked. A model that is not in it can be used, and is shown with its id only.
- An address on a private network is refused, for each request and for the address that a name resolves to. The operator can
  allow it with `AI_ALLOW_PRIVATE_ADDRESSES`, for a model server of their own. The `AI_*` settings come from the
  operator and are not checked.

## Consequences

- An administrator adds a provider without a restart.
- `REPO_CREDENTIAL_KEY` now protects more than GitHub tokens. Without it, no provider can be stored.
- Prices in the catalog get old. The page shows the date.
- The orchestrator uses the fallback provider until steps of a workflow can name a model
  ([#230](https://github.com/Rajnish-J/ADLC/issues/230)).

## What the providers say

Read in their documentation on 2026-12-31. Nobody has tried it with a real key yet.

| Provider | Tools and streaming | What does not work, or differs |
| --- | --- | --- |
| Anthropic, `https://api.anthropic.com/v1` | Both, and usage at the end of a stream | Anthropic calls this layer a way to test and compare models, and not the best choice for production. `strict` is ignored, so arguments of a tool can break its schema. There is no prompt caching, so long chats cost more than with their own API. Newer models refuse `temperature` and a forced `tool_choice`. Their list of models is not part of the layer: it needs the header `anthropic-version` |
| OpenAI, `https://api.openai.com/v1` | Both | The page of the GPT-6 models does not say whether every one takes tools in this format |
| Groq, `https://api.groq.com/openai/v1` | Both | Refuses `logprobs`, `logit_bias`, `top_logprobs`, `messages[].name`, and `n` other than 1 |
| Compatible | Depends on the server | Test it, then try a chat that uses a tool |

ADLC sends none of the fields that are refused here, and checks the arguments of every tool call itself
([ADR 0007](0007-ai-provider.md)).

## Alternatives considered

- **Keys for each project or person.** More control over cost, but nobody asked for it, and each key is one more secret to
  lose. A row could get an owner later.
- **More settings in the environment.** No secrets in the database, but each change needs the operator and a restart.
- **The SDK of each vendor.** Rejected in ADR 0007 for reasons that still hold.
