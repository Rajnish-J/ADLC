import { describe, expect, it } from 'vitest'
import { EmailDomainSchema, UpdateOrgMemberInputSchema, UpdateOrgSettingsInputSchema } from '@adlc/contracts'

describe('EmailDomainSchema', () => {
  it.each(['example.com', 'mail.example.co.uk', 'xn--bcher-kva.example', 'a-b.io'])('accepts %s', (domain) => {
    expect(EmailDomainSchema.parse(domain)).toBe(domain)
  })

  it.each(['', 'localhost', '@example.com', 'ada@example.com', '-a.com', 'a-.com', 'a..com', '10.0.0.1', '*.a.com'])(
    'refuses "%s"',
    (domain) => {
      expect(EmailDomainSchema.safeParse(domain).success).toBe(false)
    },
  )
})

describe('UpdateOrgSettingsInputSchema', () => {
  it('lowercases, sorts and deduplicates the domains', () => {
    const input = { name: ' Acme ', emailDomains: ['B.example', 'a.example', 'b.example '] }
    expect(UpdateOrgSettingsInputSchema.parse(input)).toEqual({
      name: 'Acme',
      emailDomains: ['a.example', 'b.example'],
    })
    expect(UpdateOrgSettingsInputSchema.parse({ emailDomains: [] })).toEqual({ emailDomains: [] })
  })

  it.each<[string, object]>([
    ['nothing to change', {}],
    ['an empty name', { name: ' ' }],
    ['too many domains', { emailDomains: Array.from({ length: 51 }, (_, i) => `d${i}.example`) }],
    ['another field', { name: 'Acme', slug: 'acme' }],
  ])('refuses %s', (_, input) => {
    expect(UpdateOrgSettingsInputSchema.safeParse(input).success).toBe(false)
  })
})

describe('UpdateOrgMemberInputSchema', () => {
  it('takes an org role only', () => {
    expect(UpdateOrgMemberInputSchema.parse({ orgRole: 'org_admin' })).toEqual({ orgRole: 'org_admin' })
    expect(UpdateOrgMemberInputSchema.safeParse({ orgRole: 'owner' }).success).toBe(false)
  })
})
