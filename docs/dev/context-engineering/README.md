# Context engineering

## Overview

A coding agent knows nothing about a repository when a step starts. This feature gives it the few pieces that matter for
its task: code to change, code to know about, tests, and decisions of the project. Each piece says why it is there.

- Spec: [#162](https://github.com/Rajnish-J/ADLC/issues/162)
- Branch: `feat/context-engineering`
- Research: [code parsing and retrieval](../../research/163-code-parsing-and-retrieval.md)

## The code index

After each sync, a job in the API reads the files whose text is new. The sync does not wait for it, and does not fail
with it.

```mermaid
flowchart LR
  S[Sync ends] --> J[(code_index_jobs)] --> R[Read new files:<br/>symbols and pieces]
  R --> E[Relations of the branch]
  G[History from GitHub,<br/>without file contents] --> E
  E --> M{Embeddings on?}
  M -- yes --> P[Pieces to the AI provider]
  M -- no --> D[Done]
  P --> D
```

- **A text is read once.** What is in a file belongs to its text, so every branch with the same text shares it.
- **Relations belong to a branch,** because the same import can lead to another file there. They are worked out from all
  files of the branch, and only those that differ are written.
- **A job can stop at any point.** The next one finds what is there and goes on.
- **A file that cannot be read is a problem on a list,** not a failed job. It is still found by its words.
- **Projects from before this feature** get their index at the next start of the API.

| What | Rule |
|---|---|
| Languages | TypeScript, JavaScript and Python with their symbols and relations. SQL with its tables. Others by their words |
| Largest file that is read as code | 256 KB, and one second of reading |
| Piece | Up to 1,600 characters without spaces, cut where a function or a class begins |
| Files that change together | From the last 500 commits, from the second time on. Commits with more than 30 files are left out |
| Code to the AI provider | Only when the project switches it on. Anything that looks like a secret is taken out first |

### How long it takes

Measured on 2026-12-29 with this repository in the cloud container, without a database:

| Part | Time |
|---|---|
| Reading all 1,139 text files and their words: 6,017 pieces | 3.1 s, the slowest file 54 ms |
| Working out 15,948 relations | 0.2 s |
| Fetching the history from GitHub | 0.7 s |

Writing to Postgres comes on top and was not measured.

## From a task to a package

```mermaid
flowchart LR
  T[Task] --> W[By words]
  T --> P[By path]
  T --> N[By names in the task]
  T --> M[By meaning, if on]
  W & P & N & M --> F[One ranking of files]
  F --> E[Follow relations,<br/>one or two steps]
  E --> K[Fill the budget]
  D[Pinned places<br/>and memory] --> K
  K --> G[Package with reasons]
```

1. **Words.** The words of a task and of the code are cut in the same way: `retryFailedPayments` has *retry*, *fail* and
   *payment*. A word that is rare in the repository counts more than one that is everywhere.
2. **One ranking.** Each search gives a list. A file near the top of several lists comes first. Text such as a README
   counts less than code, and a file that often changed counts more.
3. **Relations.** The best 30 files pass a part of their score on to what they call, use, or are tested by.
4. **The budget.** First comes what people pinned, then the signatures of many files, then the code of the best places.
   Planning gets more places, implementing more code, and a review starts with the changed files. A place that is too long
   gives its best part.
5. **Reasons.** They are made from how a piece was found, such as *called by PaymentService.retryLater*. No model writes
   them. *Probably* stands before a relation that is a good guess.

The same task on the same commit gives the same package. Only the places and the reasons are stored, not the code.

The search asks its questions through one small interface (`context/store.ts`). In the platform, Postgres answers. The
tests and the measurements answer from memory with the same rules, so they need no database.

With 10,000 files, ranking and filling took about 0.2 s without the time in Postgres, which was not measured.
