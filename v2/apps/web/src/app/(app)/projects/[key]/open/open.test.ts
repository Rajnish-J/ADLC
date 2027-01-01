import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { OpenHelp, OpenInVsCode } from './OpenInVsCode.tsx'

it('has a button, and says how to get VS Code and the extension', () => {
  const target = { project: 'DEMO', story: 42 }
  expect(renderToStaticMarkup(createElement(OpenInVsCode, { target }))).toContain('Open in VS Code')
  const help = renderToStaticMarkup(createElement(OpenHelp, { target, action: 'Try again' }))
  for (const text of ['Try again', 'Copy link', 'https://code.visualstudio.com/download', '.vsix']) {
    expect(help).toContain(text)
  }
})
