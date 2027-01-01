import type { ChatSessionMessage } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Markdown, safeAddress } from './[id]/Markdown.tsx'
import { Messages } from './[id]/Messages.tsx'
import { RatingButtons } from './[id]/RatingButtons.tsx'
import { PageLine } from './[id]/PageLine.tsx'
import { RememberedLine } from './[id]/RememberedLine.tsx'
import {
  answerIdsOf,
  fileName,
  mergeDetails,
  pageReadBy,
  rememberedBy,
  SHOWN_CHARS,
  summariesOf,
  summaryText,
  timeText,
  toolDetails,
  transcriptOf,
  withEvent,
} from './answers.ts'

const AT = '2026-12-31T10:20:30.000Z'
let seq = 0
const message = (role: ChatSessionMessage['role'], content: string, more: Partial<ChatSessionMessage> = {}) =>
  ({
    id: `m${++seq}`,
    role,
    content,
    toolCalls: [],
    toolCallId: null,
    metadata: null,
    createdAt: AT,
    ...more,
  }) as ChatSessionMessage
const usage = (more: object = {}) => ({
  usage: { model: 'opus', promptTokens: 1000, completionTokens: 50, ms: 900, ...more },
})
const call = (id: string, args = '{"number":1}') => ({ id, name: 'get_story', arguments: args })
const html = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }))

describe('Markdown', () => {
  it('renders what a model usually writes', () => {
    const page = html(
      '# Top\n\n- one\n- **two**\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n```js\nconst a = 1\n```\n\nUse `x`.',
    )
    for (const part of ['<h3', '<li>one</li>', '<strong>two</strong>', '<td', 'hljs-keyword', 'Copy code', '<code']) {
      expect(page).toContain(part)
    }
  })

  it('shows HTML as text', () => {
    const page = html('Hi <img src=x onerror=alert(1)> <b>there</b>\n\n<script>alert(1)</script>\n\n<iframe src="//x">')
    expect(page).not.toMatch(/<(img|b|script|iframe)\b/)
    expect(page).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('loads no image, and links only to safe addresses', () => {
    const page = html(
      '![a secret](https://t.example.com/p.png?q=1) [x](javascript:alert(1)) [y](data:text/html,1) [z](https://a.example.com)',
    )
    expect(page).not.toContain('<img')
    expect(page).toContain('Image: a secret')
    expect([...page.matchAll(/href="([^"]*)"/g)].map(([, href]) => href)).toEqual([
      'https://t.example.com/p.png?q=1',
      'https://a.example.com/',
    ])
    expect(page).toContain('rel="noopener noreferrer nofollow"')
  })

  it.each([
    ['https://a.example.com/x', 'https://a.example.com/x'],
    ['mailto:a@example.com', 'mailto:a@example.com'],
    ['/projects/DEMO', '/projects/DEMO'],
    ['//evil.example.com', null],
    ['/\\evil.example.com', null],
    ['/\t/evil.example.com', null],
    ['JaVaScRiPt:alert(1)', null],
    [' javascript:alert(1)', null],
    ['java\nscript:alert(1)', null],
    ['vbscript:x', null],
    ['data:text/html,x', null],
    ['file:///etc/passwd', null],
    ['projects', null],
    ['#part', null],
    ['', null],
    [undefined, null],
  ])('%j leads to %j', (address, expected) => {
    expect(safeAddress(address)).toBe(expected)
  })

  it('can show an answer at any point while it is written', () => {
    const answer =
      'See:\n\n```ts\nconst a = `x`\n```\n\n| a | b |\n| - | - |\n| 1 | **2** |\n\n[link](https://a.example.com) `end`'
    for (let end = 0; end <= answer.length; end++) expect(() => html(answer.slice(0, end))).not.toThrow()
    expect(html('```ts\nconst a')).toContain('<pre')
    expect(html('```no-such-language\nx\n```')).toContain('<pre')
  })
})

describe('what an answer took', () => {
  it('adds up the requests and tools of a turn', () => {
    const summaries = summariesOf([
      message('user', 'Hi'),
      message('assistant', '', { toolCalls: [call('a')], metadata: usage() }),
      message('tool', '{"ok":true}', { toolCallId: 'a', metadata: { ms: 100 } }),
      message('assistant', 'Done', { metadata: usage({ model: 'other' }) }),
      message('user', 'More'),
      message('assistant', 'Old', { metadata: { usage: 'something else' } }),
    ])
    expect(summaries).toEqual([
      { models: ['opus', 'other'], promptTokens: 2000, completionTokens: 100, ms: 1900 },
      { models: [], promptTokens: null, completionTokens: null, ms: null },
    ])
    expect(summaryText(summaries[0], new Map([['opus', 'Opus 5.6']]))).toBe(
      'Opus 5.6, other, 2,000 tokens in, 100 out, 1.9 s',
    )
    expect([summaryText(summaries[1], new Map()), summaryText(undefined, new Map())]).toEqual([null, null])
  })

  it('leaves out tokens that the provider did not count', () => {
    const [summary] = summariesOf([message('assistant', 'Hi', { metadata: { usage: { model: 'm', ms: 65_000 } } })])
    expect(summaryText(summary, new Map())).toBe('m, 1 min 5 s')
    expect([12, 1_500, 61_000].map(timeText)).toEqual(['12 ms', '1.5 s', '1 min 1 s'])
  })
})

describe('rating an answer', () => {
  it('is about the last message of each answer that is saved', () => {
    const [first, last, old] = [message('assistant', ''), message('assistant', 'Done'), message('assistant', 'Old')]
    expect(
      answerIdsOf([old, message('user', 'Hi'), first, message('tool', '{}'), last, message('user', 'More')]),
    ).toEqual([old.id, last.id, null])
  })

  it('shows what was said before, and a note only with a thumbs-down', () => {
    const shown = (rating: 'up' | 'down' | null, note: string | null = null) =>
      renderToStaticMarkup(
        createElement(RatingButtons, {
          path: '/chat',
          rating: rating && { messageId: 'm', rating, note },
          onChange: () => {},
        }),
      )
    const pressed = (text: string) => [...text.matchAll(/aria-pressed="(\w+)"/g)].map(([, value]) => value)
    expect(pressed(shown(null))).toEqual(['false', 'false'])
    expect(pressed(shown('up'))).toEqual(['true', 'false'])
    expect(pressed(shown('down'))).toEqual(['false', 'true'])
    expect(shown('up')).not.toMatch(/note/i)
    expect(shown('down')).toContain('Add a note')
    expect(shown('down', 'Answer shorter')).toContain('Note: Answer shorter')
  })
})

describe('what the tools did', () => {
  const saved = [
    message('assistant', '', { toolCalls: [call('a'), call('b', '{}'), call('c')] }),
    message('tool', '{"ok":true,"result":{"title":"Login"}}', { toolCallId: 'a', metadata: { ms: 12 } }),
    message('tool', '{"ok":false,"error":"There is no such story."}', { toolCallId: 'b' }),
    message('tool', '{"ok":true,"result":[1... [cut: ask for less]', { toolCallId: 'c' }),
  ]

  it('shows what went in and what came out, or what went wrong', () => {
    expect([...toolDetails(saved)]).toEqual([
      ['a', { input: '{\n  "number": 1\n}', output: '{\n  "title": "Login"\n}', ms: 12 }],
      ['b', { input: null, output: 'There is no such story.', ms: null }],
      ['c', { input: '{\n  "number": 1\n}', output: '{"ok":true,"result":[1... [cut: ask for less]', ms: null }],
    ])
  })

  it('follows the answer under way, on top of what is saved', () => {
    const base = { tool: 'get_story', callId: 'd' }
    let live = withEvent(new Map(), { type: 'tool_call', label: 'Look', arguments: '{"number":2}', ...base })
    expect(live.get('d')).toEqual({ input: '{\n  "number": 2\n}', output: null, ms: null })
    live = withEvent(live, { type: 'tool_result', ok: true, content: '{"ok":true,"result":"x"}', ms: 5, ...base })
    live = withEvent(live, { type: 'tool_result', tool: 'x', callId: 'a', ok: true, content: '{"ok":true}', ms: 6 })
    const merged = mergeDetails(toolDetails(saved), live)
    expect(merged.get('d')).toEqual({ input: '{\n  "number": 2\n}', output: 'x', ms: 5 })
    expect(merged.get('a')).toEqual({ input: '{\n  "number": 1\n}', output: 'null', ms: 6 })
  })

  it('knows what a call remembered, and offers to take it back', () => {
    const made = { id: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33', level: 'personal', text: 'Likes tea' } as const
    const detail = (output: string | null) => ({ input: null, output, ms: null })
    expect(rememberedBy(detail(JSON.stringify({ remembered: made }, null, 2)))).toEqual(made)
    for (const output of [null, '{}', '{"remembered":', '{"remembered":{"id":1}}', 'remembered']) {
      expect(rememberedBy(detail(output))).toBeNull()
    }
    expect(rememberedBy(undefined)).toBeNull()
    const line = (isKept: boolean) =>
      renderToStaticMarkup(createElement(RememberedLine, { item: made, isKept, onForgotten: () => {} }))
    expect(line(true)).toContain('for all your chats')
    expect(line(true)).toContain('Undo')
    expect(line(false)).not.toContain('Undo')
  })

  it('links the web page that a call read', () => {
    const detail = (result: object) => ({ input: null, output: JSON.stringify(result, null, 2), ms: null })
    const page = { url: 'https://docs.example.com/a', title: 'Docs', textFromPage: 'x' }
    expect(pageReadBy(detail(page))).toEqual({ url: page.url, title: 'Docs' })
    expect(pageReadBy(detail({ ...page, url: 'javascript:alert(1)' }))).toBeNull()
    expect(pageReadBy(detail({ url: page.url }))).toBeNull()
    const line = renderToStaticMarkup(createElement(PageLine, { url: page.url, title: '<b>Docs</b>' }))
    expect(line).toContain('href="https://docs.example.com/a"')
    expect(line).toContain('(docs.example.com)')
    expect(line).not.toContain('<b>')
  })

  it('cuts a long result on the page, and offers the rest', () => {
    const item = { kind: 'tool', callId: 'a', label: 'Look', state: 'ok' } as const
    const page = (output: string) =>
      renderToStaticMarkup(
        createElement(Messages, {
          items: [item],
          answering: false,
          details: new Map([['a', { input: null, output, ms: 3 }]]),
        }),
      )
    expect(page('x'.repeat(SHOWN_CHARS))).not.toContain('Show all')
    const long = page('x'.repeat(SHOWN_CHARS + 500))
    expect(long).toContain('Show all 2,000 characters')
    expect(long).not.toContain('x'.repeat(SHOWN_CHARS + 1))
  })
})

it('exports the text, the tool calls and the dates', () => {
  const text = transcriptOf(
    { title: 'My\nchat', createdAt: AT },
    [
      message('user', 'What is story 1?'),
      message('assistant', 'Looking.', { toolCalls: [call('a'), call('b')], metadata: usage() }),
      message('tool', '{"ok":true,"result":"a ``` in it"}', { toolCallId: 'a', metadata: { ms: 12 } }),
    ],
    new Map([['get_story', 'Look at a story']]),
    new Map(),
  )
  expect(text).toBe(
    [
      '# My chat',
      'Started 2026-12-31 10:20 UTC.',
      '## You, 2026-12-31 10:20 UTC',
      'What is story 1?',
      '## Assistant (opus), 2026-12-31 10:20 UTC',
      'Looking.',
      '**Tool: Look at a story**, 12 ms',
      'Input:',
      '```json\n{\n  "number": 1\n}\n```',
      'Result:',
      '````\na ``` in it\n````',
      '**Tool: Look at a story**',
      'Input:',
      '```json\n{\n  "number": 1\n}\n```',
      'No result.',
    ].join('\n\n') + '\n',
  )
  expect(['Über "Stories"?', '...'].map(fileName)).toEqual(['uber-stories.md', 'chat.md'])
})

it('counts picking the tools as a part of the answer', () => {
  const selection = { by: 'model', picked: [], total: 30, reason: '', ms: 400 }
  const picking = { ...selection, usage: { model: 'haiku', promptTokens: 700, completionTokens: 30, ms: 400 } }
  const answer = message('assistant', 'Yes', { metadata: { ...usage(), selection: picking } })
  expect(summariesOf([message('user', 'Hi'), answer])).toEqual([
    { models: ['opus', 'haiku'], promptTokens: 1700, completionTokens: 80, ms: 1300 },
  ])
})
