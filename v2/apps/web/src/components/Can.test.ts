import type { Actor, Target } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Can } from './Can.tsx'

const actor = (projectRole: Actor['projectRole']): Actor => ({ userId: 'me', orgRole: 'member', projectRole })
const button = createElement('button', null, 'Edit')

const render = (role: Actor['projectRole'], target?: Target, fallback?: string) =>
  renderToStaticMarkup(
    createElement(Can, { actor: actor(role), permission: 'story.edit', target, fallback, children: button }),
  )

it('shows a control the person may use', () => {
  expect(render('lead')).toBe('<button>Edit</button>')
  expect(render('developer', { ownerId: 'me' })).toBe('<button>Edit</button>')
})

it('hides one they may not use, or shows the fallback', () => {
  expect(render('viewer', { ownerId: 'me' })).toBe('')
  expect(render('developer', { ownerId: 'someone else' })).toBe('')
  expect(render(null)).toBe('')
  expect(render('viewer', undefined, 'Read only')).toBe('Read only')
})
