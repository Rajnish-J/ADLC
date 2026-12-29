# Research: code parsing and retrieval

- **Issue:** [#163](https://github.com/Rajnish-J/ADLC/issues/163), part of spec [#162](https://github.com/Rajnish-J/ADLC/issues/162)
- **Unblocks:** [#164](https://github.com/Rajnish-J/ADLC/issues/164) (schema), [#165](https://github.com/Rajnish-J/ADLC/issues/165) (indexer), [#166](https://github.com/Rajnish-J/ADLC/issues/166) (search)
- **Researched:** 2026-12-29, on this repository at `79a9c46`, with Node 22 on 4 cores

Statements marked **(measured)** were tried on this repository, with the method in §8. **(calculated)** follows from a
documented size; no database was reachable. Numbers in brackets point to the [sources](#9-sources). Most of those pages
could not be opened from the research environment, so §9 says which were read and which are known only from a search
result.

## 1. Summary and recommendations

| Question | Recommendation |
|---|---|
| Which parser? | Tree-sitter as WASM, from the package `@vscode/tree-sitter-wasm` (§2) |
| Where does it run? | In the API, after a sync, one file at a time, with a pause after each file (§2) |
| Which languages? | TypeScript, JavaScript (with JSX) and Python. In SQL only the names of new tables, by a small rule (§3) |
| How to know calls? | Through imports: `certain`. A method whose class file is imported: `likely`. Nothing else (§4) |
| How to cut code? | Along the syntax tree, up to 1,600 characters without spaces, no overlap (§5) |
| Which embeddings? | The one model and the 1,536 dimensions that the platform has, stored as `halfvec` (§6) |
| Is a graph worth it? | Yes, as a second step from hits by words, not instead of them (§7) |

**Three things the spec did not know**

1. **"Changed together" needs the history, and a sync fetches only the last commit.** A second fetch without file
   contents gives it cheaply: 0.4 seconds and 0.6 MB for all 72 commits of this repository **(measured)**.
2. **Squashed pull requests blur "changed together".** Half of the commits here touch 28 files or more, one 1,052
   **(measured)**. Commits with more than 30 files have to be left out, and a pair counts only from the second time.
3. **Guessing a call by the name of a method is wrong more often than right** (§4). The index must rather say nothing.

## 2. The parser

| | Tree-sitter WASM | Tree-sitter native | TypeScript compiler | Tree-sitter in Python |
|---|---|---|---|---|
| Languages | many | many | TypeScript and JavaScript only | many |
| Install | files only, nothing to compile | a binary for each system | is there already | a binary for each system |
| Runs where the syncs run | yes | yes | yes | no: the file texts would go to the orchestrator first |
| Remark | | The grammars ask for different versions of the same library: 0.21 and 0.25 **(measured)** | Version 7 is a new program with another way to use it, not checked | A second place that writes the copy of the repository |

**Packages (measured).** The grammars as single packages take 62 MB, mostly C code. `@vscode/tree-sitter-wasm` 0.3.1
takes 22 MB in one package, has no install script, is made by the VS Code team, and holds 16 grammars, so Go, Java, C#
and others can follow without a new dependency. Its licence and those of the grammars we use are MIT.

**Speed (measured)**

| Files | Size | Time to parse and walk every node | Files with a syntax error |
|---|---|---|---|
| 763, all code of this repository | 3.6 MB | 0.9 s, or 1.3 s with the files of `@vscode/tree-sitter-wasm` | 0 |
| 10,000 JavaScript and TypeScript files from `node_modules` | 43.9 MB | 9.3 s | 7 |

- The TypeScript compiler alone takes 0.7 s for the 677 files it can read here. There is no speed to win.
- Memory grew by about 30 MB. A tree must be freed by hand (`tree.delete()`), because it lives outside JavaScript.
- The slowest file of this repository took 10 ms (48 KB). The slowest of the 10,000 took 92 ms (146 KB, compiled code).

**No separate thread.** A request waits at most for one file. With a limit of 256 KB for each parsed file and a pause
after each, that is about a tenth of a second in the worst case and 1 ms usually. A thread would need its own build
step and copies of the texts. If a page shows a wait, it can be added behind the same function.

## 3. The languages

| | TypeScript, JavaScript | Python | SQL | Everything else |
|---|---|---|---|---|
| Symbols | functions, classes, methods, constants, types, components | functions, classes, methods, constants | tables | none |
| Imports | yes, with aliases, workspaces and files that only pass on | yes, relative and from the root of the package | no | no |
| Calls | yes (§4) | yes, by the same rules, not measured against a type checker | no | no |
| Found by words and by meaning | yes | yes | yes | yes, cut by lines |

- **SQL:** the grammar on npm has no ready WASM file and is made for many dialects. What the index needs from SQL is
  `CREATE TABLE name`, which one line of code finds.
- **Tables often are not in SQL.** Here they are `pgTable('runs', …)` (Drizzle) and `Table("runs", …)` (SQLAlchemy). The
  variable is a symbol of the kind *table*, and who uses it is known from the imports.
- **Routes** are calls with a known form: `app.get('/path', …)` for Express and Fastify, `@router.get("/path")` for
  FastAPI and Flask, and files called `route.ts` or `page.tsx` in Next.js. Others are not recognized, and the Health part
  of the page has to say so.
- **Tests** are recognized by the name of the file. Their subject is what they import, first of all the file with the
  same name.

## 4. Calls without a type checker

Every call in the 662 TypeScript files was resolved by simple rules and compared with TypeScript's own checker
**(measured)**. Of 40,158 calls, 10,436 go to code of this repository.

| Rule | Right | Wrong | Verdict |
|---|---|---|---|
| The name is defined in the same file, or imported, also through files that only pass on | 9,583 | 0 | `certain` |
| A method, and the file that defines it is among the imports; names of built-in methods left out | 530 | 188 | `likely` |
| A method with a name that exists once in the repository | 58 | 330 | do not use |
| The same for a name that built-in types have too, like `map` or `get` | 3 | 745 | do not use |

- The first two rules together find **97%** of the calls inside the repository.
- 2,655 of 2,658 imports were found. The other three point to `.mjs` files, which the comparison left out.
- **Not found:** methods through an interface or a parameter whose class is not imported.
- The checker took 12 seconds and needs the installed packages, which the platform does not have. The rules need only
  the files.
- This code base is strict and modern. In code without imports, such as old scripts, the rules find less, never more.

**How to show it:** `likely` weighs half in the ranking and has the word "probably" in its reason.

## 5. Pieces of code

Cut along the syntax tree as in cAST [1]: neighbours are put together until the limit, and what is too big is cut at its
children. The size counts characters that are not spaces, so deep indentation does not make a piece "bigger". The paper
reports 4.3 points more recall for the first five results than cutting by lines.

All 1,106 text files of this repository, without lock files, pictures and database snapshots **(measured)**:

| Limit | Pieces | For each file | Tokens, middle | Tokens, largest |
|---|---|---|---|---|
| 1,000 | 7,001 | 6.3 | 244 | 1,016 |
| **1,600** | **4,176** | **3.8** | **395** | **1,016** |
| 2,400 | 2,792 | 2.5 | 574 | 1,295 |

- **1,600** gives pieces of about one function. A package of 8,000 tokens then has room for about 20 of them, or more
  when most are only signatures.
- **No overlap.** A cut never goes through a small function, and relations lead to the neighbours.
- **What is embedded:** the path, the name of the class or function around it, and the text.
- **What is searched by words:** also the parts of names, so that "failed payments" finds `retryFailedPayment`. Postgres
  does not split such names itself.

## 6. Embeddings, sizes and cost

**The model.** No comparison of `text-embedding-3-small` with models for code was found with numbers that could be
checked. CodeRAG-Bench uses it as the affordable choice, and others describe `voyage-code-3` as better for code [2].
A second model would need a second setting, a second key and another vector size for the whole platform. So: start with
the model that is there, measure with [#168](https://github.com/Rajnish-J/ADLC/issues/168), and decide then. The model is
stored with each vector, so a change only means embedding again.

**Cost (calculated)** from 1.42 million tokens for this repository **(measured)** and $0.02 for a million tokens [3]:

| | This repository | 1,000 files | 10,000 files |
|---|---|---|---|
| Pieces | 4,176 | about 3,800 | about 38,000 |
| Tokens | 1.42 million | about 1.3 million | about 13 million |
| First time | $0.03 | $0.03 | $0.26 |

Later syncs pay only for files that changed. The money is small. **That the code goes to a provider is the real
question,** and it stays the decision of the project's owner.

**Storage (calculated).** A `vector` takes 4 bytes for each dimension and 8 more, a `halfvec` half of that. An index
page of 8 KB holds one vector of 1,536 dimensions, or two as `halfvec` [4].

| For 10,000 files | `vector` | `halfvec` |
|---|---|---|
| Vectors | 240 MB | 120 MB |
| HNSW index | 310 MB | 155 MB |
| Text and word index of the pieces | about 110 MB | about 110 MB |
| Symbols and relations | about 50 MB | about 50 MB |

For 1,000 files it is a tenth. An HNSW index takes `vector` up to 2,000 dimensions and `halfvec` up to 4,000 [4], so both
fit.

**The index:** one HNSW index for all projects, with `hnsw.iterative_scan`, exactly as memory search does it. Postgres
filters by project after it asked the index, so without this setting a small project could get too few results.

**Words:** `tsvector` with the configuration `simple`, because stemming and stop words are made for prose: `for`, `is` and
`not` are names in code. A `tsvector` must stay below 1 MB and a word below 2 KB [5], which pieces of this size never
reach. Names of symbols get an index for the whole name and for its beginning.

## 7. Does a graph help?

| Report | What it says | How it was read |
|---|---|---|
| LocAgent [6] | In SWE-bench Lite, the right file is among the first five in 62% of cases by words (BM25), and in up to 94% with a graph of files, classes and calls that an agent walks | search result |
| LARGER [7] | In LocBench 49% by words, 65% with LocAgent. Other agents without a graph do better than some with one. What matters is how the graph is used: start from hits by words, then add their neighbours | search result |
| Aider [8] | Ranks symbols with PageRank over a graph of definitions and uses, and fills a token budget. It needs no embeddings | descriptions by others |

- **Use the graph as in LARGER:** first search, then follow relations from the best hits for one or two steps. That is
  what the spec describes.
- **The numbers are of agents that search several times.** Our package is made once, before the step. Its numbers will be
  lower, which is why the agent can ask for more with `adlc_get_context`.
- **No graph database.** One table of relations with an index in each direction answers one or two steps with a join.

## 8. How it was measured

- **Parsing:** every file of `git ls-files` with a known ending, parsed one after the other, each node visited once. For
  the large set the first 10,000 files in `v2/node_modules` between 200 bytes and 512 KB, without `.min.js` and `.d.ts`.
- **Calls:** all `.ts` and `.tsx` files in `v2/`. "Right" means the same file as the declaration that
  `checker.getSymbolAtLocation` gives. Declarations in packages, parameters and inner functions count as "not in the
  repository". Python was not compared.
- **Pieces:** tokens counted with `gpt-tokenizer`.
- **History:** `git fetch --depth=500 --filter=blob:none` into an empty bare repository, then `git log --name-only`.
- **Not measured:** speed and size in Postgres, embeddings of real pieces, repositories in other styles. The time of a
  package for 10,000 files is an acceptance criterion of [#166](https://github.com/Rajnish-J/ADLC/issues/166).

## 9. Sources

Only [4] could be opened. The rest is known from the summary of a search on 2026-12-29 and should be opened before
someone builds on an exact number.

1. cAST, *Enhancing Code Retrieval-Augmented Generation with Structural Chunking*, EMNLP Findings 2025:
   <https://aclanthology.org/2025.findings-emnlp.430>
2. CodeRAG-Bench: <https://arxiv.org/pdf/2406.14497>, and CLARC: <https://arxiv.org/pdf/2603.04484>
3. OpenAI, text-embedding-3-small: <https://developers.openai.com/api/docs/models/text-embedding-3-small>
4. pgvector, README: <https://github.com/pgvector/pgvector>
5. PostgreSQL 16, limits of text search: <https://www.postgresql.org/docs/16/textsearch-limitations.html>
6. LocAgent, ACL 2025: <https://aclanthology.org/2025.acl-long.426.pdf>
7. LARGER: <https://arxiv.org/pdf/2605.16352>
8. Aider's repository map, as described in <https://deepwiki.com/Aider-AI/aider/4.1-repository-mapping>
