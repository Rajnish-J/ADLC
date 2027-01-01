import type {
  ApprovalCard,
  ChatDraft,
  ChatSelection,
  ChatSessionDetail,
  ChatSessionMessage,
  ChatStreamEvent,
  DraftKind,
} from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { Messages } from './[id]/Messages.tsx'
import { ToolList } from './[id]/ToolList.tsx'
import { answerTo, ApprovalCardView } from './ApprovalCardView.tsx'
import {
  applyEvent,
  conversationOf,
  createdLinks,
  fieldName,
  IDLE,
  isExpired,
  isSaved,
  itemsOf,
  selectionText,
  startLive,
  toolLabels,
  withDraft,
} from './chat.ts'
import { DraftCard } from './DraftCard.tsx'
import { Values } from './Values.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({}) }))

let seq = 0
const message = (role: ChatSessionMessage['role'], content: string, more: Partial<ChatSessionMessage> = {}) =>
  ({ id: `m${++seq}`, role, content, toolCalls: [], toolCallId: null, metadata: null, ...more }) as ChatSessionMessage
const call = (id: string, name = 'list_stories') => ({ id, name, arguments: '{}' })
const card = (callId: string, more: Partial<ApprovalCard> = {}): ApprovalCard => ({
  callId,
  tool: 'create_story',
  label: 'Create a story',
  access: 'write',
  server: null,
  input: { title: 'Login' },
  projectKey: 'DEMO',
  expiresAt: '2099-01-01T00:00:00.000Z',
  signature: 'signed',
  ...more,
})
const draft = (id: string, more: Partial<ChatDraft> = {}) =>
  ({ id, kind: 'agent', version: 1, status: 'open', data: {}, problems: [], result: null, ...more }) as ChatDraft
const detail = (more: Partial<ChatSessionDetail>) =>
  ({ messages: [], drafts: [], approvals: [], ...more }) as unknown as ChatSessionDetail
const LABELS = new Map([['list_stories', 'List stories']])
const play = (events: ChatStreamEvent[], from = startLive('Hi')) => events.reduce(applyEvent, from)

it('shows the notes of an answer before its text, as it is written and when it is saved', () => {
  const live = play([
    { type: 'note', text: 'Without X.' },
    { type: 'text', text: 'Hello' },
  ])
  const saved = itemsOf(
    [message('user', 'Hi'), message('assistant', 'Hello', { metadata: { notes: ['Without X.'] } })],
    LABELS,
  )
  expect(live.items).toEqual(saved)
  expect(saved.map(({ kind }) => kind)).toEqual(['user', 'note', 'text'])
})

it('says on a card where the input goes', () => {
  const html = (more: Partial<ApprovalCard>) =>
    renderToStaticMarkup(createElement(ApprovalCardView, { card: card('a', more), busy: false, onAnswer: () => {} }))
  expect(html({})).toContain('In project DEMO.')
  expect(html({ projectKey: null })).not.toContain('In project')
  expect(html({ server: 'Notes' })).toContain('Sends this to the MCP server Notes.')
  expect(html({ access: 'read' })).toContain('It only looks something up.')
})

it('shows saved messages in order, with how every tool went', () => {
  const messages = [
    message('user', 'Hi'),
    message('assistant', 'Looking', {
      toolCalls: [call('a'), call('b'), call('c', 'create_story'), call('d', 'create_story'), call('e', 'gone')],
      metadata: {
        cards: { c: { label: 'Create a story', status: 'pending' }, d: { label: 'Create it', status: 'rejected' } },
      },
    }),
    message('tool', '{"ok":true,"result":[]}', { toolCallId: 'a' }),
    message('tool', '{"ok":false,"error":"x"}', { toolCallId: 'b' }),
    message('tool', '{"ok":false,"error":"rejected"}', { toolCallId: 'd' }),
    message('assistant', 'Half', { metadata: { interrupted: true } }),
  ]
  expect(itemsOf(messages, LABELS)).toEqual([
    { kind: 'user', text: 'Hi' },
    { kind: 'text', text: 'Looking', interrupted: false },
    { kind: 'tool', callId: 'a', label: 'List stories', state: 'ok' },
    { kind: 'tool', callId: 'b', label: 'List stories', state: 'failed' },
    { kind: 'tool', callId: 'c', label: 'Create a story', state: 'waiting' },
    { kind: 'tool', callId: 'd', label: 'Create it', state: 'rejected' },
    { kind: 'tool', callId: 'e', label: 'gone', state: 'running' },
    { kind: 'text', text: 'Half', interrupted: true },
  ])
})

it('does not trip over metadata it does not know', () => {
  for (const metadata of [{ cards: 'x' }, { interrupted: 1 }, { other: {} }]) {
    expect(itemsOf([message('assistant', 'Hello', { metadata })], LABELS)).toHaveLength(1)
  }
})

it('builds the answer from the stream', () => {
  const live = play([
    { type: 'text', text: 'One ' },
    { type: 'text', text: 'moment' },
    { type: 'tool_call', callId: 'a', tool: 'list_stories', label: 'List stories' },
    { type: 'tool_result', callId: 'a', tool: 'list_stories', ok: true },
    { type: 'text', text: 'Done' },
    { type: 'tool_call', callId: 'b', tool: 'create_story', label: 'Create a story' },
    { type: 'approval_required', card: card('b') },
    { type: 'done', reason: 'awaiting_approval' },
  ])
  expect(live.items).toEqual([
    { kind: 'user', text: 'Hi' },
    { kind: 'text', text: 'One moment', interrupted: false },
    { kind: 'tool', callId: 'a', label: 'List stories', state: 'ok' },
    { kind: 'text', text: 'Done', interrupted: false },
    { kind: 'tool', callId: 'b', label: 'Create a story', state: 'waiting' },
  ])
  expect(live.cards).toEqual([card('b')])
  expect(live.notice).toBeNull()
})

it('says why an answer ended early', () => {
  expect(play([{ type: 'done', reason: 'step_limit' }]).notice).toMatchObject({ failed: false })
  expect(play([{ type: 'error', error: 'x', message: 'The provider is down.' }]).notice).toEqual({
    text: 'The provider is down.',
    failed: true,
  })
})

it('puts the answer under way on top of what is saved', () => {
  const saved = detail({
    messages: [
      message('assistant', '', {
        toolCalls: [call('a', 'create_story')],
        metadata: { cards: { a: { label: 'Create a story', status: 'pending' } } },
      }),
    ],
    approvals: [card('a'), card('b')],
    drafts: [draft('old')],
  })
  const live = play(
    [
      { type: 'tool_result', callId: 'a', tool: 'create_story', ok: true },
      { type: 'draft', draft: draft('new') },
      { type: 'draft', draft: draft('old', { version: 2 }) },
      { type: 'text', text: 'Created.' },
    ],
    startLive(),
  )
  const shown = conversationOf(saved, live, LABELS)
  expect(shown.items).toEqual([
    { kind: 'tool', callId: 'a', label: 'Create a story', state: 'ok' },
    { kind: 'text', text: 'Created.', interrupted: false },
  ])
  // The answered card is gone, the other one still waits.
  expect(shown.cards.map(({ callId }) => callId)).toEqual(['b'])
  expect(shown.drafts.map(({ id, version }) => [id, version])).toEqual([
    ['new', 1],
    ['old', 2],
  ])
})

it('keeps what was read until it is saved', () => {
  const read = play([{ type: 'text', text: 'Half' }])
  expect(isSaved(read, [message('user', 'Hi')])).toBe(false)
  expect(isSaved(read, [message('user', 'Hi'), message('assistant', 'Half')])).toBe(true)
  // Nothing was read, so there is nothing to wait for.
  expect(isSaved(startLive('Hi'), [message('user', 'Hi')])).toBe(true)
  expect(isSaved(IDLE, [])).toBe(true)
})

it('replaces a draft in its place', () => {
  const drafts = [draft('a'), draft('b')]
  expect(withDraft(drafts, draft('b', { version: 2 })).map(({ version }) => version)).toEqual([1, 2])
})

it.each<[DraftKind, string, string]>([
  ['project', 'New', '/projects/DEMO'],
  ['workflow', 'Delivery', '/projects/DEMO/workflow/id'],
  ['agent', 'Planner', '/projects/DEMO/agents/id'],
  ['skill', 'Lint', '/projects/DEMO/skills/id'],
  ['stories', 'DEMO-42', '/projects/DEMO/stories/42'],
])('links to what a %s draft created', (kind, label, href) => {
  const result = { projectKey: 'DEMO', created: [{ id: 'id', label }], warnings: [] }
  expect(createdLinks({ kind, result })).toEqual([{ label, href }])
  expect(createdLinks({ kind, result: null })).toEqual([])
})

it('sends the signature back, and a reason only with a rejection', () => {
  expect(answerTo(card('a'), true, ' why ')).toEqual({ callId: 'a', signature: 'signed', approved: true })
  expect(answerTo(card('a'), false, ' why ')).toEqual({
    callId: 'a',
    signature: 'signed',
    approved: false,
    reason: 'why',
  })
  expect(answerTo(card('a'), false, ' ')).not.toHaveProperty('reason')
})

const cardHtml = (more: Partial<ApprovalCard>) =>
  renderToStaticMarkup(createElement(ApprovalCardView, { card: card('a', more), busy: false, onAnswer: () => {} }))
const buttonOf = (html: string, name: string) => html.match(new RegExp(`<button[^>]*>${name}</button>`))![0]

it('shows exactly what will be done, and only rejects an expired card', () => {
  const fresh = cardHtml({ input: { title: '<b>Login</b>', labels: ['ui', 'auth'], assigneeId: null } })
  for (const text of ['Create a story', 'DEMO', '&lt;b&gt;Login&lt;/b&gt;', 'ui', 'auth', 'assignee id', 'none']) {
    expect(fresh).toContain(text)
  }
  expect(buttonOf(fresh, 'Approve')).not.toContain('disabled=""')
  const old = cardHtml({ expiresAt: '2020-01-01T00:00:00.000Z' })
  expect(buttonOf(old, 'Approve')).toContain('disabled=""')
  expect(buttonOf(old, 'Reject')).not.toContain('disabled=""')
  expect(isExpired({ expiresAt: '2020-01-01T00:00:00.000Z' }, Date.parse('2020-01-01T00:00:00.000Z'))).toBe(true)
})

it('shows every value of nested data', () => {
  const data = { stories: [{ title: 'One', estimate: 0, urgent: false, tasks: [] }], note: '' }
  const html = renderToStaticMarkup(createElement(Values, { data }))
  for (const text of ['One', '>0<', 'no', 'none', 'empty']) expect(html).toContain(text)
  expect(fieldName('acceptanceCriteria')).toBe('acceptance criteria')
  expect(fieldName('due_date')).toBe('due date')
})

it('offers review only for an open draft, and links to what a submitted one created', () => {
  const show = (more: Partial<ChatDraft>) =>
    renderToStaticMarkup(
      createElement(DraftCard, { draft: draft('a', more), projectKey: 'DEMO', busy: false, onChanged: () => {} }),
    )
  const open = show({ problems: ['name: Required'] })
  for (const text of ['New agent', '>Review<', '>Discard<', 'name: Required']) expect(open).toContain(text)
  const result = { projectKey: 'DEMO', created: [{ id: 'x', label: 'Planner' }], warnings: ['A task is missing.'] }
  const submitted = show({ status: 'submitted', result })
  for (const text of ['href="/projects/DEMO/agents/x"', 'A task is missing.']) expect(submitted).toContain(text)
  for (const text of ['>Review<', '>Discard<']) expect(submitted).not.toContain(text)
})

it('never reads what the model wrote as HTML', () => {
  const items = [{ kind: 'text' as const, text: '<img src=x onerror=alert(1)>', interrupted: true }]
  const html = renderToStaticMarkup(createElement(Messages, { items, answering: false }))
  expect(html).not.toContain('<img')
  expect(html).toContain('This answer was cut off.')
})

it('says why a tool cannot be used', () => {
  const tools = [
    { name: 'list_stories', label: 'List stories', access: 'read' as const, available: true, reason: null },
    {
      name: 'create_story',
      label: 'Create story',
      access: 'write' as const,
      available: false,
      reason: 'Pick a project.',
    },
  ]
  const assistant = { name: 'stories' as const, label: 'Stories', description: '', draft: null, tools }
  const props = { assistant, select: true, disabled: false, onSelect: () => {} }
  const html = renderToStaticMarkup(createElement(ToolList, props))
  for (const text of ['1 of 2 tools available', 'looks up', 'Pick a project.']) expect(html).toContain(text)
  expect(toolLabels([assistant]).get('create_story')).toBe('Create story')
})

const selection = (more: Partial<ChatSelection> = {}): ChatSelection => ({
  ...{ by: 'model', picked: [{ name: 'a', label: 'Read a note' }], total: 30, reason: 'It reads notes.', ms: 1200 },
  ...more,
})

it('shows which tools were picked and why, as it happens and when it is saved', () => {
  const live = play([
    { type: 'selection', selection: selection() },
    { type: 'text', text: 'Hello' },
  ])
  const answer = message('assistant', 'Hello', { metadata: { selection: selection() } })
  expect(itemsOf([message('user', 'Hi'), answer], LABELS)).toEqual(live.items)
  const html = renderToStaticMarkup(createElement(Messages, { items: live.items, answering: false }))
  for (const text of ['1 of 30 tools picked', '1.2 s', 'It reads notes.', 'Read a note']) expect(html).toContain(text)
  expect(selectionText(selection({ picked: [] }))).toBe('None of 30 tools picked')
  expect(selectionText(selection({ by: 'none', picked: [] }))).toBe('All 30 tools are offered')
  // Something else in its place does not break the chat.
  expect(itemsOf([message('assistant', 'Hello', { metadata: { selection: 'x' } })], LABELS)).toHaveLength(1)
})
