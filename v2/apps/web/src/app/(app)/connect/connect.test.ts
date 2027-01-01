import type { ComputerRequest } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { AllowComputer } from './AllowComputer.tsx'

it('names the computer and the account before anything happens', () => {
  const key = 'a'.repeat(43)
  const request: ComputerRequest = { name: '<b>LAPTOP</b>', challenge: key, state: key, editor: 'vscode' }
  const person = { name: 'Ada', email: 'ada@example.com' }
  const shown = renderToStaticMarkup(createElement(AllowComputer, { request, here: '/connect', person }))
  expect(shown).toContain('Sign in VS Code on &lt;b&gt;LAPTOP&lt;/b&gt;?')
  expect(shown).toContain('ada@example.com')
  expect(shown).toContain('Yes, sign in')
  expect(shown).not.toContain('vscode://')
})
