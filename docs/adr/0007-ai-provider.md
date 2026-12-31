# 0007: One OpenAI-compatible AI provider

**Status:** accepted, 2026-12-24 ([#52](https://github.com/Rajnish-J/ADLC/issues/52)), proposed in
[#47](https://github.com/Rajnish-J/ADLC/issues/47) and checked against the provider findings of
[#50](https://github.com/Rajnish-J/ADLC/issues/50). Spec [#67](https://github.com/Rajnish-J/ADLC/issues/67).
**Changed by [ADR 0016](0016-several-ai-providers.md):** there can be several providers, with keys in the app. The one
client and its wire format stay.

## Context

Chat, the specialist assistants, memory search and the workflow gate all call a language model. v1 called one vendor's
hosted models through that vendor's SDK and environment variables, so nobody could run it with a different provider
or a local model. v2 is cloud-agnostic ([map](../wayfinder/map.md)), and its users bring whatever model they already
pay for or host.

Almost every provider now offers the OpenAI Chat Completions wire format, either natively or through a
compatibility endpoint. The details differ, though: tool-call streaming, usage reporting, structured output, and
whether embeddings are offered at all.

## Decision

- **One client, one wire format.** The API (TypeScript) and the orchestrator (Python) each have one OpenAI-compatible
  client. They follow the same rules, checked by shared test cases, and speak **Chat Completions** (not the Responses
  API) for streaming and tool calls. The API's client also does embeddings. Chat and memory use the API's client and
  the gate uses the orchestrator's. No vendor SDK is imported.
- **Configured by five variables**, validated like every other setting ([ADR 0005](0005-environment-loading.md)):
  `AI_BASE_URL`, `AI_API_KEY` and `AI_CHAT_MODEL` together, plus the optional `AI_EMBEDDING_MODEL` and
  `AI_CONTEXT_WINDOW`. With none set, AI is off and every AI surface shows a clear "not configured" state.
- **Use only the common subset.** The client relies on `tools` with `tool_choice: "auto"`, streamed tool-call deltas
  joined by `index`, and usage read from whichever chunk carries it. It does not depend on a required or named
  `tool_choice`, `strict` tool schemas, `response_format`, `n > 1`, `logprobs`, `seed` or a default `temperature`. Tool
  arguments are validated with zod on our side.
- **An adapter layer** holds the few per-provider quirks, so callers never branch on the provider.
- **Embeddings are optional.** The client checks the length of every vector against the column size. When embeddings
  are not configured, or a vector has the wrong size, memory search falls back to keyword search.
- **A model-list endpoint** feeds the model picker.

## Consequences

- Any OpenAI-compatible endpoint works: hosted vendors, gateways and local servers. Adding a provider is
  configuration, not code, unless it needs an adapter quirk.
- Tests run against a fake provider that speaks the same wire format, so CI needs no API key.
- Features that need provider-specific APIs, such as fine-tuning or server-side conversation state, are out of scope.
- Changing the embedding model can change the vector size. That needs a documented migration and a re-embed, which
  [#18](https://github.com/Rajnish-J/ADLC/issues/18) owns.
- Some compatibility endpoints are described by their own vendors as not production-ready. #50 lists them, and the docs
  should say which providers were tested.

## Alternatives considered

- **A vendor SDK per provider.** Gives the richest features, but means a code path, a dependency and a test matrix per
  vendor, which is the lock-in v2 is moving away from.
- **The Responses API.** It is newer and stateful, but several providers do not offer it, or offer only a partial
  version.
- **A multi-provider abstraction library.** It would hide the differences, but adds a large dependency whose behaviour
  we would still have to test provider by provider. One thin client over one wire format is easier to reason about.
