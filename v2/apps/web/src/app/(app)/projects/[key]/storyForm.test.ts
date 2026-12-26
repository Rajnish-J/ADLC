import type { Actor, Story } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { Dialog } from '../../../../components/ui/dialog.tsx'
import { StoryForm } from './StoryFormDialog.tsx'
import { toCreateInput, toUpdateInput, valuesOf, type StoryFormValues } from './storyForm.ts'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const actor = (projectRole: Actor['projectRole']): Actor => ({ userId: 'me', orgRole: 'member', projectRole })
const criterion = (id: string, text: string, met = false) => ({ id, text, met })
const story = {
  key: 'DEMO-1',
  number: 1,
  title: 'Login',
  description: 'With Google',
  acceptanceCriteria: [criterion('a', 'Works', true)],
  priority: 'high',
  labels: ['api', 'auth'],
  dueDate: '2026-12-31',
  isBlocked: true,
  blockedReason: 'Keys',
  version: 3,
} as Story
const values = (change: Partial<StoryFormValues>) => ({ ...valuesOf(null), title: 'Login', ...change })

it('makes a story from the form, without the criteria left empty', () => {
  const acceptanceCriteria = [criterion('a', 'Works'), criterion('b', '  ')]
  const form = values({ acceptanceCriteria, labels: ' api, needs design,, ', dueDate: '2026-12-31', status: 'ready' })
  expect(toCreateInput(form)).toEqual({
    input: {
      title: 'Login',
      description: '',
      acceptanceCriteria: ['Works'],
      priority: 'medium',
      labels: [' api', ' needs design'],
      dueDate: '2026-12-31',
      status: 'ready',
    },
  })
})

it.each<[keyof StoryFormValues, Partial<StoryFormValues>, RegExp]>([
  ['title', { title: '  ' }, /title of up to 200/],
  ['title', { title: 'x'.repeat(201) }, /title of up to 200/],
  ['description', { description: 'x'.repeat(10_001) }, /10,000/],
  ['labels', { labels: 'x'.repeat(33) }, /10 labels/],
  ['labels', { labels: Array.from({ length: 11 }, (_, n) => `l${n}`).join() }, /10 labels/],
  ['acceptanceCriteria', { acceptanceCriteria: [criterion('a', 'x'.repeat(501))] }, /30 criteria/],
  [
    'acceptanceCriteria',
    { acceptanceCriteria: Array.from({ length: 31 }, (_, n) => criterion(`${n}`, 'x')) },
    /30 criteria/,
  ],
])('refuses a wrong %s: %#', (field, change, message) => {
  for (const { errors } of [toCreateInput(values(change)), toUpdateInput(values(change), 1, actor('lead'))]) {
    expect(Object.keys(errors!)).toEqual([field])
    expect(errors![field]).toMatch(message)
  }
})

it('edits a story from the version it started with, and keeps which criteria are met', () => {
  const { input } = toUpdateInput(valuesOf(story), 3, actor('lead'))
  expect(input).toEqual({
    version: 3,
    title: 'Login',
    description: 'With Google',
    acceptanceCriteria: [criterion('a', 'Works', true)],
    priority: 'high',
    labels: ['api', ' auth'],
    dueDate: '2026-12-31',
    isBlocked: true,
    blockedReason: 'Keys',
  })
})

it('sends a reason only for a blocked story', () => {
  const change = (form: Partial<StoryFormValues>) => toUpdateInput({ ...valuesOf(story), ...form }, 3, actor('lead'))
  expect(change({ isBlocked: false }).input).toMatchObject({ isBlocked: false, blockedReason: null })
  expect(change({ blockedReason: '  ' }).input).toMatchObject({ isBlocked: true, blockedReason: null })
  expect(change({ blockedReason: 'x'.repeat(501) }).errors).toEqual({ blockedReason: expect.any(String) })
})

it('leaves out what a developer may not change', () => {
  const { input } = toUpdateInput(valuesOf(story), 3, actor('developer'))
  expect(Object.keys(input!).sort()).toEqual(['blockedReason', 'description', 'isBlocked', 'labels', 'version'])
})

const form = (role: Actor['projectRole'], edited?: Story) =>
  renderToStaticMarkup(
    createElement(Dialog, {
      children: createElement(StoryForm, { projectKey: 'DEMO', actor: actor(role), ...(edited && { story: edited }) }),
    }),
  )
const fieldOf = (html: string, name: string) =>
  html.match(new RegExp(`<(input|textarea|button)[^>]*-${name}"[^>]*>`))![0]

it('locks the same fields in the form', () => {
  const developer = form('developer', story)
  expect(developer).toContain('Only a lead or owner')
  for (const name of ['title', 'priority', 'dueDate']) expect(fieldOf(developer, name)).toContain('disabled=""')
  for (const name of ['description', 'labels']) expect(fieldOf(developer, name)).not.toContain('disabled=""')
  expect(developer).not.toContain('Add criterion')
  const lead = form('lead', story)
  expect(lead).not.toContain('Only a lead or owner')
  expect(fieldOf(lead, 'title')).not.toContain('disabled=""')
})

it('asks for a status only for a new story, and for blocked only later', () => {
  const created = form('lead')
  expect(created).toContain('-status"')
  expect(created).not.toContain('Blocked')
  // Nothing was touched yet, so nothing is wrong yet.
  expect(created).not.toContain('role="alert"')
  const edited = form('lead', story)
  expect(edited).not.toContain('-status"')
  expect(edited).toContain('value="Keys"')
})
