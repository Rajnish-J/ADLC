# ADLC for VS Code

Connects VS Code to your ADLC platform, and shows and syncs the agents and skills your project defines.

## Sign in

1. In the web app, open **Settings → Access tokens** and create a personal access token.
2. In VS Code, run **ADLC: Sign In** from the Command Palette.
3. Enter the platform URL, which is the address of the API, then the token.

The URL must use `https`, except for an address on your own computer. The status bar shows the connection. VS Code keeps
the URL and the token in its secret storage, not in your settings.

## Agents and skills

The ADLC view in the activity bar lists what the open folder defines, by source:

| Files                          | Become |
| ------------------------------ | ------ |
| `.claude/agents/**/*.md`       | agents |
| `.claude/skills/**/SKILL.md`   | skills |
| `AGENTS.md`                    | agents |
| `agent.yaml`, `agent.yml`      | agents |
| `.github/agents/**/*.agent.md` | agents |
| `.cursor/rules/**/*.mdc`       | agents |

Files are read, never run. The list follows your changes. Files that cannot be used, or lack something, are in the
Problems panel. When two files define an agent or a skill of the same name, the first source in this table wins.

**ADLC: Sync Agents and Skills** sends them to a project, after you confirm:

- You need to be a lead or an owner of the project, or an organization admin.
- The project must not have a linked GitHub repository. With one, the platform reads the default branch itself.
- Agents and skills that came from a repository or an earlier sync, and are no longer in your files, are removed from
  the project, unless a workflow uses them.
- A new agent starts switched on, or off when its file has a problem.

## Commands

| Command                             | What it does                                                |
| ----------------------------------- | ----------------------------------------------------------- |
| **ADLC: Sync Agents and Skills**    | Sends the agents and skills of the open folder to a project |
| **ADLC: Refresh Agents and Skills** | Reads the files again                                       |
| **ADLC: Sign In**                   | Signs in with a platform URL and a personal access token    |
| **ADLC: Sign Out**                  | Revokes the token and removes it from VS Code               |
| **ADLC: Open Web App**              | Opens the web app in your browser                           |
