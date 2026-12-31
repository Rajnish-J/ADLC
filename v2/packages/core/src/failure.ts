// The signature of a failed test: the same for the same failure in two runs, and another one for another cause. It leaves
// out what changes by itself, such as line numbers, ids and times, and keeps the numbers of the failure, because
// "expected 200, got 500" and "expected 200, got 404" have different causes.

export interface Failure {
  /** The file of the test, from the folder of the project. */
  file: string | null
  /** The full name of the test. Null when the file could not be loaded. */
  name: string | null
  /** What the runner says about the failure. The stack may follow. */
  error: string
  stack?: string | null
}

/** A place in the code, from a stack trace. */
export interface Frame {
  path: string
  line: number
  /** The name of the function, when the stack trace has it. */
  code: string | null
}

// Only spaces and tabs at the start, and no pattern that can match the same text in two ways: the text comes from others.
const JS_FRAME =
  /^[ \t]*(?:at|❯)[ \t]+(?:async[ \t]+)?(?:([^\s()][^()\n]{0,200}?)[ \t]+)?\(?((?:file:\/\/)?[^\s()]+):(\d+):\d+\)?$/
const PYTHON_FRAME = /^((?:[A-Za-z]:)?[^\s:]+\.pyi?):(\d+): (?:in ([^\n]{1,200})|\w[\w.]*)$/
const LINE_MAX = 2_000

/** Code of a library or of the runtime, which says little about the cause. */
const FOREIGN = /(^|\/)(node_modules|site-packages|dist-packages|\.venv|\.yarn)\/|^node:|^<|(^|\/)lib\/python\d/

const slashes = (path: string) => path.replace(/^file:\/\/(?=\/)/, '').replaceAll('\\', '/')

/** The path from the folder of the project, or as it is when it lies elsewhere. */
function fromRoot(path: string, root: string): string {
  const clean = slashes(path)
  const folder = slashes(root).replace(/\/+$/, '')
  return folder && clean.startsWith(`${folder}/`) ? clean.slice(folder.length + 1) : clean.replace(/^\.\//, '')
}

/** The places of a stack trace that lie in the project, the one where it failed first. */
export function framesOf(stack: string, root = ''): Frame[] {
  const frames: Frame[] = []
  let python = false
  for (const line of stack.split(/\r?\n/)) {
    if (line.length > LINE_MAX) continue
    const js = JS_FRAME.exec(line)
    const found = js ?? PYTHON_FRAME.exec(line)
    if (!found) continue
    python ||= !js
    const [path, at, code] = js ? [js[2]!, js[3]!, js[1]] : [found[1]!, found[2]!, found[3]]
    if (FOREIGN.test(slashes(path))) continue
    frames.push({ path: fromRoot(path, root), line: Number(at), code: code ?? null })
  }
  // Python writes the call first and the place where it failed last.
  return python ? frames.reverse() : frames
}

/** The error without its stack, and without what changes from run to run. */
export function failureText(error: string, root = ''): string {
  // eslint-disable-next-line no-control-regex
  const plain = error.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
  const lines: string[] = []
  for (const line of plain.split(/\r?\n/)) {
    // The list of tries of Playwright is as long as the wait was.
    if (/^[ \t]*Call log:/.test(line)) break
    if (line.length > LINE_MAX || JS_FRAME.test(line) || PYTHON_FRAME.test(line)) continue
    lines.push(line)
  }
  const folder = root.replace(/[\\/]+$/, '')
  return (folder ? lines.join('\n').replaceAll(folder, '') : lines.join('\n'))
    .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b\d{4}-\d\d-\d\d[T ]\d\d:\d\d(?::\d\d(?:[.,]\d+)?)?(?:Z|[+-]\d\d:?\d\d)?/g, '<time>')
    .replace(/\b\d\d:\d\d:\d\d(?:[.,]\d+)?\b/g, '<time>')
    .replace(/\b0x[0-9a-f]+\b/gi, '<id>')
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{12,}\b/gi, '<id>')
    .replace(/\b\d+(?:\.\d+)?[ \t]?(?:ms|s|seconds?|milliseconds?)\b/g, '<duration>')
    .replace(/(\.[A-Za-z]{1,5}):\d+(?::\d+)?\b/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1_000)
}

/** What the signature is made of. Two failures with the same shape count as the same failure. */
export function failureShape({ file, name, error, stack }: Failure, root = ''): string {
  const text = failureText(error, root)
  const test = file === null ? null : fromRoot(file, root)
  // Two tests that fail in the same function have the same cause. When the test itself is the place, the name counts:
  // "expected 1 to be 2" alone says nothing.
  const place = framesOf(stack || error, root)[0]
  if (place && place.path !== test) return ['code', place.path, place.code ?? '', text].join('\n')
  return ['test', test ?? '', name ?? '', text].join('\n')
}

const FNV_PRIME = 0x100000001b3n
const FNV_START = 0xcbf29ce484222325n

/** The signature of a failure: 16 hexadecimal digits. It finds equal failures and protects nothing. */
export function failureSignature(failure: Failure, root = ''): string {
  let hash = FNV_START
  for (const byte of new Uint8Array(utf8(failureShape(failure, root)))) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * FNV_PRIME)
  }
  return hash.toString(16).padStart(16, '0')
}

/** The bytes of a text. This package has no TextEncoder in its types, because it runs everywhere. */
function utf8(text: string): number[] {
  const bytes: number[] = []
  for (const sign of encodeURIComponent(text.replace(/[\ud800-\udfff]/g, '?')).matchAll(/%([0-9A-F]{2})|[^%]/g)) {
    bytes.push(sign[1] ? Number.parseInt(sign[1], 16) : sign[0].charCodeAt(0))
  }
  return bytes
}
