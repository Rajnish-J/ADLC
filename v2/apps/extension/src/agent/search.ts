// Looks for a pattern in many files, in a thread of its own: a model can write a pattern that never ends, and VS Code
// must not wait for it.
import { Worker } from 'node:worker_threads'
import { ToolError } from './tool.js'

export interface SearchRequest {
  root: string
  /** From the root. */
  paths: readonly string[]
  pattern: string
  flags: string
  maxHits: number
  maxBytes: number
}
export interface SearchResult {
  hits: { path: string; line: number; text: string }[]
  /** Whether there are more than `maxHits`. */
  isCut: boolean
  /** How many files were too large. */
  large: number
}

const TIMEOUT_MS = 20_000
const LINE_MAX = 300

/** Plain JavaScript, because a thread cannot start from the one file that the extension is. */
const SCRIPT = `
const { parentPort, workerData } = require('node:worker_threads')
const { lstatSync, readFileSync } = require('node:fs')
const { join } = require('node:path')
const { root, paths, pattern, flags, maxHits, maxBytes, lineMax } = workerData
const wanted = new RegExp(pattern, flags)
const hits = []
let large = 0
let isCut = false
search: for (const path of paths) {
  let bytes
  try {
    const full = join(root, path)
    const found = lstatSync(full)
    if (!found.isFile()) continue
    if (found.size > maxBytes) { large++; continue }
    bytes = readFileSync(full)
  } catch { continue }
  const isWide = bytes[0] === 0xff && bytes[1] === 0xfe
  if (!isWide && bytes.includes(0)) continue
  const lines = bytes.toString(isWide ? 'utf16le' : 'utf8').split('\\n')
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at].endsWith('\\r') ? lines[at].slice(0, -1) : lines[at]
    const found = wanted.exec(line)
    if (!found) continue
    if (hits.length === maxHits) { isCut = true; break search }
    const from = Math.max(0, Math.min(found.index - 60, line.length - lineMax))
    const text = line.length > lineMax ? line.slice(from, from + lineMax) + ' ...' : line
    hits.push({ path, line: at + 1, text: text.trimEnd() })
  }
}
parentPort.postMessage({ hits, large, isCut })
`

export function searchText(request: SearchRequest, signal: AbortSignal, timeoutMs = TIMEOUT_MS): Promise<SearchResult> {
  try {
    new RegExp(request.pattern, request.flags)
  } catch (error) {
    throw new ToolError(`The pattern is no valid regular expression: ${(error as Error).message}`)
  }
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const worker = new Worker(SCRIPT, { eval: true, workerData: { ...request, lineMax: LINE_MAX }, env: {} })
    const end = (finish: () => void) => {
      clearTimeout(timer)
      signal.removeEventListener('abort', stop)
      void worker.terminate()
      finish()
    }
    const stop = () => end(() => reject(signal.reason as Error))
    const timer = setTimeout(
      () =>
        end(() =>
          reject(
            new ToolError(
              `The search took more than ${timeoutMs / 1000} seconds. Use a simpler pattern or a smaller path.`,
            ),
          ),
        ),
      timeoutMs,
    )
    signal.addEventListener('abort', stop, { once: true })
    worker.once('message', (result: SearchResult) => end(() => resolve(result)))
    worker.once('error', (error) => end(() => reject(error)))
  })
}
