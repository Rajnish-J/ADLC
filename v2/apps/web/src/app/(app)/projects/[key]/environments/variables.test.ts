import type { Actor, StoredVariable } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { parseEnvText } from './envText.ts'
import { ImportPreview } from './ImportForm.tsx'
import { toInput } from './VariableForm.tsx'
import { VariablesPart } from './VariablesPart.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const SECRET = 'blue-horse-battery'
const AT = '2026-12-31T10:00:00.000Z'
const secret: StoredVariable = { name: 'SHOP_KEY', isSecret: true, value: null, valueChangedAt: AT }
const plain: StoredVariable = { name: 'API_URL', isSecret: false, value: 'https://a.example', valueChangedAt: AT }
const actor = (projectRole: Actor['projectRole']): Actor => ({ userId: 'me', orgRole: 'member', projectRole })
const part = (role: Actor['projectRole'], more = {}) =>
  renderToStaticMarkup(
    createElement(VariablesPart, {
      projectKey: 'DEMO',
      actor: actor(role),
      stored: { variables: [plain, secret], canStore: true, lostAccess: [], ...more },
    }),
  )

it('offers changes to leads only', () => {
  expect(part('lead')).toContain('Change SHOP_KEY')
  expect(part('lead')).toContain('Import .env text')
  for (const role of ['developer', 'viewer'] as const) {
    expect(part(role)).toContain('SHOP_KEY')
    expect(part(role)).not.toContain('<button')
  }
})

it('says whose values should be changed, and when nothing can be stored', () => {
  expect(part('lead', { lostAccess: [{ person: 'Devi', names: ['SHOP_KEY'] }] })).toContain('Change these values')
  const without = part('lead', { canStore: false })
  expect(without).toContain('REPO_CREDENTIAL_KEY')
  expect(without).not.toContain('Add value')
})

it('sends only what is different', () => {
  const values = { name: 'SHOP_KEY', value: '', isSecret: true }
  expect(toInput(values, secret)).toEqual({ input: {} })
  expect(toInput({ ...values, value: 'new ' }, secret)).toEqual({ input: { value: 'new ', isSecret: true } })
  expect(toInput({ ...values, isSecret: false }, secret).errors).toHaveProperty('value')
  expect(toInput({ name: 'API_URL', value: plain.value!, isSecret: true }, plain)).toEqual({
    input: { isSecret: true },
  })
  expect(toInput({ name: 'API_URL', value: '', isSecret: false }, plain).errors).toHaveProperty('value')
  expect(toInput({ name: '1A', value: '', isSecret: true }).errors).toEqual({
    name: expect.any(String),
    value: expect.any(String),
  })
})

it('shows what an import would do, and no value of a secret', () => {
  const read = parseEnvText(`SHOP_KEY=${SECRET}\nAPI_URL=https://b.example\nNEW=1\nNEW=2\nbroken`)
  const html = renderToStaticMarkup(
    createElement(ImportPreview, {
      ...{ read, variables: [plain, secret], plain: new Set(['API_URL']), onSecret: () => {} },
    }),
  )
  expect(html).toContain('1 value is new, 2 stored values are replaced, 1 line is left out')
  expect(html).toContain('NEW is there more than once')
  expect(html).toContain('https://b.example')
  expect(html).not.toContain(SECRET)
})
