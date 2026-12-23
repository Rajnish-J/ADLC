import { expect, it } from 'vitest'
import { PLATFORM_NAME } from '@adlc/core'

it('resolves through its package export', () => {
  expect(PLATFORM_NAME).toBe('ADLC')
})
