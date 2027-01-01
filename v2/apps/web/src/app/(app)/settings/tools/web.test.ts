import type { WebAccess } from '@adlc/contracts'
import { expect, it } from 'vitest'
import { toWebChange, webValuesOf } from './web.ts'

const none: WebAccess = { enabled: true, allowedDomains: [], searchProvider: null, canStoreKey: true }
const some: WebAccess = { ...none, allowedDomains: ['a.com', 'b.org'], searchProvider: 'brave' }

it('sends only what changed', () => {
  expect(toWebChange(webValuesOf(some), some).input).toEqual({})
  const domains = 'B.org, c.dev\n\nc.dev'
  expect(toWebChange({ ...webValuesOf(some), domains }, some).input).toEqual({ allowedDomains: ['b.org', 'c.dev'] })
})

it('asks for a key with a new provider, and keeps the stored one otherwise', () => {
  const values = webValuesOf(some)
  expect(values.key).toBe('')
  expect(toWebChange({ ...values, search: 'tavily' }, some).errors).toHaveProperty('key')
  expect(toWebChange({ ...values, search: 'tavily', key: ' k ' }, some).input).toEqual({
    search: { provider: 'tavily', key: 'k' },
  })
  expect(toWebChange({ ...values, key: 'new' }, some).input).toEqual({ search: { provider: 'brave', key: 'new' } })
  expect(toWebChange({ ...values, search: 'none' }, some).input).toEqual({ search: null })
})

it('says which field is wrong', () => {
  const values = { domains: 'https://a.com/x', search: 'brave', key: 'two words' } as const
  expect(Object.keys(toWebChange(values, none).errors!)).toEqual(['domains', 'key'])
})
