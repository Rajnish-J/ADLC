# Research: LangGraph Postgres checkpointing and OpenAI-compatible providers

- **Issue:** [#50](https://github.com/Rajnish-J/ADLC/issues/50), part of spec [#74](https://github.com/Rajnish-J/ADLC/issues/74)
- **Unblocks:** [#29](https://github.com/Rajnish-J/ADLC/issues/29) (run lifecycle with durable checkpoints), [#52](https://github.com/Rajnish-J/ADLC/issues/52) (OpenAI-compatible model client), spec [#67](https://github.com/Rajnish-J/ADLC/issues/67)
- **Researched:** 2026-12-22. Library versions and provider behaviour change often. Check the versions and the matrix again when #29 and #52 are built.

## 1. Summary and recommendations

**Checkpoints (#29)**

- Use `langgraph` 1.3.x with `langgraph-checkpoint-postgres` 3.3.x. The saver is `AsyncPostgresSaver`, backed by its own psycopg 3 `AsyncConnectionPool`.
- The tables go in the existing `orchestrator` schema. The saver has no schema option, so its pool sets `search_path=orchestrator`.
- The orchestrator calls `await saver.setup()` once at startup. It holds a Postgres advisory lock during the call, because `setup()` takes no lock itself.
- LangGraph owns the tables in `orchestrator`. Drizzle owns everything else, including the empty schema (migration `0002`).
- **No Drizzle migration is needed for the checkpoint tables.** One migration may be needed for the sweeper: see §3.4.
- `thread_id` is `runs.id`. Run the graph with `durability="sync"`.
- On a terminal state, call `adelete_thread(run_id)`. The history stays in `runs`, `run_steps` and `run_events`.
- Set `LANGGRAPH_STRICT_MSGPACK=true`.

**Providers (#52)**

- Talk **Chat Completions**, not the Responses API. Anthropic does not offer Responses, and Ollama offers only a stateless version.
- Build on the subset every provider accepts:
  - `tools` with `tool_choice: "auto"`
  - streamed tool-call deltas, put back together by `index`
  - usage read from whichever chunk carries it
- Do not depend on any of these:
  - `tool_choice: "required"` or a named tool
  - `strict` tool schemas
  - `response_format`
  - `n > 1`, `logprobs`, `seed`, `logit_bias`, or `name` on messages
  - a default `temperature`

  Check tool arguments with Zod on our side instead.
- Embeddings are the weak point. `memory_items.embedding` is `vector(1536)` (added by #8; the size is `EMBEDDING_DIMENSIONS` in `packages/contracts/src/memory.ts`), and several providers have no embeddings endpoint or cannot return 1536 values.
  - The client checks the length of every vector it gets back.
  - When the length is wrong or embeddings are missing, memory falls back to keyword search. #67 already requires keyword search.
- Anthropic's compatibility endpoint is described by Anthropic as not production-ready. Treat it as "works for chat, for testing".

## 2. Checkpoint setup (exact config)

### 2.1 Packages

Add to `v2/services/orchestrator/pyproject.toml`:

```toml
dependencies = [
    # existing: fastapi, uvicorn
    "langgraph>=1.3.5,<2",
    "langgraph-checkpoint-postgres>=3.3.0,<4",
    "psycopg[binary,pool]>=3.2",
]
```

- `langgraph` 1.3.5 was released on 2026-12-18. `langgraph-checkpoint-postgres` 3.3.0 was released on 2026-12-10 and needs Python 3.11 or later. Our service already requires 3.12.
- The saver depends on `psycopg>=3.2.0`, `psycopg-pool>=3.2.0` and `langgraph-checkpoint>=4.3,<5`. It installs psycopg without extras, so we add the `binary` and `pool` extras ourselves. The LangGraph setup guide installs `psycopg[binary,pool]`.

### 2.2 Pool and saver

```python
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool
from langgraph.checkpoint.postgres.aio import AsyncPostgresSaver

pool = AsyncConnectionPool(
    conninfo=settings.database_url,          # same DATABASE_URL as the API
    max_size=10,
    open=False,
    kwargs={
        "autocommit": True,                  # setup() must commit; CREATE INDEX CONCURRENTLY can't run in a transaction
        "prepare_threshold": 0,              # what from_conn_string uses
        "row_factory": dict_row,             # the saver reads row["column"]; tuple rows raise TypeError
        "options": "-c search_path=orchestrator",
    },
)
await pool.open()
saver = AsyncPostgresSaver(pool)             # no pipeline: pipelines are refused with a pool
```

- `from_conn_string` opens one connection with `autocommit=True, prepare_threshold=0, row_factory=dict_row`. When the saver is given a pool, it does not configure it, so the pool must set the same options.
- The `search_path` applies **only to this pool**. The SQLAlchemy engine that reads and writes `runs` and the other mirrored tables keeps the default path. It must never share this pool.
- Pass the pool, not a single connection. With a single connection the saver puts every call behind one `asyncio.Lock`. With a pool, each call gets its own connection.
- The saver's synchronous methods raise `InvalidStateError` when called on the event-loop thread. Use only the `a*` methods.

### 2.3 Tables and `setup()`

`setup()` runs `CREATE TABLE IF NOT EXISTS checkpoint_migrations`. It then applies every migration newer than the highest `v` recorded there, recording each one as it goes. There are 10 migrations today (0–9), and they create:

| Table | Primary key |
|---|---|
| `checkpoint_migrations` | `v` |
| `checkpoints` | `(thread_id, checkpoint_ns, checkpoint_id)` |
| `checkpoint_blobs` | `(thread_id, checkpoint_ns, channel, version)` |
| `checkpoint_writes` | `(thread_id, checkpoint_ns, checkpoint_id, task_id, idx)` |

Migrations 6–8 add `thread_id` indexes with `CREATE INDEX CONCURRENTLY`. Table names are not schema-qualified, which is why `search_path` works.

The caveats, and what we do about each:

- **No lock.** Two replicas starting together can race. Hold an advisory lock on a separate connection while `setup()` runs:
  ```python
  async with await psycopg.AsyncConnection.connect(settings.database_url, autocommit=True) as lock_conn:
      await lock_conn.execute("SELECT pg_advisory_lock(hashtext('orchestrator.checkpoint_setup'))")
      try:
          await saver.setup()
      finally:
          await lock_conn.execute("SELECT pg_advisory_unlock(hashtext('orchestrator.checkpoint_setup'))")
  ```
- **No transaction around a migration.** A failure partway leaves the earlier migrations applied. The next `setup()` carries on from the last recorded `v`, so a failed start needs no manual repair.
- **Privileges.** The orchestrator's role needs `USAGE` and `CREATE` on schema `orchestrator`. In development and CI that role is the single `adlc` role, which created the schema, so no grant is needed. A production deployment with a separate orchestrator role runs `GRANT USAGE, CREATE ON SCHEMA orchestrator TO <orchestrator_role>;` as a deploy step.
  - This does **not** go in a Drizzle migration, because role names differ per environment.
- **Ownership.** Keep the rule in [SCHEMA.md](../../v2/services/orchestrator/SCHEMA.md): never declare these tables in `schema.ts`. If drizzle-kit ever reports them as drift, filter it to the `public` schema rather than adopting them.

### 2.4 Serialisation

The saver stores simple channel values inline in `checkpoints.checkpoint` (JSONB). Everything else goes through the serializer into `checkpoint_blobs`.

- Set `LANGGRAPH_STRICT_MSGPACK=true`, or pass an explicit `allowed_msgpack_modules` list. The saver's README recommends this so that a compromised database cannot cause code execution on load.
- The saver has no built-in encryption option. Keep secrets and tokens out of graph state, and pass ids instead.

### 2.5 Cleanup

| API | Effect |
|---|---|
| `await saver.adelete_thread(thread_id)` | Deletes the thread's rows from `checkpoints`, `checkpoint_blobs` and `checkpoint_writes` |
| `await saver.aprune(thread_ids, strategy="keep_latest" \| "delete")` | Keeps only the latest checkpoint per namespace, or deletes everything. `keep_latest` raises `NotImplementedError` for threads that use a `DeltaChannel` |

There is no TTL in the open-source saver. The LangGraph docs suggest a periodic job. For us, deleting on terminal state (#29) plus a sweeper pass for leftovers (§3.4) is enough.

## 3. Resume semantics and sweeper pattern (guidance for #29)

### 3.1 How LangGraph persists

- A checkpoint is written at each super-step boundary. Each node's writes are saved as that node finishes (`aput_writes`).
- If one branch of a super-step raises, the super-step is applied as a whole or not at all: none of its updates reach state. The successful siblings' writes are kept and do not run again.
- Resuming with `graph.ainvoke(None, config)` on the same `thread_id` loads the latest checkpoint and retries only the unfinished work. Without unfinished work it returns the saved result and runs nothing.
- Execution is **at least once**. A node that was running when the process died runs again from its first line.
- Durability modes (`durability=` on `invoke`/`stream`):
  - `"exit"`: persists only when execution exits, so a crash mid-run cannot be recovered. Unacceptable for us.
  - `"async"` (the default): persists while the next step runs. A crash can lose the latest checkpoint.
  - `"sync"`: persists before the next step starts.

  **Use `"sync"`.** Our graphs spend their time waiting on harnesses and people, so the extra write costs nothing that matters. `checkpoint_during` is deprecated in favour of `durability`.
- On a brand-new thread under `"sync"`, the input checkpoint is committed before step 0. If a crash comes before any checkpoint exists, `aget_tuple()` returns `None` and `ainvoke(None, config)` raises `EmptyInputError`. Treat that case as "never started".

### 3.2 Interrupts

- An external wait (harness plan, harness result, human approval) is an `interrupt(payload)`, as in ADR 0004. The run continues with `graph.ainvoke(Command(resume=value), config)`.
- **On resume, the node that called `interrupt()` runs again from its first line.** That is why ADR 0004's `_req` / `_wait` node pairs work:
  - the side effect (sending the step to the harness) is in `_req`, which has completed;
  - `_wait` does nothing except interrupt.

  Keep that split. Any side effect before an `interrupt()` must be idempotent.
- Rules from the docs:
  - Never wrap `interrupt()` in a bare `try/except`.
  - Never reorder interrupts within a node or call them conditionally on non-deterministic data, because they are matched by index.
  - Keep payloads JSON-serialisable.
- Parallel nodes interrupting together are resumed with `Command(resume={i.id: value for i in result.interrupts})`.
- Use a stable idempotency key that comes from durable state, such as `f"{run_id}:{step_id}:{attempt}"`. Never generate one inside the node.

### 3.3 Startup recovery

`thread_id = str(run.id)`. The PostgresSaver limit is 255 characters, and a UUID is 36. On start, for every run with `driver = 'orchestrator'` and `status IN ('running', 'awaiting_approval')`:

1. `state = await graph.aget_state({"configurable": {"thread_id": run_id}})`
2. **Paused:** some `state.tasks[*].interrupts` are non-empty. Leave the run where it is. ADR 0004 keeps nothing in memory between steps, so the run continues when the harness or the approver answers.
3. **Died mid-step:** `state.next` is non-empty and there are no interrupts. #29 says to mark these failed **once**. Do it with a conditional update, and emit the event and delete the checkpoints only if a row came back:
   ```sql
   UPDATE runs SET status = 'failed', error = 'orchestrator restarted mid-step', finished_at = now(), updated_at = now()
   WHERE id = $1 AND status = 'running'
   RETURNING id;
   ```
4. **Completed but not yet marked** (`state.next == ()`): finish the transition, then `adelete_thread`.
5. **No checkpoint** (`aget_tuple` is `None`): the run died before step 0. Mark it failed the same way.

Write the terminal status **before** deleting checkpoints. The two run on different pools, so they cannot share a transaction. A crash between them leaves orphaned checkpoint rows for the sweeper to delete, and never a live run with no checkpoint.

### 3.4 Sweeper

Run one pass every 30–60 s, guarded by `pg_try_advisory_lock` so that only one replica sweeps at a time:

- **Stale requests:** `status IN ('requested', 'queued')` and `created_at < now() - <request TTL>` move to `expired`, using the same conditional-update form.
- **Orphaned runs:** `status = 'running'` with no live owner move to `failed`, then their checkpoints are deleted.
  - With **one** orchestrator replica, the startup recovery in §3.3 already covers this.
  - With **several** replicas, "no live owner" needs a lease. `runs` has `claimed_at` but no owner or heartbeat column, so #29 would add `owner_id text` and `heartbeat_at timestamptz` with a Drizzle migration. **This is the only migration this research finds, and only if #29 targets more than one replica.**
  - With a lease, an owner refreshes `heartbeat_at` every ~15 s, and the sweeper fails runs whose `heartbeat_at < now() - interval '2 minutes'`.
- **Leftover checkpoints:** delete checkpoint threads whose run is terminal: `SELECT DISTINCT thread_id FROM orchestrator.checkpoints`, joined against `runs`.
- `awaiting_approval` runs are **not** orphans: they are interrupted and safe to leave. Expiry of approvals is a product rule for #29, not a checkpoint concern.

## 4. Provider matrix

Key: ✅ supported · ⚠️ partial or model-dependent · ❌ not supported · — not documented.

| Provider | Base URL | Tools (`auto`) | `required` / named `tool_choice` | Parallel tool calls | Streamed tool deltas | Usage when streaming | `response_format` | `GET /models` | Embeddings for `vector(1536)` |
|---|---|---|---|---|---|---|---|---|---|
| **OpenAI** (reference) | `https://api.openai.com/v1` | ✅ | ✅ | ✅ default on | ✅ | ✅ extra chunk, `choices: []` | ✅ text, json_object, json_schema | ✅ | ✅ `text-embedding-3-small` (1536 by default); `-large` with `dimensions: 1536` |
| **Anthropic** compatibility endpoint | `https://api.anthropic.com/v1/` | ✅ | ⚠️ 400 on some models | ✅ | — | ✅ `stream_options` accepted | ⚠️ json_schema + strict only; json_object / text → 400 | — | ❌ no embeddings endpoint |
| **Ollama** | `http://localhost:11434/v1/` (key ignored) | ✅ | ❌ `tool_choice` unsupported | ⚠️ model-dependent | ⚠️ | ✅ `include_usage` | ⚠️ JSON mode | ✅ | ⚠️ endpoint and `dimensions` exist; typical models give 384–1024 values, so not 1536 |
| **vLLM** | `http://<host>:8000/v1` (`--api-key`) | ⚠️ needs `--enable-auto-tool-choice --tool-call-parser` | ✅ (needs a parser; ≥0.8.3 for `required`) | ⚠️ model-dependent | — (parser-dependent) | — | ✅ json_schema | ✅ | ⚠️ `dimensions` only for Matryoshka models, at most the native size; otherwise 400 |
| **LM Studio** | `http://localhost:1234/v1` | ⚠️ native or prompt-injected; bad calls come back as plain text | — | ⚠️ | ✅ by `index` | — | ⚠️ json_schema; unreliable below 7B | ✅ (downloaded models) | ⚠️ endpoint exists; `dimensions` not documented |
| **OpenRouter** | `https://openrouter.ai/api/v1` | ✅ (model-dependent, filter `supported_parameters=tools`) | ✅ documented | ✅ default on | ✅ | ✅ always in final chunk | ⚠️ json_object, json_schema (model-dependent) | ✅ | ✅ `openai/text-embedding-3-small` → 1536 |
| **Groq** | `https://api.groq.com/openai/v1` | ✅ all models | — | ⚠️ per model (no for gpt-oss) | — | — | ⚠️ JSON mode | ✅ | ❌ none listed |
| **Together** | `https://api.together.ai/v1` | ✅ | — | — | — | — | ✅ | ✅ | ❌ dedicated endpoints only |
| **Mistral** | `https://api.mistral.ai/v1` | ✅ | ⚠️ uses `"any"` to force | ✅ default on | — | — | ✅ text, json_object, json_schema | ✅ | ❌ `mistral-embed` is 1024 |
| **DeepSeek** | `https://api.deepseek.com` | ✅ | ⚠️ 400 in thinking mode (the default) | ✅ (array) | ✅ id first, then arguments | ⚠️ on the last content chunk, no separate chunk | ⚠️ text, json_object only | ✅ | ❌ none |
| **Gemini** compatibility endpoint (beta) | `https://generativelanguage.googleapis.com/v1beta/openai/` | ✅ | — | — | — | — | ✅ | ✅ | ⚠️ `gemini-embedding-001`/`-2` default 3072, 1536 recommended natively; `dimensions` on the compatibility endpoint not documented |

### 4.1 Incompatibilities and workarounds

| Issue | Providers | Workaround in #52's client |
|---|---|---|
| Forced tool use (`required`, named) rejected or unsupported | Anthropic (some models), Ollama, DeepSeek thinking mode; Mistral spells it `"any"` | Send `tool_choice: "auto"` or nothing. Enforce "must call a tool" in our loop: re-prompt once, then fail. |
| `strict` ignored | Anthropic ("tool use JSON is not guaranteed to follow the supplied schema"), vLLM unless configured | Never send `strict`. Parse arguments with the tool's Zod schema and return a tool error to the model if they don't match. |
| `response_format` varies | Anthropic rejects json_object/text; DeepSeek has no json_schema; local servers depend on the model | Do not use `response_format`. For the gate, ask for JSON in the prompt, parse with Zod and retry once. |
| `temperature` | Anthropic Claude 4.7+ rejects values below 1, and setting both temperature and top_p → 400; DeepSeek ignores it in thinking mode; Groq maps 0 to 1e-8 | Leave temperature out unless it is configured. |
| `n > 1`, `logprobs`, `logit_bias`, `seed` | 400 on Groq and Anthropic; ignored or unsupported elsewhere | Never send them. |
| `name` on messages | Groq → 400; OpenRouter prepends it to the content; Anthropic ignores it | Never send `name`. |
| System messages | Anthropic joins every system message into one, placed first | Send exactly one system message, first. |
| Where usage arrives | OpenAI: separate final chunk with `choices: []`; DeepSeek: on the last content chunk; OpenRouter: always on the final chunk | Send `stream_options: {include_usage: true}` and take `usage` from any chunk that has it. A missing value counts as 0. |
| Tool-call deltas | OpenAI-style: `id` and `name` first, `arguments` in fragments | Put them back together by `tool_calls[].index`. Never assume one chunk holds a whole call. |
| `/models` | Not documented for Anthropic's compatibility endpoint; LM Studio lists every downloaded model; Ollama's `created` is the last-modified time | If `/models` fails or is empty, the picker shows `AI_CHAT_MODEL` only. |
| Context size | Ollama's OpenAI API cannot set `num_ctx`: it defaults to 4k, 32k or 256k depending on VRAM | `AI_CONTEXT_WINDOW` is only a client-side budget. The operator sets `OLLAMA_CONTEXT_LENGTH` (for example 64000). |
| Model ids | Together and OpenRouter namespace them (`org/model`); OpenAI names return 404 on Together | `AI_CHAT_MODEL` is passed through as given. Never map names. |
| Maturity | Anthropic: "not considered a long-term or production-ready solution"; Gemini compatibility endpoint is "still in beta" | Document both as supported for chat with these caveats. |

## 5. Config for #52

| Variable | OpenAI | Anthropic | Ollama | vLLM / LM Studio | OpenRouter | Gemini |
|---|---|---|---|---|---|---|
| `AI_BASE_URL` | `https://api.openai.com/v1` | `https://api.anthropic.com/v1/` | `http://localhost:11434/v1` | `http://<host>:8000/v1` / `http://localhost:1234/v1` | `https://openrouter.ai/api/v1` | `https://generativelanguage.googleapis.com/v1beta/openai/` |
| `AI_API_KEY` | required | required | any non-empty value | `--api-key` value / any | required | required |
| `AI_CHAT_MODEL` | e.g. a GPT model id | a Claude model id | a pulled model name | a served model id | `provider/model` | a Gemini model id |
| `AI_EMBEDDING_MODEL` | `text-embedding-3-small` | none, so embeddings are off | an embedding model (rarely 1536) | an embedding model (Matryoshka for `dimensions`) | `openai/text-embedding-3-small` | `gemini-embedding-001` (check `dimensions`) |
| `AI_CONTEXT_WINDOW` | model's window | model's window | match `OLLAMA_CONTEXT_LENGTH` | match `--max-model-len` | model's window | model's window |

**The embedding size** (`EMBEDDING_DIMENSIONS = 1536` in `packages/contracts/src/memory.ts`, from #8):

1. Send `dimensions: 1536` with every embeddings request. OpenAI `text-embedding-3-*` honours it. Ollama accepts it. vLLM rejects it for non-Matryoshka models, so on a 400 that names `dimensions`, retry once without it.
2. Check `embedding.length === 1536` on every response. On a mismatch, mark embeddings unavailable:
   - log one clear error naming the model and the length it returned;
   - memory search uses keyword search (the #67 fallback);
   - never write a vector of the wrong length.
3. The HNSW index uses `vector_cosine_ops`. Cosine distance does not depend on vector length, so Gemini 001's un-normalised truncated vectors need no extra step for search.

**Open question for #52 / #67, not decided here.** With one `AI_BASE_URL`, a provider without embeddings disables semantic memory: Anthropic, Groq, DeepSeek and serverless Together. Optional `AI_EMBEDDING_BASE_URL` and `AI_EMBEDDING_API_KEY`, defaulting to the `AI_*` values, would let chat and embeddings use different providers. That changes #52's config list, so the spec author decides.

**Fake server for tests** (#52's last criterion). The fake OpenAI-compatible server should:
- split tool-call arguments across several chunks;
- send usage in both placements (a separate `choices: []` chunk, and on the last content chunk);
- answer `/models`;
- return a wrong-length embedding, to exercise the fallback.

## 6. How this unblocks #29 and #52

**#29: Run lifecycle with durable checkpoints**

| Criterion | Answer |
|---|---|
| Request, claim, cancel, approve, reject transitions | §3.2 (interrupt and resume) and §3.3 (conditional updates). Cancel: mark `cancelled`, then `adelete_thread`. |
| `AsyncPostgresSaver` in the `orchestrator` schema | §2.1–§2.3: packages, pool options with `search_path`, `setup()` under an advisory lock, grants |
| Restart: paused runs resume, mid-step deaths failed once | §3.1 and §3.3: tell paused from mid-step by `state.tasks[*].interrupts` vs `state.next`; "once" comes from `UPDATE … WHERE status = 'running' RETURNING` |
| Sweeper recovers orphans, expires stale requests | §3.4; the lease columns are needed only for more than one replica |
| Terminal state deletes checkpoints, history stays | §2.5 and §3.3: status first, then `adelete_thread`; the sweeper cleans up leftovers |
| Tests for resume, cancel, sweeper | Use `durability="sync"`, and kill the process between `_req` and `_wait` to test the mid-step path |

**#52: OpenAI-compatible model client**

| Criterion | Answer |
|---|---|
| Config vars | §5 maps each variable for every provider |
| One client with streaming and tools | §4.1: the request subset to send and the delta/usage handling to implement |
| Model-list endpoint | `GET {AI_BASE_URL}/models` with the fallback in §4.1 |
| Clear not-configured state | Missing `AI_BASE_URL` or `AI_CHAT_MODEL` means chat is off; missing or wrong-size embeddings means keyword memory (§5) |
| No Azure | Nothing here needs an Azure SDK or variable |
| Fake server tests | §5, last paragraph |

## 7. Sources

All accessed 2026-12-22.

**LangGraph**
- `langgraph-checkpoint-postgres` on PyPI: https://pypi.org/project/langgraph-checkpoint-postgres/
- Saver migrations and base: https://github.com/langchain-ai/langgraph/blob/main/libs/checkpoint-postgres/langgraph/checkpoint/postgres/base.py
- `AsyncPostgresSaver` (`setup`, `aput_writes`, `adelete_thread`, `aprune`): https://github.com/langchain-ai/langgraph/blob/main/libs/checkpoint-postgres/langgraph/checkpoint/postgres/aio.py
- Saver README (connection options, `LANGGRAPH_STRICT_MSGPACK`): https://github.com/langchain-ai/langgraph/blob/main/libs/checkpoint-postgres/README.md
- Saver dependencies: https://github.com/langchain-ai/langgraph/blob/main/libs/checkpoint-postgres/pyproject.toml
- `langgraph` on PyPI: https://pypi.org/project/langgraph/
- Checkpointers (durability modes, super-steps, pending writes, continuing a thread): https://docs.langchain.com/oss/python/langgraph/checkpointers
- Persistence (retention, `thread_id` limit): https://docs.langchain.com/oss/python/langgraph/persistence
- Interrupts: https://docs.langchain.com/oss/python/langgraph/interrupts
- Fault tolerance and idempotency: https://docs.langchain.com/oss/python/langgraph/fault-tolerance
- Functional API replay: https://docs.langchain.com/oss/python/langgraph/functional-api
- Postgres setup: https://docs.langchain.com/oss/python/langgraph/add-memory

**Providers**
- OpenAI embeddings: https://developers.openai.com/api/docs/guides/embeddings and https://developers.openai.com/api/reference/resources/embeddings/methods/create
- OpenAI function calling: https://developers.openai.com/api/docs/guides/function-calling
- OpenAI chat reference (`stream_options`, `parallel_tool_calls`, `tool_choice`): https://developers.openai.com/api/reference/resources/chat
- Anthropic OpenAI SDK compatibility: https://platform.claude.com/docs/en/api/openai-sdk
- Ollama OpenAI compatibility, tool calling, embed, context length:
  - https://docs.ollama.com/api/openai-compatibility
  - https://docs.ollama.com/capabilities/tool-calling
  - https://docs.ollama.com/api/embed
  - https://docs.ollama.com/context-length
- vLLM online serving, tool calling, embeddings, CLI, structured outputs:
  - https://docs.vllm.ai/en/latest/serving/online_serving/
  - https://docs.vllm.ai/en/latest/features/tool_calling.html
  - https://docs.vllm.ai/en/latest/models/pooling_models/embed/
  - https://docs.vllm.ai/en/latest/cli/serve.html
  - https://docs.vllm.ai/en/latest/features/structured_outputs.html
- LM Studio OpenAI compatibility:
  - https://lmstudio.ai/docs/developer/openai-compat/chat-completions
  - https://lmstudio.ai/docs/developer/openai-compat/tools
  - https://lmstudio.ai/docs/developer/openai-compat/structured-output
  - https://lmstudio.ai/docs/developer/openai-compat/embeddings
  - https://lmstudio.ai/docs/developer/openai-compat/models
- OpenRouter:
  - https://openrouter.ai/docs/api-reference/overview
  - https://openrouter.ai/docs/api-reference/parameters
  - https://openrouter.ai/docs/features/tool-calling
  - https://openrouter.ai/docs/api-reference/list-available-models
  - https://openrouter.ai/docs/api-reference/embeddings
- Groq:
  - https://console.groq.com/docs/openai
  - https://console.groq.com/docs/tool-use
  - https://console.groq.com/docs/models
  - https://console.groq.com/docs/api-reference
- Together: https://docs.together.ai/docs/openai-api-compatibility
- Mistral:
  - https://docs.mistral.ai/capabilities/function_calling/
  - https://docs.mistral.ai/inference/embeddings/text-embeddings
  - https://docs.mistral.ai/api/endpoint/chat
- DeepSeek:
  - https://api-docs.deepseek.com/
  - https://api-docs.deepseek.com/api/create-chat-completion/
  - https://api-docs.deepseek.com/api/list-models
- Gemini OpenAI compatibility and embeddings: https://aistudio.google.com/docs/openai and https://aistudio.google.com/docs/embeddings

**In this repo**
- [ADR 0004 (legacy)](../legacy-v1/adr/0004-python-orchestrator-service.md)
- [SCHEMA.md](../../v2/services/orchestrator/SCHEMA.md)
- `runs` in [`schema.ts`](../../v2/apps/api/src/db/schema.ts)
- Migration [`0002_catalog_and_runs.sql`](../../v2/apps/api/migrations/0002_catalog_and_runs.sql)

**Not verified** (documentation silent or page unavailable). Check these when building:
- streaming usage on Groq, Together and Mistral;
- `required`/named `tool_choice` on Groq and Together;
- whether Gemini's compatibility endpoint honours `dimensions`;
- whether Anthropic's compatibility endpoint offers `/models`;
- streamed tool deltas on vLLM for most parsers.
