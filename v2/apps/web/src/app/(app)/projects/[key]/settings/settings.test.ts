import type { Actor, Project } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { HarnessSettings } from '../quality/governance/HarnessSettings.tsx'
import { ArchiveProject } from './ArchiveProject.tsx'
import { CodingAgentSettings } from './CodingAgentSettings.tsx'
import { EvidenceSettings } from './EvidenceSettings.tsx'
import { HarnessesMoved } from './HarnessesMoved.tsx'
import { ProjectView } from './ProjectView.tsx'
import { TestSettings } from './TestSettings.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

const project = (settings: Project['settings'] = {}): Project => ({
  id: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33',
  key: 'DEMO',
  name: 'Demo',
  description: 'A sample',
  settings,
  archivedAt: null,
  createdAt: '2026-12-22T09:00:00.000Z',
})
const actor = (projectRole: Actor['projectRole'], orgRole: Actor['orgRole'] = 'member'): Actor => ({
  userId: 'me',
  orgRole,
  projectRole,
})
type Part =
  | typeof ProjectView
  | typeof HarnessSettings
  | typeof ArchiveProject
  | typeof CodingAgentSettings
  | typeof EvidenceSettings
  | typeof TestSettings
const show = (part: Part, who: Actor, settings?: Project['settings']) =>
  renderToStaticMarkup(createElement(part, { project: project(settings), actor: who }))
const checked = (html: string) => html.match(/aria-checked="true"/g)?.length ?? 0

it.each<[Actor, boolean]>([
  [actor(null, 'org_admin'), true],
  [actor('owner'), true],
  [actor('lead'), false],
  [actor('developer'), false],
  [actor('viewer'), false],
])('%o may change harnesses and recording, and archive: %s', (who, may) => {
  const harnesses = show(HarnessSettings, who)
  expect(harnesses.includes('Save harnesses')).toBe(may)
  expect(/<form|<input|<button|role="checkbox"/.test(harnesses)).toBe(may)
  const evidence = show(EvidenceSettings, who)
  expect(evidence.includes('Save recording settings')).toBe(may)
  expect(/<form|<input|<button|role="checkbox"/.test(evidence)).toBe(may)
  expect(show(ArchiveProject, who).includes('Archive project')).toBe(may)
})

it('shows the key to everyone, and lets nobody change it', () => {
  for (const who of [actor('owner'), actor('viewer')]) {
    const html = show(ProjectView, who)
    expect(html).toContain('>DEMO</dd>')
    expect(html).toContain('cannot be changed')
    expect(html).not.toMatch(/<input[^>]*value="DEMO"/)
  }
})

it('checks the allowed harnesses, also those it does not know', () => {
  const some = show(HarnessSettings, actor('owner'), { allowedHarnesses: ['copilot', 'roo-code'] })
  expect(checked(some)).toBe(2)
  for (const text of ['Claude Code', 'GitHub Copilot', 'Codex', 'roo-code', 'Only the checked ones']) {
    expect(some).toContain(text)
  }
  const all = show(HarnessSettings, actor('owner'))
  expect(checked(all)).toBe(0)
  expect(all).toContain('every harness is allowed')
})

it('names the allowed harnesses for those who cannot change them', () => {
  const viewer = actor('viewer')
  expect(show(HarnessSettings, viewer, { allowedHarnesses: ['copilot', 'x'] })).toContain('GitHub Copilot, x')
  expect(show(HarnessSettings, viewer)).toContain('Every harness is allowed.')
})

it('records only facts, and sends nothing to the AI provider, until an owner says so', () => {
  const fresh = show(EvidenceSettings, actor('owner'))
  expect(checked(fresh)).toBe(0)
  expect(fresh).toMatch(/<input[^>]*id="evidence-days"[^>]*value="30"/)
  const on = { evidenceCapture: 'extended', evidenceToAi: true, evidenceDays: 1 }
  expect(checked(show(EvidenceSettings, actor('owner'), on))).toBe(2)

  const viewer = actor('viewer')
  expect(show(EvidenceSettings, viewer)).toContain('Only facts may be recorded')
  expect(show(EvidenceSettings, viewer)).toContain('Nothing that was recorded is sent')
  expect(show(EvidenceSettings, viewer, on)).toContain('kept for 1 day.')
  expect(show(EvidenceSettings, viewer, on)).toContain('may be sent to the AI provider')
})

it('sends no code to the AI provider until an owner says so, whatever was said about recordings', () => {
  const others = { evidenceToAi: true }
  const isOn = (html: string) =>
    /role="switch"[^>]*aria-checked="true"|aria-checked="true"[^>]*role="switch"/.test(html)
  expect(isOn(show(CodingAgentSettings, actor('owner'), others))).toBe(false)
  expect(isOn(show(CodingAgentSettings, actor('owner'), { codeToAi: true }))).toBe(true)
  for (const who of [actor('lead'), actor('developer'), actor('viewer')]) {
    expect(show(CodingAgentSettings, who, others)).toContain('No code is sent')
    expect(show(CodingAgentSettings, who, { codeToAi: true })).toContain('Code may be sent')
    expect(show(CodingAgentSettings, who)).not.toContain('role="switch"')
  }
})

it('lets owners and leads say how the project is tested, and shows it to everyone', () => {
  const testing = {
    commands: [{ name: 'Unit tests', runner: 'vitest', command: 'npm test' }],
    healthUrl: 'http://localhost:4000/health',
  }
  for (const who of [actor(null, 'org_admin'), actor('owner'), actor('lead')]) {
    const html = show(TestSettings, who, { testing })
    expect(html).toContain('Save test settings')
    expect(html).toContain('value="npm test"')
  }
  for (const who of [actor('developer'), actor('viewer')]) {
    const html = show(TestSettings, who, { testing })
    expect(html).not.toMatch(/<form|<input|<button/)
    expect(html).toContain('Unit tests (Vitest)')
    expect(html).toContain('http://localhost:4000/health')
    expect(show(TestSettings, who)).toContain('Nobody has said how this project is tested')
  }
})

it('says where the allowed harnesses are now', () => {
  const html = renderToStaticMarkup(createElement(HarnessesMoved, { project: project() }))
  expect(html).toContain('href="/projects/DEMO/quality/governance#agents"')
})
