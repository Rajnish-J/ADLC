import { describe, expect, it } from 'vitest'
import { partsOf, stemOf, vectorOf, wordsOf } from './words.js'

describe('the parts of a name', () => {
  it.each([
    ['retryFailedPayment', 'retry Failed Payment'],
    ['HTTPServer', 'HTTP Server'],
    ['user_ids', 'user ids'],
    ['MAX_RETRIES', 'MAX RETRIES'],
    ['sha256Hex', 'sha 256 Hex'],
    ['größeÄndern', 'größe Ändern'],
    ['$', ''],
  ])('%s', (name, parts) => {
    expect(partsOf(name).join(' ')).toBe(parts)
  })
})

describe('the stem of a word', () => {
  it.each([
    ['payment', 'payments'],
    ['fail', 'failed', 'fails', 'failing'],
    ['cache', 'caches', 'cached', 'caching'],
    ['retry', 'retries', 'retried', 'retrying'],
    ['stop', 'stops', 'stopped', 'stopping'],
    ['class', 'classes'],
    ['branch', 'branches'],
    ['call', 'calls', 'called', 'calling'],
  ])('is the same for %s and its other forms', (...forms) => {
    expect(new Set(forms.map(stemOf)).size).toBe(1)
  })

  it('leaves alone what only looks like an ending', () => {
    expect(['status', 'need', 'string', 'bed', 'process', 'this', 'sha256'].map(stemOf)).toEqual([
      'status',
      'need',
      'string',
      'bed',
      'process',
      'this',
      'sha256',
    ])
  })
})

it('finds a question in code that says it as one name', () => {
  const code = new Set(wordsOf('await this.retryFailedPayment(order)'))
  expect(wordsOf('Retry failed payments').every((word) => code.has(word))).toBe(true)
  expect(code).toContain('retryfailedpayment')
})

describe('the vector of a piece', () => {
  it('has each word with its places, and names with more weight', () => {
    expect(vectorOf('charge the order, then charge', ['charge'])).toBe("'charg':1A,2,6 'the':3 'order':4 'then':5")
  })

  it('has nothing that would have to be escaped', () => {
    expect(vectorOf(`it's a "quoted\\path" 'x':1`, [])).toMatch(/^('[\p{L}\p{N}_$]+':\d+(,\d+)* ?)*$/u)
  })

  it('stays within what Postgres takes, also for data in one line', () => {
    const line = Array.from({ length: 100_000 }, (_, i) => `word${i}`).join(',')
    expect(vectorOf(line, []).split(' ').length).toBeLessThanOrEqual(5_000)
    expect(vectorOf('a1 '.repeat(5_000), []).split(',').length).toBeLessThanOrEqual(255)
    expect(vectorOf('x'.repeat(5_000), [])).toBe('')
  })
})
