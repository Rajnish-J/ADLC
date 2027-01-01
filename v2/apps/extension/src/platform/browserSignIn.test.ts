import { createHash } from 'node:crypto'
import { ComputerRequestSchema } from '@adlc/contracts'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { BrowserSignIn, computerName, WAIT_MS } from './browserSignIn.js'

const WEB = 'https://adlc.example.com'
const FROM = { name: 'PC', editor: 'vscode', window: '3' }
const CODE = 'k'.repeat(43)
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

function asked(browser: BrowserSignIn) {
  const { page, answer } = browser.ask(WEB, FROM)!
  return { page, answer, request: ComputerRequestSchema.parse(Object.fromEntries(new URL(page).searchParams)) }
}

it('asks the web app without showing its secret, and sends the secret with the code', async () => {
  const browser = new BrowserSignIn()
  const { page, answer, request } = asked(browser)
  expect(request).toMatchObject(FROM)
  expect(browser.arrive(request.state, CODE)).toBe(true)
  const got = await answer
  if (!('proof' in got)) throw new Error('No proof')
  expect(got.proof.code).toBe(CODE)
  expect(createHash('sha256').update(got.proof.verifier).digest('base64url')).toBe(request.challenge)
  expect(page).not.toContain(got.proof.verifier)
})

it('takes a code once, and only for its own request', () => {
  const [mine, other] = [new BrowserSignIn(), new BrowserSignIn()]
  const { request } = asked(mine)
  asked(other)
  expect(other.arrive(request.state, CODE)).toBe(false)
  for (const [state, code] of [
    [null, CODE],
    [request.state, null],
    ['x'.repeat(43), CODE],
  ] as const) {
    expect(mine.arrive(state, code)).toBe(false)
  }
  expect(mine.arrive(request.state, CODE)).toBe(true)
  expect(mine.arrive(request.state, CODE)).toBe(false)
  expect(new BrowserSignIn().arrive(request.state, CODE)).toBe(false)
})

it('waits for the last request, and not for ever', async () => {
  const browser = new BrowserSignIn()
  const first = asked(browser)
  const second = asked(browser)
  expect(await first.answer).toEqual({ ended: 'replaced' })
  expect(browser.arrive(first.request.state, CODE)).toBe(false)
  await vi.advanceTimersByTimeAsync(WAIT_MS)
  expect(await second.answer).toEqual({ ended: 'too_late' })
  const third = asked(browser)
  browser.cancel()
  expect(await third.answer).toEqual({ ended: 'cancelled' })
  expect(browser.arrive(third.request.state, CODE)).toBe(false)
})

it('does not ask when links cannot come back to the editor', () => {
  expect(new BrowserSignIn().ask(WEB, { ...FROM, editor: 'https' })).toBeNull()
})

it.each([
  ['LAPTOP-4F', 'LAPTOP-4F'],
  ["Zoë's MacBook", "Zoë's MacBook"],
  ['開発機', '開発機'],
  [' a&b=c#d%e\u202e ', 'abcde'],
  ['', 'This computer'],
  ['x'.repeat(200), 'x'.repeat(80)],
])('calls the computer %j %j', (name, shown) => {
  expect(computerName(name)).toBe(shown)
})
