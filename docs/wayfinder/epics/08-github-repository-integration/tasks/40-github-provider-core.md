---
issue: 40
title: "[Repo] GitHub provider core"
url: https://github.com/Rajnish-J/ADLC/issues/40
state: open
labels: [wayfinder:task]
assignees: []
parent: "#60 [Epic] GitHub repository integration"
blocked_by:
  - "#8 [Data] Memory, embeddings and repository mirror schema"
  - "#49 [Research] GitHub auth and token strategy"
  - "#14 [Auth] Personal access tokens for the extension"
blocking:
  - "#26 [API] Repository endpoints (GitHub only)"
  - "#41 [Repo] Code editing, commit, branch and catalog import"
---

# [Repo] GitHub provider core

> Generated from GitHub issue [#40](https://github.com/Rajnish-J/ADLC/issues/40). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a platform engineer, I want a GitHub-only provider so that linking, syncing and browsing a repo is reliable and secure.

## Acceptance criteria

- [ ] Parse `github.com/<owner>/<repo>` URLs; reject other hosts.
- [ ] Validate a token against GitHub before saving; encrypt with AES-256-GCM.
- [ ] Clone with `ls-remote` + shallow fetch into a temp bare repo, then delete it.
- [ ] Apply nested `.gitignore`; never store `node_modules/`, `.git/`, secrets or binaries.
- [ ] Deduplicate blobs by git SHA across branches.
- [ ] Tests cover parsing, ignore rules, token validation and sync limits.

## Notes

Reference: legacy `apps/api/src/repo/` parsers and sync. Depends on RES-1.
