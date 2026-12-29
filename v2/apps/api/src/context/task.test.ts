import { expect, it } from 'vitest'
import { understand } from './task.js'

it('has the words of a task without those that say nothing', () => {
  const { words, spelled } = understand('Retry failed payments\n\nWhen a payment fails, it should be tried again.')
  expect([...words.keys()]).toEqual(['retry', 'fail', 'payment', 'try'])
  expect(spelled.get('payment')).toBe('payments')
  expect(words.get('payment')!).toBeGreaterThan(words.get('retry')!)
})

it('knows names and paths', () => {
  const { names, paths } = understand(
    'Fix `charge` and `PaymentService.retry(order)`, then call sendMail() with MAX_RETRIES in ./src/mail.ts, not e.g. order',
  )
  expect(names).toEqual(new Set(['charge', 'retry', 'sendmail', 'max_retries', 'paymentservice']))
  expect(paths).toContain('src/mail.ts')
})

it('shows the part of a name that a word is from', () => {
  expect(understand('retryFailedPayments').spelled.get('payment')).toBe('payments')
})

it('has nothing for nothing', () => {
  expect(understand(' \n ').words.size).toBe(0)
})
