// The API of the browser tests. It may connect to an MCP server on this computer, which no setting allows (ADR 0017): the
// tests bring one of their own. GitHub is a stand-in. Started by playwright.config.ts.
import { startApi } from '../apps/api/src/start.js'
import { fakeGitHub } from './fakeGitHub.js'

await startApi('127.0.0.1', { allowPrivateMcp: true, githubFetch: fakeGitHub })
