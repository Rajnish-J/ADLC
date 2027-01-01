// A small MCP server that is a command, for the tests. It writes down how it was started.
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { McpServer } from '@adlc/contracts'
import type { TempFolder } from './folder.js'

const SOURCE = `
const { appendFileSync } = require('node:fs')
const { createInterface } = require('node:readline')
const { spawn } = require('node:child_process')
const [how] = process.argv.slice(2)
appendFileSync('started.jsonl', JSON.stringify({ pid: process.pid, cwd: process.cwd(), args: process.argv.slice(2), env: process.env }) + '\\n')
if (how === 'fail') { console.error('Bad token ' + process.env.MADE_UP_TOKEN); process.exit(1) }
if (how === 'child') {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
  appendFileSync('child.txt', String(child.pid))
}
const send = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, result }) + '\\n')
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined || how === 'hang') return
  if (method === 'initialize') {
    send(id, { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'local', version: '1' } })
  } else if (method === 'tools/list') {
    send(id, { tools: [{ name: 'say', description: 'Says it again.', inputSchema: { type: 'object' } }] })
  } else if (params.name === 'end') process.exit(0)
  else send(id, { content: [{ type: 'text', text: JSON.stringify(params.arguments) }] })
})
`

export interface Start {
  pid: number
  cwd: string
  args: string[]
  env: Record<string, string>
}

export async function stdioServer(folder: TempFolder) {
  await folder.write('server.cjs', SOURCE)
  const file = join(folder.root, 'server.cjs')
  return {
    definition: (more: Partial<McpServer> = {}, ...args: string[]): McpServer => ({
      id: '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a700901',
      name: 'Local',
      transport: 'stdio',
      url: null,
      credentialHeaders: [],
      command: process.execPath,
      args: [file, ...args],
      envNames: [],
      enabled: true,
      tools: [],
      lastTest: null,
      createdAt: '2026-12-31T10:00:00.000Z',
      updatedAt: '2026-12-31T10:00:00.000Z',
      ...more,
    }),
    /** Every time it was started. */
    starts: (): Start[] => {
      const path = folder.at('started.jsonl')
      if (!existsSync(path)) return []
      return readFileSync(path, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line) as Start)
    },
  }
}
