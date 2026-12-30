// Asks gitleaks about what a run added, where the developer has it. It knows many more kinds of secrets than
// packages/core/src/secrets.ts, which looks in every case.
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, posix } from 'node:path'
import { z } from 'zod'
import type { RunFacts } from '../runs/changes.js'
import type { AddedText } from '../runs/git.js'
import { pathInFolder } from '../mcp/hooks.js'
import type { RunProgram } from './programs.js'

const TIMEOUT_MS = 30_000
const CONFIG = '.gitleaks.toml'
/** Files that tell gitleaks what to leave out. The run may have written them. */
const ITS_OWN = new Set([CONFIG, '.gitleaksignore'])

export interface Leak {
  path: string
  line: number
  kind: string
  /** Never leaves this computer. */
  value: string
}

const ReportSchema = z.array(
  z.object({
    RuleID: z.string().min(1),
    StartLine: z.number().int(),
    File: z.string(),
    Secret: z.string().min(1),
  }),
)

/** Nothing when gitleaks is not installed, is too old or fails. */
export async function askGitleaks(
  added: AddedText[],
  { textAt }: Pick<RunFacts, 'textAt'>,
  run: RunProgram,
): Promise<Leak[]> {
  const files = added.filter(({ path, parts }) => parts.length > 0 && !ITS_OWN.has(posix.basename(path)))
  if (files.length === 0 || !(await run('gitleaks', ['version'], tmpdir(), TIMEOUT_MS))) return []
  // Only this person can read what is in it.
  const place = await mkdtemp(join(tmpdir(), 'adlc-'))
  try {
    const folder = join(place, 'added')
    await mkdir(folder)
    for (const { path, parts } of files) {
      if (pathInFolder(folder, path) === null) continue
      const file = join(folder, path)
      await mkdir(dirname(file), { recursive: true })
      await writeFile(file, withLines(parts), { mode: 0o600 })
    }
    // As the project had it when the run began, so that the run cannot allow itself a secret.
    const config = await textAt('start', CONFIG)
    if (config !== null) await writeFile(join(place, CONFIG), config)
    const args = [
      ...['dir', '.', '--no-banner', '--exit-code', '0', '--report-format', 'json', '--report-path', '../report.json'],
      ...['--ignore-gitleaks-allow', '--gitleaks-ignore-path', '..'],
      ...(config === null ? [] : ['--config', `../${CONFIG}`]),
    ]
    const ran = await run('gitleaks', args, folder, TIMEOUT_MS)
    if (ran?.code !== 0) return []
    const report = ReportSchema.parse(JSON.parse(await readFile(join(place, 'report.json'), 'utf8')))
    return report.map(({ RuleID, StartLine, File, Secret }) => ({
      path: posix.normalize(File.replaceAll('\\', '/')),
      line: Math.max(1, StartLine),
      kind: RuleID.slice(0, 100),
      value: Secret,
    }))
  } catch {
    return []
  } finally {
    await rm(place, { recursive: true, force: true }).catch(() => {})
  }
}

/** The new lines at their own numbers, with empty ones between them. */
function withLines(parts: AddedText['parts']): string {
  let text = ''
  let next = 1
  for (const { line, text: lines } of parts) {
    text += `${'\n'.repeat(Math.max(0, line - next))}${lines}\n`
    next = line + lines.split('\n').length
  }
  return text
}
