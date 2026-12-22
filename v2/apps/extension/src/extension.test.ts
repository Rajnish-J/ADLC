import { expect, it } from 'vitest'
import { activate, deactivate } from './extension.js'

it('activates and deactivates', () => {
  expect(activate()).toEqual({ platform: 'ADLC' })
  expect(() => deactivate()).not.toThrow()
})
