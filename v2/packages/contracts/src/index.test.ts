import { expect, it } from 'vitest'
import { API_TITLE } from '@adlc/contracts'

it('builds on @adlc/core', () => {
  expect(API_TITLE).toBe('ADLC API')
})
