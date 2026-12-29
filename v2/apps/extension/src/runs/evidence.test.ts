import type { EvidenceItem } from '@adlc/contracts'
import { afterEach, beforeEach, expect, it } from 'vitest'
import list from '../../../../tests/redaction-cases.json' with { type: 'json' }
import { listen, TOKEN } from '../testing/platform.js'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { PlatformClient } from '../platform/client.js'
import { envValues, readyToSend, secretValuesIn } from './evidence.js'

const command = (values: object = {}) =>
  ({
    id: '0e9d4c1b-6a52-4f39-8b1d-7c3e5a9f2d33',
    at: '2026-12-22T09:00:00.000Z',
    type: 'command.finished',
    exitCode: 0,
    ...values,
  }) as EvidenceItem

let folder: TempFolder
beforeEach(async () => {
  folder = await tempFolder()
})
afterEach(() => folder.remove())

// The API is tested with the same list: apps/api/src/runs/evidence.test.ts.
it.each(list.cases)('takes $name out before sending', ({ text, expected }) => {
  const content = [text].flat().join('')
  expect(readyToSend([command({ content, command: content })], [])).toEqual([
    command({ content: expected, command: expected }),
  ])
})

it('does not send what is not text, or came from a file with secrets', () => {
  for (const content of list.unreadable) {
    expect(readyToSend([command({ content })], [])).toEqual([command({ contentWithheld: true })])
  }
  const [read] = readyToSend([command({ command: 'cat app/.env', content: 'X=1' })], [])
  expect(read).toEqual(command({ command: 'cat app/.env', contentWithheld: true }))
})

it('reads the values of a .env file', () => {
  const text = [
    '# A=comment',
    'PLAIN=one two # why',
    'export NAMED = three',
    "SINGLE='four # five'",
    'DOUBLE="six\\nseven"',
    'LINES="eight',
    'nine"',
    'EMPTY=',
    'LAST=ten=',
  ].join('\r\n')
  expect(envValues(text)).toEqual([
    'one two',
    'three',
    'four # five',
    'six\\nseven',
    'six\nseven',
    'eight\r\nnine',
    'ten=',
  ])
})

it('takes out the values of the .env files of the folder, which have no known shape', async () => {
  await folder.write('.env', 'GREETING=correct-horse\nPORT=3000')
  await folder.write('v2/apps/api/.env.local', 'OTHER="battery staple"')
  await folder.write('.env.example', 'SHOWN=example-value')
  await folder.write('node_modules/x/.env', 'FOREIGN=foreign-value')
  const values = await secretValuesIn(folder.root)
  expect(values.sort()).toEqual(['3000', 'battery staple', 'correct-horse'])

  const content = 'correct-horse, battery staple, example-value, foreign-value on 3000'
  const [item] = readyToSend([command({ content })], values)
  expect(item).toMatchObject({ content: '***, ***, example-value, foreign-value on 3000' })
  expect(await secretValuesIn(folder.at('gone'))).toEqual([])
})

it('sends a batch to the run', async () => {
  const sent: unknown[] = []
  const server = await listen((request, response) => {
    let body = ''
    request.on('data', (chunk) => (body += chunk))
    request.on('end', () => {
      sent.push(request.method, request.url, JSON.parse(body))
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"added":1}')
    })
  })
  const batch = { clientId: 'window-1234', items: [command()] }
  expect(await new PlatformClient(server.url, TOKEN).sendEvidence('DEMO', 'run-1', batch)).toEqual({ added: 1 })
  expect(sent).toEqual(['POST', '/api/v1/projects/DEMO/runs/run-1/evidence', batch])
  await server.close()
})
