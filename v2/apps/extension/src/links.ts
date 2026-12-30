// Pages of the web app.
import type { ActiveRunInfo } from './runs/activeRun.js'

export const runPage = (webUrl: string, { projectKey, runId }: Pick<ActiveRunInfo, 'projectKey' | 'runId'>) =>
  `${webUrl}/projects/${encodeURIComponent(projectKey)}/workflow/runs/${encodeURIComponent(runId)}`

/** @param key Of the story, for example DEMO-42. */
export function storyPage(webUrl: string, key: string): string {
  const { projectKey, number } = partsOf(key)
  return `${webUrl}/projects/${encodeURIComponent(projectKey)}/stories/${number}`
}

export const qualityPage = (webUrl: string, projectKey: string) =>
  `${webUrl}/projects/${encodeURIComponent(projectKey)}/quality`

export const benchmarkPage = (webUrl: string, { projectKey, id }: { projectKey: string; id: string }) =>
  `${qualityPage(webUrl, projectKey)}/benchmarks/${encodeURIComponent(id)}`

export const chatPage = (webUrl: string, sessionId: string) => `${webUrl}/chat/${encodeURIComponent(sessionId)}`

/** The project and the number in the key of a story. */
export function partsOf(key: string): { projectKey: string; number: number } {
  const at = key.lastIndexOf('-')
  return { projectKey: key.slice(0, at), number: Number(key.slice(at + 1)) }
}
