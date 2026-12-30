import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Computer, freePortAfter, isAnswering, isPortFree, type AskSystem } from './computer.js'

// Windows starts a PowerShell for each question.
vi.setConfig({ testTimeout: 60_000 })

const closers: (() => unknown)[] = []
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
})

async function listening(): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  closers.push(() => new Promise((done) => server.close(done)))
  return (server.address() as AddressInfo).port
}

function sleeper() {
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' })
  const ended = new Promise((done) => child.once('exit', done))
  const stop = () => {
    child.kill()
    return ended
  }
  closers.push(stop)
  return { pid: child.pid!, stop }
}

describe('this computer', () => {
  const computer = new Computer()

  it('tells a process by its number and its start, and not when it is gone', async () => {
    const own = await computer.startOf(process.pid)
    expect(own).toBeTruthy()
    expect(await computer.startOf(process.pid)).toBe(own)
    const child = sleeper()
    expect(await computer.startOf(child.pid)).toBeTruthy()
    expect(await computer.isBelow(child.pid, process.pid)).toBe(true)
    expect(await computer.isBelow(process.pid, child.pid)).toBe(false)
    await child.stop()
    expect(await computer.startOf(child.pid)).toBeNull()
  })

  it('says who uses a port', async () => {
    const port = await listening()
    const holder = await computer.holderOf(port)
    expect(holder).toMatchObject({ pid: process.pid, name: expect.stringMatching(/node/i) })
    expect(Math.abs(Date.now() - holder!.since!.getTime())).toBeLessThan(60 * 60_000)
    if (process.platform !== 'win32') expect(holder!.folder).toBe(process.cwd())
  })

  it('finds free ports, and not one that is used or given away', async () => {
    const port = await listening()
    expect(await isAnswering(port)).toBe(true)
    expect(await isPortFree(port)).toBe(false)
    const free = await freePortAfter(port)
    expect(free).toBeGreaterThanOrEqual(10_000)
    expect(await isPortFree(free!)).toBe(true)
    expect(await freePortAfter(port, new Set([free!]))).not.toBe(free)
    expect(await computer.holderOf(free!)).toBeNull()
  })
})

describe('other systems', () => {
  const answers = (table: [part: string, answer: string][]): AskSystem => {
    return async (program, args) => {
      const asked = [program, ...args].join(' ')
      return table.find(([part]) => asked.includes(part))?.[1] ?? null
    }
  }

  it('reads what macOS says', async () => {
    const ask = answers([
      ['-iTCP:4000', 'p812\ncnode\nf23\n'],
      ['cwd', 'p812\nfcwd\nn/Users/ada/shop\n'],
      ['lstart=', 'Tue Dec 29 09:15:00 2026\n'],
    ])
    const computer = new Computer({ platform: 'darwin', ask })
    expect(await computer.holderOf(4000)).toEqual({
      pid: 812,
      name: 'node',
      since: new Date('Tue Dec 29 09:15:00 2026'),
      folder: '/Users/ada/shop',
    })
    expect(await computer.startOf(812)).toBe('Tue Dec 29 09:15:00 2026')
    expect(await computer.holderOf(4001)).toBeNull()
  })

  it('reads what Windows says', async () => {
    const ask = answers([
      ['-LocalPort 4000 ', '812|node|2026-12-29T09:15:00.0000000Z\r\n'],
      ['StartTime.ToFileTimeUtc', '134114733000000000\r\n'],
    ])
    const computer = new Computer({ platform: 'win32', ask })
    const since = new Date('2026-12-29T09:15:00Z')
    expect(await computer.holderOf(4000)).toEqual({ pid: 812, name: 'node', since, folder: null })
    expect(await computer.startOf(812)).toBe('134114733000000000')
    expect(await computer.holderOf(4001)).toBeNull()
  })
})
