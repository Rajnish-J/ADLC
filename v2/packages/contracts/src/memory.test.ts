import { describe, expect, it } from 'vitest'
import {
  CreateMemoryInputSchema,
  DecideMemoryInputSchema,
  EMBEDDING_DIMENSIONS,
  FileRefSchema,
  MAX_MEMORY_FILE_REFS,
  MAX_MEMORY_TAGS,
  MEMORY_KINDS,
  MEMORY_SCOPES,
  MEMORY_SOURCES,
  MEMORY_STATUSES,
  MemoryItemSchema,
  MemoryListQuerySchema,
  MemorySearchQuerySchema,
  PlatformEventSchema,
  MemorySearchInputSchema,
  MemorySearchResultSchema,
  UpdateMemoryInputSchema,
} from '@adlc/contracts'

const storyId = '0b1c5a0e-3f5e-4c1a-9d1e-6a2b7c8d9e0f'

describe('value lists', () => {
  it('hold the agreed values', () => {
    expect(MEMORY_SCOPES).toEqual(['story', 'project'])
    expect(MEMORY_KINDS).toEqual(['note', 'decision', 'convention', 'learning', 'summary'])
    expect(MEMORY_STATUSES).toEqual(['proposed', 'accepted', 'rejected', 'archived'])
    expect(MEMORY_SOURCES).toEqual(['manual', 'run', 'story_done', 'promotion', 'profile', 'debug'])
  })

  it('fix the embedding size the database column has', () => {
    expect(EMBEDDING_DIMENSIONS).toBe(1536)
  })
})

it('DecideMemoryInputSchema needs a yes or no, and takes a comment', () => {
  expect(DecideMemoryInputSchema.parse({ accepted: false, comment: ' Outdated ' })).toEqual({
    accepted: false,
    comment: 'Outdated',
  })
  expect(DecideMemoryInputSchema.parse({ accepted: true })).toEqual({ accepted: true })
  for (const input of [
    {},
    { accepted: 'yes' },
    { accepted: true, comment: 'x'.repeat(2_001) },
    { accepted: true, status: 'accepted' },
  ]) {
    expect(DecideMemoryInputSchema.safeParse(input).success).toBe(false)
  }
})

describe('CreateMemoryInputSchema', () => {
  it('needs only a title, and makes a project note', () => {
    expect(CreateMemoryInputSchema.parse({ title: '  Use pnpm  ' })).toEqual({
      scope: 'project',
      kind: 'note',
      title: 'Use pnpm',
      content: '',
      tags: [],
      fileRefs: [],
      pinned: false,
    })
  })

  it('needs the story of a story item', () => {
    expect(CreateMemoryInputSchema.safeParse({ title: 'A', scope: 'story' }).success).toBe(false)
    expect(CreateMemoryInputSchema.parse({ title: 'A', scope: 'story', storyId })).toMatchObject({ storyId })
  })

  it('pins only project items', () => {
    expect(CreateMemoryInputSchema.safeParse({ title: 'A', scope: 'story', storyId, pinned: true }).success).toBe(false)
    expect(CreateMemoryInputSchema.parse({ title: 'A', pinned: true }).pinned).toBe(true)
  })

  it('lowercases tags and limits them', () => {
    expect(CreateMemoryInputSchema.parse({ title: 'A', tags: [' API '] }).tags).toEqual(['api'])
    const tags = Array.from({ length: MAX_MEMORY_TAGS + 1 }, (_, i) => `t${i}`)
    expect(CreateMemoryInputSchema.safeParse({ title: 'A', tags }).success).toBe(false)
  })

  it('refuses an empty title, too many file references and unknown fields', () => {
    expect(CreateMemoryInputSchema.safeParse({ title: '   ' }).success).toBe(false)
    const fileRefs = Array.from({ length: MAX_MEMORY_FILE_REFS + 1 }, (_, i) => ({ path: `f${i}.ts` }))
    expect(CreateMemoryInputSchema.safeParse({ title: 'A', fileRefs }).success).toBe(false)
    expect(CreateMemoryInputSchema.safeParse({ title: 'A', status: 'accepted' }).success).toBe(false)
  })
})

describe('UpdateMemoryInputSchema', () => {
  it('changes only the fields given', () => {
    expect(UpdateMemoryInputSchema.parse({ kind: 'decision' })).toEqual({ kind: 'decision' })
    expect(UpdateMemoryInputSchema.safeParse({ scope: 'story' }).success).toBe(false)
  })
})

describe('FileRefSchema', () => {
  it('accepts a path with an ordered line range', () => {
    expect(FileRefSchema.parse({ path: 'src/a.ts', startLine: 3, endLine: 9 })).toEqual({
      path: 'src/a.ts',
      startLine: 3,
      endLine: 9,
    })
    expect(FileRefSchema.safeParse({ path: 'src/a.ts', startLine: 9, endLine: 3 }).success).toBe(false)
    expect(FileRefSchema.safeParse({ path: '' }).success).toBe(false)
  })
})

describe('MemoryItemSchema', () => {
  it('never carries the vector or the search terms', () => {
    const now = new Date().toISOString()
    const item = MemoryItemSchema.parse({
      id: storyId,
      projectId: storyId,
      scope: 'project',
      storyId: null,
      kind: 'note',
      status: 'accepted',
      title: 'A',
      content: '',
      tags: [],
      pinned: false,
      fileRefs: [],
      source: 'manual',
      sourceRef: null,
      promotedFromId: null,
      runId: null,
      createdById: null,
      decidedById: null,
      decidedAt: null,
      decisionComment: null,
      embedding: [0.1, 0.2],
      embeddingHash: 'abc',
      search: "'a':1",
      embeddingModel: 'text-embedding-3-small',
      embeddedAt: now,
      createdAt: now,
      updatedAt: now,
    })
    expect(item).not.toHaveProperty('embedding')
    expect(item).not.toHaveProperty('embeddingHash')
    expect(item).not.toHaveProperty('search')
    expect(item.embeddingModel).toBe('text-embedding-3-small')
  })
})

describe('search', () => {
  it('asks for 20 results unless told otherwise, and at most 50', () => {
    expect(MemorySearchInputSchema.parse({ q: ' money ' })).toEqual({ q: 'money', limit: 20 })
    expect(MemorySearchInputSchema.safeParse({ q: 'money', limit: 51 }).success).toBe(false)
    expect(MemorySearchInputSchema.safeParse({ q: ' ' }).success).toBe(false)
  })

  it('gives every result a score and how it was found', () => {
    const { shape } = MemorySearchResultSchema
    expect(shape.match.options).toEqual(['semantic', 'keyword', 'both'])
    expect(shape.score.safeParse(1.5).success).toBe(false)
  })
})

describe('queries of the routes', () => {
  it('turns the limit of a query string into a number', () => {
    expect(MemorySearchQuerySchema.parse({ q: 'money', limit: '5' })).toEqual({ q: 'money', limit: 5 })
    expect(MemorySearchQuerySchema.parse({ q: 'money' }).limit).toBe(20)
    expect(MemorySearchQuerySchema.safeParse({ q: 'money', limit: '51' }).success).toBe(false)
  })

  it('refuses an unknown filter of the list', () => {
    expect(MemoryListQuerySchema.parse({ scope: 'story' })).toEqual({ scope: 'story' })
    expect(MemoryListQuerySchema.safeParse({ q: 'money' }).success).toBe(false)
  })
})

it('knows the memory event', () => {
  const id = '00000000-0000-4000-8000-000000000000'
  const event = {
    type: 'memory.changed',
    projectKey: 'DEMO',
    memoryId: id,
    storyNumber: null,
    action: 'created',
    actorId: null,
  }
  expect(PlatformEventSchema.parse(event)).toEqual(event)
  expect(PlatformEventSchema.safeParse({ ...event, memoryId: 'x' }).success).toBe(false)
})
