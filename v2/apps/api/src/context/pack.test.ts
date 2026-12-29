import { estimateTokens, renderContext } from '@adlc/core'
import type { CodePiece, ContextPurpose } from '@adlc/contracts'
import { beforeAll, describe, expect, it } from 'vitest'
import { changedTogether } from './history.js'
import { memoryStore, readFile } from './memoryStore.js'
import { pack } from './pack.js'
import { rankFiles } from './rank.js'
import { SHOP } from './shop.js'
import type { CodeStore } from './store.js'
import { understand } from './task.js'

async function storeOf(files: Record<string, string>, commits: string[][] = []): Promise<CodeStore> {
  const read = await Promise.all(
    Object.entries(files).map(async ([path, text]) => [path, await readFile(path, path, text)] as const),
  )
  return memoryStore(new Map(read), changedTogether(commits, new Set(Object.keys(files))))
}

let shop: CodeStore
beforeAll(async () => {
  const together = ['src/payments/service.ts', 'src/search/index.ts']
  shop = await storeOf(SHOP, [together, together, together])
})

type Options = Partial<Parameters<typeof pack>[3]>
async function packageFor(task: string, options: Options = {}, store = shop) {
  const { purpose = 'implement', budget = 8_000, changed = [] } = options
  const words = understand(task)
  const ranking = await rankFiles(store, words, { purpose, changed })
  return pack(store, ranking, words, { ...options, purpose, budget })
}
const code = ({ pieces }: Awaited<ReturnType<typeof packageFor>>) =>
  pieces.filter((piece): piece is CodePiece => piece.type === 'code')
const places = (packed: Awaited<ReturnType<typeof packageFor>>) =>
  code(packed).map(({ path, symbol }) => `${path}${symbol ? `#${symbol}` : ''}`)

const TASK = 'Retry failed payments'

describe('a package for a task', () => {
  it('starts with the code that the task is about', async () => {
    const packed = await packageFor(TASK)
    const [first] = code(packed)
    expect(first).toMatchObject({ path: 'src/payments/service.ts', group: 'change', score: 1, certainty: 'certain' })
    expect(first!.reasons[0]).toMatch(/^matches "/)
    expect(places(packed)).toContain('src/payments/service.ts#PaymentService.retryLater')
    expect(places(packed)).not.toContain('src/mail/newsletter.ts#sendNewsletter')
  })

  it('has what is related with it, and says how', async () => {
    const all = code(await packageFor(TASK))
    const reasons = (path: string) => all.filter((piece) => piece.path === path).flatMap((piece) => piece.reasons)
    expect(reasons('src/jobs/queue.ts')).toContain('called by PaymentService.retryLater in payments/service.ts')
    expect(reasons('src/search/index.ts')).toContain('changed together with payments/service.ts in 3 commits')
    expect(reasons('src/payments/service.test.ts').join()).toMatch(/tests payments\/service.ts|calls PaymentService/)
    expect(all.find(({ path }) => path === 'src/payments/service.test.ts')!.group).toBe('tests')
  })

  it('has the right text for each place, and no line twice', async () => {
    const packed = await packageFor(TASK)
    const seen = new Set<string>()
    packed.pieces.forEach((piece, i) => {
      if (piece.type !== 'code') return
      const lines = SHOP[piece.path]!.split('\n').slice(piece.startLine - 1, piece.endLine)
      if (!piece.signatureOnly) expect(packed.texts[i]).toBe(lines.join('\n'))
      for (let line = piece.startLine; line <= piece.endLine; line++) {
        const key = `${piece.path}:${line}`
        expect(seen.has(key)).toBe(false)
        seen.add(key)
      }
    })
  })

  it('is the same every time', async () => {
    expect(await packageFor(TASK)).toEqual(
      await packageFor(
        TASK,
        {},
        await storeOf(SHOP, Array(3).fill(['src/payments/service.ts', 'src/search/index.ts'])),
      ),
    )
  })

  it.each(['newsletter', '`sendNewsletter()` is slow', 'Look at src/mail/newsletter.ts', 'sendNewsletter breaks'])(
    'has what the task names: %s',
    async (name) => {
      const packed = await packageFor(`${TASK}. ${name}`, { budget: 1_000 })
      expect(places(packed)).toContain('src/mail/newsletter.ts#sendNewsletter')
    },
  )

  it('is empty when nothing matches', async () => {
    const packed = await packageFor('zzz')
    expect(packed.pieces).toEqual([])
    expect((await packageFor('', {}, await storeOf({}))).pieces).toEqual([])
  })
})

describe('the budget', () => {
  const files = Object.fromEntries(
    Array.from({ length: 60 }, (_, i) => [
      `src/payment${i}.ts`,
      `export function payment${i}() {\n${'  retry(payment)\n'.repeat(i * 4)}}\n`,
    ]),
  )
  let many: CodeStore
  beforeAll(async () => {
    many = await storeOf(files)
  })

  it.each<[ContextPurpose, number]>([
    ['plan', 1_000],
    ['implement', 1_000],
    ['implement', 4_000],
    ['review', 32_000],
  ])('of a package to %s is never exceeded with %i tokens', async (purpose, budget) => {
    const packed = await packageFor('Retry payment', { purpose, budget }, many)
    const text = renderContext({
      title: 'DEMO-1',
      budget,
      branch: 'main',
      commitSha: 'a'.repeat(40),
      byMeaning: false,
      leftOut: packed.leftOut.count,
      pieces: packed.pieces.map((piece, i) => {
        const isCode = piece.type === 'code'
        return {
          ...piece,
          place: isCode ? piece : null,
          name: isCode ? piece.symbol : piece.title,
          text: packed.texts[i]!,
          signatureOnly: isCode && piece.signatureOnly,
        }
      }),
    })
    expect(packed.tokens).toBeLessThanOrEqual(budget)
    expect(estimateTokens(text)).toBeLessThanOrEqual(packed.tokens)
    expect(packed.pieces.length).toBeGreaterThan(3)
  })

  it('gives many signatures and some code, and says what was left out', async () => {
    const packed = await packageFor('Retry payment', { budget: 1_200 }, many)
    expect(new Set(code(packed).map(({ signatureOnly }) => signatureOnly))).toEqual(new Set([true, false]))
    expect(packed.leftOut.count).toBeGreaterThan(20)
    expect(packed.leftOut.places).toHaveLength(20)
  })

  it('gives a part of a place that is too long', async () => {
    const long = `export function payment() {\n${'  step(one)\n'.repeat(400)}  retryFailed(payment)\n${'  step(two)\n'.repeat(400)}}\n`
    const packed = await packageFor('Retry failed payment', { budget: 4_000 }, await storeOf({ 'a.ts': long }))
    const [piece] = code(packed)
    expect(piece).toMatchObject({ symbol: 'payment', signatureOnly: false })
    expect(packed.texts[0]).toContain('retryFailed(payment)')
    expect(piece!.endLine - piece!.startLine).toBeLessThan(300)
  })
})

describe('a review', () => {
  it('starts with the changed files, and has what uses them', async () => {
    const packed = await packageFor(TASK, { purpose: 'review', changed: ['src/jobs/queue.ts', 'gone.ts'] })
    const [first] = code(packed)
    expect(first).toMatchObject({
      path: 'src/jobs/queue.ts',
      group: 'change',
      reasons: ['changed in this work', expect.any(String)],
    })
    expect(
      code(packed)
        .filter(({ group }) => group === 'change')
        .every(({ path }) => path === 'src/jobs/queue.ts'),
    ).toBe(true)
    expect(places(packed)).toContain('src/payments/service.ts#PaymentService.retryLater')
  })
})

describe('what people decided', () => {
  it('has pinned places first, also when nothing leads to them', async () => {
    const choices = [{ path: 'src/mail/newsletter.ts', symbol: 'sendNewsletter', choice: 'pin' as const }]
    const packed = await packageFor(TASK, { choices, budget: 1_000 })
    const piece = code(packed).find(({ path }) => path === 'src/mail/newsletter.ts')
    expect(piece).toMatchObject({ pinned: true, signatureOnly: false, reasons: ['pinned for this story'] })
  })

  it('leaves out removed places', async () => {
    const all = places(await packageFor(TASK))
    const method = 'src/payments/service.ts#PaymentService.retryLater'
    expect(all).toContain(method)
    const choice = 'remove' as const
    const [path, symbol] = method.split('#') as [string, string]
    expect(places(await packageFor(TASK, { choices: [{ path, symbol, choice }] }))).not.toContain(method)
    const without = places(await packageFor(TASK, { choices: [{ path, symbol: '', choice }] }))
    expect(without.filter((place) => place.startsWith(path))).toEqual([])
  })

  it('always has pinned memory, and other memory only when there is room', async () => {
    const item = (id: string, length: number, pinned: boolean) => ({
      id,
      title: id,
      content: 'x'.repeat(length),
      pinned,
    })
    const memory = [item('rule', 900, true), item('note', 30, false), item('long', 3_000, false)]
    const packed = await packageFor(TASK, { memory, budget: 1_000 })
    const titles = packed.pieces.flatMap((piece) => (piece.type === 'memory' ? [piece.title] : []))
    expect(titles).toEqual(['rule'])
    const larger = await packageFor(TASK, { memory })
    expect(larger.pieces.flatMap((piece) => (piece.type === 'memory' ? [piece.title] : []))).toEqual(['rule', 'note'])
    expect((await packageFor(TASK, { memory: [item('huge', 9_000, true)], budget: 1_000 })).leftOut.places).toContain(
      'huge',
    )
  })
})
