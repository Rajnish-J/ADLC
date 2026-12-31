import { beforeAll, describe, expect, it } from 'vitest'
import { changedTogether } from './history.js'
import { memoryStore, readFile } from './memoryStore.js'
import { aroundPlace, findCode } from './search.js'
import { SHOP } from './shop.js'
import type { CodeStore } from './store.js'

let shop: CodeStore
beforeAll(async () => {
  const read = await Promise.all(
    Object.entries(SHOP).map(async ([path, text]) => [path, await readFile(path, path, text)] as const),
  )
  const together = ['src/payments/service.ts', 'src/search/index.ts']
  shop = await memoryStore(new Map(read), changedTogether([together, together, together], new Set(Object.keys(SHOP))))
})

const find = (question: string, limit = 20) => findCode(shop, question, { limit, vector: null })

describe('finding code', () => {
  it('has the symbol that the question names first, with its place', async () => {
    const [first] = await find('retryLater')
    expect(first).toMatchObject({
      path: 'src/payments/service.ts',
      symbol: 'PaymentService.retryLater',
      kind: 'method',
      startLine: 11,
      endLine: 13,
      signature: expect.stringContaining('async retryLater(order: Order)'),
    })
    expect(first!.reasons.length).toBeGreaterThan(0)
  })

  it.each(['PaymentService.retryLater', 'PaymentService#retryLater', 'paymentservice.retrylater'])(
    'has the method first for %s, not its class',
    async (question) => {
      const [first] = await find(question)
      expect(first).toMatchObject({ symbol: 'PaymentService.retryLater', startLine: 11 })
    },
  )

  it('takes a single word for a name when there is one', async () => {
    expect((await find('charge'))[0]!.symbol).toBe('PaymentService.charge')
  })

  it('has one place for each other file, and none that is only related', async () => {
    const hits = await find('failed payments')
    const paths = hits.map(({ path }) => path)
    expect(new Set(paths).size).toBe(paths.length)
    expect(paths).toContain('docs/payments.md')
    expect(paths).not.toContain('src/search/index.ts')
  })

  it('keeps to the limit, and finds nothing for words that are nowhere', async () => {
    expect(await find('payments', 2)).toHaveLength(2)
    expect(await find('zebra')).toEqual([])
  })
})

describe('what is around a place', () => {
  const around = async (path: string, symbol: string | null = null) => {
    const found = await aroundPlace(shop, path, symbol)
    return found!.neighbours.map(({ kind, direction, path, symbol }) => `${kind} ${direction} ${path}#${symbol ?? ''}`)
  }

  it('has who calls a symbol, and what it calls', async () => {
    expect(await around('src/jobs/queue.ts', 'enqueue')).toContain(
      'calls in src/payments/service.ts#PaymentService.retryLater',
    )
    const retry = await around('src/payments/service.ts', 'PaymentService.retryLater')
    expect(retry).toContain('calls out src/jobs/queue.ts#enqueue')
    expect(retry.join()).not.toContain('payments/routes.ts')
  })

  it('has everything of a class when the class is asked for', async () => {
    const all = await around('src/payments/service.ts', 'PaymentService')
    expect(all).toContain('calls out src/jobs/queue.ts#enqueue')
    expect(all.join()).toContain('calls in src/payments/routes.ts#pay')
  })

  it('has the tests and the files that change together, also for one symbol', async () => {
    const found = await aroundPlace(shop, 'src/payments/service.ts', 'PaymentService.retryLater')
    const kinds = found!.neighbours.map(({ kind }) => kind)
    expect(kinds).toContain('tests')
    expect(found!.neighbours.find(({ kind }) => kind === 'changes_with')).toMatchObject({
      path: 'src/search/index.ts',
      times: 3,
      lines: null,
    })
  })

  it('names the lines of the other symbol', async () => {
    const { neighbours } = (await aroundPlace(shop, 'src/jobs/queue.ts', 'enqueue'))!
    expect(neighbours.find(({ kind }) => kind === 'calls')).toMatchObject({
      lines: { start: 11, end: 13 },
      of: 'enqueue',
    })
  })

  it('is null for a file that is not there, and empty for a symbol that is not', async () => {
    expect(await aroundPlace(shop, 'src/none.ts', null)).toBeNull()
    const kinds = (await aroundPlace(shop, 'src/payments/service.ts', 'none'))!.neighbours.map(({ kind }) => kind)
    expect(kinds.filter((kind) => kind !== 'tests' && kind !== 'changes_with')).toEqual([])
  })
})
