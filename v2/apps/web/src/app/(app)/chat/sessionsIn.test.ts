import type { ChatSession, ProjectDetails } from '@adlc/contracts'
import { expect, it } from 'vitest'
import { sessionsIn } from './sessionsIn.ts'

const projects = [
  { id: 'd', key: 'DEMO' },
  { id: 's', key: 'SHOP' },
] as ProjectDetails['project'][]
const sessions = [null, 'd', 's', 'gone'].map((projectId) => ({ projectId })) as ChatSession[]

it('leaves out the chats about projects of the other source', () => {
  const shown = (source: 'mock' | 'real') => sessionsIn(source, sessions, projects).map(({ projectId }) => projectId)
  expect(shown('mock')).toEqual([null, 'd', 'gone'])
  expect(shown('real')).toEqual([null, 's', 'gone'])
})
