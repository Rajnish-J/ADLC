import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { TimedLines } from './logs.js'
import { Output, start, untilEnd } from './process.js'

let folder: TempFolder
beforeEach(async () => {
  folder = await tempFolder()
})
afterEach(() => folder.remove())

const isAlive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
/** Starts a program that starts another one. Both wait for a minute. */
async function family(more = '') {
  const child = `${more};setTimeout(() => {}, 60000)`
  await folder.write(
    'parent.mjs',
    `import { spawn } from 'node:child_process'
     const child = spawn(process.execPath, ['-e', ${JSON.stringify(child)}], { stdio: 'inherit' })
     console.log(process.pid + ' ' + child.pid + ' ready')
     setTimeout(() => {}, 60000)`,
  )
  let text = ''
  const running = start(
    { program: process.execPath, args: [folder.at('parent.mjs')] },
    { cwd: folder.root, env: process.env, onText: (more) => (text += more) },
  )
  await vi.waitFor(() => expect(text).toContain('ready'), 5_000)
  const [parent, second] = text.split(' ').map(Number)
  return { running, pids: [parent!, second!] }
}
const allGone = (pids: number[]) => vi.waitFor(() => expect(pids.filter(isAlive)).toEqual([]), 5_000)

describe('a program with others below it', () => {
  it('ends as a whole when it is cancelled', async () => {
    const { running, pids } = await family()
    expect(pids.every(isAlive)).toBe(true)
    const stop = new AbortController()
    const end = untilEnd(running, { timeoutMs: 60_000, signal: stop.signal })
    stop.abort()
    expect(await end).toEqual({ how: 'cancelled', exitCode: null })
    await allGone(pids)
  })

  it('ends as a whole when the time is over, also when it does not want to', async () => {
    const { running, pids } = await family("process.on('SIGTERM', () => {})")
    const { signal } = new AbortController()
    expect(await untilEnd(running, { timeoutMs: 50, signal })).toEqual({ how: 'timeout', exitCode: null })
    await allGone(pids)
  })

  // Windows has no groups of processes, so only a program that is stopped takes the others with it there.
  it.skipIf(process.platform === 'win32')('leaves nothing behind when it ends by itself', async () => {
    let text = ''
    const running = start(
      { line: `${JSON.stringify(process.execPath)} -e "setTimeout(() => {}, 60000)" & echo "$!"; exit 3` },
      { cwd: folder.root, env: process.env, onText: (more) => (text += more) },
    )
    expect(await running.ended).toBe(3)
    await allGone([Number(text)])
  })
})

it('uses the tool of Windows to end the whole tree', async () => {
  const kill = vi.fn(async (pid: number) => void process.kill(pid))
  const launch = { program: process.execPath, args: ['-e', 'setTimeout(() => {}, 60000)'] }
  const options = { cwd: folder.root, env: process.env, onText: () => {}, isWindows: true }
  const running = start(launch, options, kill)
  await running.stop()
  expect(kill).toHaveBeenCalledExactlyOnceWith(expect.any(Number), process.env)
  expect(await running.ended).toBeNull()
})

it('says that a program does not exist', async () => {
  const options = { cwd: folder.root, env: process.env, onText: () => {} }
  const running = start({ program: 'adlc-no-such-program', args: [] }, options)
  await running.stop()
  await expect(running.ended).rejects.toMatchObject({ code: 'ENOENT' })
})

describe('long output', () => {
  it('keeps its start and its end in whole lines', () => {
    const output = new Output(100)
    for (let line = 0; line < 1_000; line++) output.add(`line ${line}\n`)
    const lines = output.text.split('\n')
    expect(output.text.length).toBeLessThan(260)
    expect(lines[0]).toBe('line 0')
    expect(lines.at(-2)).toBe('line 999')
    expect(lines.filter((line) => !/^line \d+$|^\[\d+ characters left out\]$|^$/.test(line))).toEqual([])
  })

  it('stays whole when it is short', () => {
    const output = new Output(100)
    output.add('a'.repeat(60))
    output.add('b'.repeat(60))
    expect(output.text).toBe('a'.repeat(60) + 'b'.repeat(60))
  })
})

it('puts the time at which it began in front of a line', () => {
  let lines = ''
  let second = 0
  const timed = new TimedLines(
    (text) => (lines += text),
    () => new Date(Date.UTC(2026, 11, 1, 8, 0, second++)),
  )
  for (const text of ['a\nb', 'c\r\nd\n', 'e']) timed.add(text)
  timed.end()
  expect(lines.split('\n')).toEqual([
    '2026-12-01T08:00:00.000Z a',
    '2026-12-01T08:00:00.000Z bc',
    '2026-12-01T08:00:01.000Z d',
    '2026-12-01T08:00:02.000Z e',
    '',
  ])
})
