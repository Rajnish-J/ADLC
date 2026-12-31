// Reads what test runners report: Vitest, Jest, Playwright, pytest and any other that writes JUnit XML. What each report
// says, and where it misleads, is in docs/research/154-test-reports-and-evidence-sources.md.
import { z } from 'zod'
import { failureSignature } from '../failure.js'
import { redactText } from '../redact.js'
import { parseXml, type XmlElement } from './xml.js'

/** The same names as in @adlc/contracts, which needs this package and so cannot be used here. */
export type TestResult = 'passed' | 'failed' | 'skipped'
export type TestRunner = 'vitest' | 'jest' | 'playwright' | 'pytest' | 'junit'

/** One test, as its report has it. */
export interface ReportedTest {
  /** Null when the file could not be loaded, so none of its tests ran. The status is then `failed`. */
  name: string | null
  /** From the folder of the project. */
  file: string | null
  line: number | null
  status: TestResult
  durationMs: number | null
  retries: number
  error: string | null
  stack: string | null
  /** When it ended. Null when the report does not say it. */
  endedAt: Date | null
  /** Traces of a browser, by their full path. Only of the last attempt of a failed test. */
  traces: string[]
}

/** The report cannot be used. Its message is for the person and ends without a dot. */
export class ReportProblem extends Error {}

const ERROR_MAX = 10_000
const STACK_MAX = 20_000
const NAME_MAX = 1_000

/** Cuts a text without leaving half of a character. */
export const cut = (text: string, max: number) => text.slice(0, max).replace(/[\ud800-\udbff]$/, '')

const slashes = (path: string) => path.replace(/^file:\/\/(?:\/(?=[A-Za-z]:))?/, '').replaceAll('\\', '/')

/** Knows the folder of the project under each of its names, for example the one behind a link. */
export class ProjectPaths {
  private readonly roots: string[]

  constructor(...roots: string[]) {
    this.roots = [...new Set(roots.map((root) => slashes(root).replace(/\/+$/, '')))]
      .filter(Boolean)
      .sort((a, b) => b.length - a.length)
  }

  /** From the folder of the project. Of a file elsewhere only its name, because the rest can name the person. */
  short(path: string): string {
    const clean = slashes(path)
    const isWindows = /^[A-Za-z]:/.test(clean)
    const same = (text: string) => (isWindows ? text.toLowerCase() : text)
    for (const root of this.roots) {
      if (same(clean).startsWith(`${same(root)}/`)) return clean.slice(root.length + 1)
    }
    const isAbsolute = isWindows || clean.startsWith('/')
    return isAbsolute ? clean.slice(clean.lastIndexOf('/') + 1) : clean.replace(/^\.\//, '')
  }

  /** The text without the folder of the project. */
  strip(text: string): string {
    let out = text
    for (const root of this.roots) {
      const forms = [`file:///${root}/`, `file://${root}/`, `${root}/`, `${root.replaceAll('/', '\\')}\\`]
      for (const form of forms) out = out.replaceAll(form, '')
    }
    return out
  }
}

type Attempt = Partial<ReportedTest> & Pick<ReportedTest, 'name' | 'status'>

const made = (paths: ProjectPaths, { file, error, stack, name, durationMs, ...more }: Attempt): ReportedTest => ({
  line: null,
  retries: 0,
  endedAt: null,
  traces: [],
  ...more,
  name: name === null ? null : cut(name, NAME_MAX),
  file: file ? paths.short(file) : null,
  durationMs: durationMs === null || durationMs === undefined ? null : Math.max(0, Math.round(durationMs)),
  error: error ? cut(paths.strip(error).trim(), ERROR_MAX) || null : null,
  stack: stack ? cut(paths.strip(stack).replace(/^\n+/, ''), STACK_MAX) || null : null,
})

const joined = (parts: (string | undefined)[]) => parts.filter(Boolean).join(' > ')

/** A text that holds the error and then its stack. */
function apart(text: string): { error: string; stack: string | null } {
  const at = /^[ \t]*at .*(?::\d+:\d+\)?|\(<anonymous>\)|\(native\))[ \t]*$/m.exec(text)
  return at ? { error: text.slice(0, at.index), stack: text.slice(at.index) } : { error: text, stack: null }
}

// Vitest and Jest write nearly the same.

const JestReport = z.object({
  testResults: z.array(
    z.object({
      name: z.string(),
      status: z.string(),
      message: z.string().nullish(),
      endTime: z.number().nullish(),
      assertionResults: z.array(
        z.object({
          title: z.string(),
          ancestorTitles: z.array(z.string()).default([]),
          status: z.string(),
          duration: z.number().nullish(),
          failureMessages: z.array(z.string()).nullish(),
          location: z.object({ line: z.number() }).nullish(),
          invocations: z.number().nullish(),
          startAt: z.number().nullish(),
        }),
      ),
    }),
  ),
})

const RESULTS: Record<string, TestResult> = { passed: 'passed', failed: 'failed' }

function readJest(text: string, paths: ProjectPaths): ReportedTest[] {
  const tests: ReportedTest[] = []
  for (const suite of jsonAs(JestReport, text).testResults) {
    const file = suite.name
    const suiteEnd = suite.endTime ? new Date(suite.endTime) : null
    const failed = suite.assertionResults.filter(({ status }) => status === 'failed')
    // The numbers of the report leave this file out, so they can say that nothing failed.
    if (suite.status === 'failed' && failed.length === 0) {
      const message = suite.message?.replace(/^\s*● Test suite failed to run\s*/, '') || 'The file could not be loaded.'
      tests.push(made(paths, { name: null, file, status: 'failed', endedAt: suiteEnd, ...apart(message) }))
    }
    for (const one of suite.assertionResults) {
      const messages = one.failureMessages ?? []
      const status = RESULTS[one.status] ?? 'skipped'
      const ended = one.startAt ? new Date(one.startAt + (one.duration ?? 0)) : suiteEnd
      tests.push(
        made(paths, {
          name: joined([...one.ancestorTitles, one.title]),
          file,
          line: one.location?.line ?? null,
          status,
          durationMs: one.duration ?? null,
          // Vitest does not count. A test that passed and still has a failure failed at first.
          retries: Math.max((one.invocations ?? 1) - 1, status === 'passed' ? messages.length : 0),
          endedAt: ended,
          ...(messages.length > 0 ? apart(messages.at(-1)!) : {}),
        }),
      )
    }
  }
  return tests
}

// Playwright

const PlaywrightError = z.object({
  message: z.string().nullish(),
  stack: z.string().nullish(),
  value: z.string().nullish(),
  location: z.object({ file: z.string(), line: z.number() }).nullish(),
})
const PlaywrightSpec = z.object({
  title: z.string(),
  file: z.string(),
  line: z.number(),
  tests: z.array(
    z.object({
      projectName: z.string().default(''),
      status: z.enum(['expected', 'unexpected', 'flaky', 'skipped']),
      results: z.array(
        z.object({
          status: z.string().nullish(),
          duration: z.number(),
          startTime: z.string().nullish(),
          error: PlaywrightError.nullish(),
          attachments: z.array(z.object({ name: z.string(), path: z.string().nullish() })).default([]),
        }),
      ),
    }),
  ),
})
interface PlaywrightSuite {
  title: string
  specs?: z.infer<typeof PlaywrightSpec>[]
  suites?: PlaywrightSuite[]
}
const PlaywrightSuite: z.ZodType<PlaywrightSuite> = z.lazy(() =>
  z.object({
    title: z.string(),
    specs: z.array(PlaywrightSpec).optional(),
    suites: z.array(PlaywrightSuite).optional(),
  }),
)
const PlaywrightReport = z.object({
  config: z.object({ rootDir: z.string(), projects: z.array(z.unknown()).default([]) }),
  suites: z.array(PlaywrightSuite),
  errors: z.array(PlaywrightError).default([]),
})

function readPlaywright(text: string, paths: ProjectPaths): ReportedTest[] {
  const { config, suites, errors } = jsonAs(PlaywrightReport, text)
  const tests = errors.map((error) => {
    const place = error.location && { file: error.location.file, line: error.location.line }
    const message = plain(error.message ?? error.value ?? 'The tests could not be loaded.')
    return made(paths, { name: null, status: 'failed', error: message, stack: stackOf(error), ...place })
  })
  const walk = ({ title, specs = [], suites: inner = [] }: PlaywrightSuite, above: string[], isFile: boolean) => {
    const titles = isFile ? above : [...above, title]
    for (const spec of specs) {
      for (const test of spec.tests) {
        const last = test.results.at(-1)
        const failure = test.results.filter(({ error }) => error).at(-1)?.error
        const status = test.status === 'unexpected' ? 'failed' : test.status === 'skipped' ? 'skipped' : 'passed'
        const start = last?.startTime ? Date.parse(last.startTime) : NaN
        const browser = config.projects.length > 1 && test.projectName ? `[${test.projectName}]` : undefined
        tests.push(
          made(paths, {
            name: joined([browser, ...titles, spec.title]),
            file: `${config.rootDir}/${spec.file}`,
            line: spec.line,
            status,
            durationMs: last?.duration ?? null,
            retries: Math.max(0, test.results.length - 1),
            endedAt: Number.isNaN(start) ? null : new Date(start + last!.duration),
            // A test that is meant to fail has an error as well.
            ...(failure && test.status !== 'expected'
              ? { error: plain(failure.message ?? failure.value ?? ''), stack: stackOf(failure) }
              : {}),
            traces:
              status === 'failed'
                ? (last?.attachments ?? []).flatMap(({ name, path }) => (name === 'trace' && path ? [path] : []))
                : [],
          }),
        )
      }
    }
    for (const suite of inner) walk(suite, titles, false)
  }
  for (const suite of suites) walk(suite, [], true)
  return tests
}

/** Playwright writes the colours of a terminal into its messages. */
// eslint-disable-next-line no-control-regex
const plain = (text: string) => text.replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
const stackOf = ({ stack }: z.infer<typeof PlaywrightError>) => (stack ? apart(plain(stack)).stack : null)

// JUnit XML

const FAILURES = new Set(['failure', 'error'])
/** What Maven writes for the attempts before the last one. */
const EARLIER = new Set(['rerunFailure', 'rerunError', 'flakyFailure', 'flakyError'])

function readJUnit(text: string, paths: ProjectPaths, isPytest: boolean): ReportedTest[] {
  const root = parseXml(text)
  if (root?.name !== 'testsuites' && root?.name !== 'testsuite') throw new ReportProblem('it is not complete JUnit XML')
  const tests: ReportedTest[] = []
  const walk = (element: XmlElement, suiteFile: string | undefined) => {
    for (const child of element.children) {
      const file = child.attributes.file ?? suiteFile
      if (child.name === 'testsuite') walk(child, file)
      else if (child.name === 'testcase') tests.push(junitCase(child, file, paths, isPytest))
    }
  }
  walk(root.name === 'testsuite' ? { ...root, children: [root] } : root, undefined)
  return isPytest ? together(tests) : tests
}

function junitCase(
  { attributes, children }: XmlElement,
  file: string | undefined,
  paths: ProjectPaths,
  isPytest: boolean,
): ReportedTest {
  const failure = children.find(({ name }) => FAILURES.has(name))
  const { name = '', classname = '', time, line } = attributes
  const seconds = Number(time)
  const at = Number(line)
  // Without a class, and with an error instead of a failure, pytest means a file that it could not load.
  const isBroken = isPytest && failure?.name === 'error' && !classname
  const message = failure && (isBroken ? pythonError(failure.text) : failure.attributes.message || failure.text)
  return made(paths, {
    name: isBroken ? null : joined([groupOf(classname, file, isPytest), name]) || 'Without a name',
    file: file ?? (isBroken ? name : null),
    // pytest counts from 0.
    line: line && Number.isInteger(at) && at >= 0 && !isBroken ? at + (isPytest ? 1 : 0) || null : null,
    status: failure ? 'failed' : children.some(({ name: tag }) => tag === 'skipped') ? 'skipped' : 'passed',
    durationMs: time && Number.isFinite(seconds) ? seconds * 1000 : null,
    retries: children.filter(({ name: tag }) => EARLIER.has(tag)).length,
    error: message || (failure ? failure.attributes.type || 'It failed without a message.' : null),
    stack: failure?.text.trim() || null,
  })
}

/** pytest puts the module before the class, and the module says the same as the file. */
function groupOf(classname: string, file: string | undefined, isPytest: boolean): string {
  if (!isPytest || !file) return classname
  const module = file.replaceAll('\\', '/').replace(/\.py$/, '').replaceAll('/', '.')
  return classname === module ? '' : classname.replace(`${module}.`, '').replaceAll('.', ' > ')
}

/** The lines that pytest marks as the error itself. */
const pythonError = (text: string) =>
  [...text.matchAll(/^E {2,}(.*)$/gm)].map(([, line]) => line!.trim()).join('\n') || text.trim()

/** pytest with a plugin for retries writes a test once for each attempt, and the earlier ones without their failure. */
function together(tests: ReportedTest[]): ReportedTest[] {
  const found = new Map<string, ReportedTest>()
  for (const test of tests) {
    const key = JSON.stringify([test.file, test.name])
    const earlier = found.get(key)
    if (!earlier) found.set(key, test)
    else {
      const one = earlier.status === 'failed' && test.status !== 'failed' ? earlier : test
      found.set(key, { ...one, retries: earlier.retries + 1 })
    }
  }
  return [...found.values()]
}

function jsonAs<T>(schema: z.ZodType<T>, text: string): T {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new ReportProblem('it is not complete JSON')
  }
  const report = schema.safeParse(value)
  if (!report.success) {
    const [issue] = report.error.issues
    throw new ReportProblem(`it has another form than expected, at ${issue?.path.join('.') || 'its start'}`)
  }
  return report.data
}

/** The tests in a report. Throws a ReportProblem for one that cannot be read. */
export function readReport(runner: TestRunner, text: string, paths: ProjectPaths): ReportedTest[] {
  if (runner === 'vitest' || runner === 'jest') return readJest(text, paths)
  if (runner === 'playwright') return readPlaywright(text, paths)
  return readJUnit(text, paths, runner === 'pytest')
}

export interface Counts {
  passed: number
  failed: number
  skipped: number
  broken: number
}

/** Counted from the tests. The numbers in a report leave out what could not be loaded. */
export function countsOf(tests: readonly ReportedTest[]): Counts {
  const counts: Counts = { passed: 0, failed: 0, skipped: 0, broken: 0 }
  for (const { name, status } of tests) counts[name === null ? 'broken' : status]++
  return counts
}

/** One test as it is sent: without secrets, and with what stands for its failure. */
export interface CleanTest {
  name: string | null
  file: string | null
  line: number | null
  status: TestResult
  durationMs: number | null
  retries: number
  error?: string
  stack?: string
  signature?: string
}

/** Together they stay below what the platform takes in one request, also in a script that needs three bytes a sign. */
const FACTS_MAX_CHARS = 250_000
const TEXTS_MAX_CHARS = 250_000
/** A name that has a secret in it, or that is not text. */
export const HIDDEN = '***'

/** Cut first and again after it, because what stands for a secret can be longer than the secret. */
export const cleanText = (text: string | null, max: number, secrets: readonly string[]) =>
  cut(redactText(cut(text ?? '', max), secrets) ?? '', max)

const failedFirst = (tests: readonly ReportedTest[]) => {
  const isTelling = ({ status, retries }: ReportedTest) => status === 'failed' || retries > 0
  return [...tests.filter(isTelling), ...tests.filter((test) => !isTelling(test))]
}

/**
 * The tests without their secrets, those that failed first, and not more than fits into one request.
 * @param secrets Values that must not be in any text, beside those that look like a secret.
 * @param root The folder of the project, which is another one on every computer.
 */
export function cleanTests(
  tests: readonly ReportedTest[],
  { secrets, root, max }: { secrets: readonly string[]; root: string; max: number },
): CleanTest[] {
  const clean = (text: string | null, length: number) => cleanText(text, length, secrets)
  const cleanName = (text: string | null) => (text === null ? null : clean(text, NAME_MAX) || HIDDEN)
  const results: CleanTest[] = []
  let facts = 0
  let texts = 0
  for (const test of failedFirst(tests).slice(0, max)) {
    const { line, status, durationMs, retries } = test
    const error = clean(test.error, ERROR_MAX)
    const stack = clean(test.stack, STACK_MAX)
    const about = { name: cleanName(test.name), file: cleanName(test.file) }
    const result: CleanTest = {
      ...about,
      line,
      status,
      durationMs: durationMs === null ? null : Math.round(durationMs),
      retries,
      ...(error ? { signature: failureSignature({ ...about, error, ...(stack ? { stack } : {}) }, root) } : {}),
    }
    facts += JSON.stringify(result).length
    if (facts > FACTS_MAX_CHARS) break
    const size = JSON.stringify([error, stack]).length
    if (texts + size <= TEXTS_MAX_CHARS) {
      texts += size
      if (error) result.error = error
      if (stack) result.stack = stack
    }
    results.push(result)
  }
  return results
}

/**
 * The runner that wrote a report, as far as its form tells it. Null for a file that is no report. Vitest writes the form
 * of Jest without some of its fields.
 */
export function runnerOf(fileName: string, text: string): TestRunner | null {
  if (/\.xml$/i.test(fileName)) {
    if (!/<testsuites?[\s>]/.test(text.slice(0, 2_000))) return null
    return /<testsuite\b[^>]*\sname="pytest"/.test(text.slice(0, 2_000)) ? 'pytest' : 'junit'
  }
  if (!/\.json$/i.test(fileName)) return null
  let report: unknown
  try {
    report = JSON.parse(text)
  } catch {
    return null
  }
  if (typeof report !== 'object' || report === null) return null
  if ('testResults' in report) return 'numRuntimeErrorTestSuites' in report ? 'jest' : 'vitest'
  return 'suites' in report && 'config' in report ? 'playwright' : null
}
