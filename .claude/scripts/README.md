# Azure DevOps scripts

Helper scripts that the `.claude/agents/azure-agent/*` agents call to read and write Azure DevOps work
items and pull requests. They are developer tooling, not part of the v2 product.

They use Bun APIs (`Bun.argv`, `import.meta.dir`), so run them with **Bun**, not Node or tsx.

## Setup

1. `cd .claude/scripts && bun install`
2. In the repo root `.env` (gitignored), set:
   - `AZURE_DEVOPS_PAT`: a personal access token with Work Items and Code scopes
   - `AZURE_DEVOPS_ORG`: your organization name. It defaults to `synergech`, inherited from the
     project these scripts came from.
3. Copy `.claude/config/projects.example.json` to `.claude/config/projects.json` and fill in your project,
   repositories and default branch. Without it, the scripts fall back to the old `Synergech Product
   Hub` project.

## Run

```sh
bun run .claude/scripts/devops/list-work-items.ts --state Active --type "User Story"
```

Each script's header comment lists its flags.
