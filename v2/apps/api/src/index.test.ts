import { expect, it } from 'vitest'
import { serviceInfo } from './index.js'

it('uses both shared packages', () => {
  expect(serviceInfo).toEqual({ platform: 'ADLC', title: 'ADLC API' })
})
