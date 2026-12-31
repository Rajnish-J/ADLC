// Temporary: data source switch. A chat without a project, or with one that cannot be opened, always shows.
import type { ChatSession, ProjectDetails } from '@adlc/contracts'
import { inSource, type DataSource } from '../../../lib/dataSource.ts'

export function sessionsIn(
  source: DataSource,
  sessions: ChatSession[],
  projects: ProjectDetails['project'][],
): ChatSession[] {
  const other = new Set(projects.filter(({ key }) => !inSource(source, key)).map(({ id }) => id))
  return sessions.filter(({ projectId }) => projectId === null || !other.has(projectId))
}
