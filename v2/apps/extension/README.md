# ADLC for VS Code

Connects VS Code to your ADLC platform.

## Sign in

1. In the web app, open **Settings → Access tokens** and create a personal access token.
2. In VS Code, run **ADLC: Sign In** from the Command Palette.
3. Enter the platform URL, which is the address of the API, then the token.

The URL must use `https`, except for an address on your own computer. The status bar shows the connection. VS Code keeps
the URL and the token in its secret storage, not in your settings.

## Commands

| Command                | What it does                                             |
| ---------------------- | -------------------------------------------------------- |
| **ADLC: Sign In**      | Signs in with a platform URL and a personal access token |
| **ADLC: Sign Out**     | Revokes the token and removes it from VS Code            |
| **ADLC: Open Web App** | Opens the web app in your browser                        |
