// How a project probably tests itself, read from the files in its root. Only a proposal: a person changes and saves it,
// and each developer still confirms a command before it runs.
import type { TestCommand, TestRunner } from './debug.js'

/** The files that the proposals are read from. */
export const PROPOSAL_FILES = ['package.json', 'pyproject.toml'] as const
export type ProposalFile = (typeof PROPOSAL_FILES)[number]

export interface TestProposal {
  command: TestCommand
  /** Where it was found, for the person who decides. */
  reason: string
}

const NAMES: Record<Exclude<TestRunner, 'junit'>, string> = {
  vitest: 'Vitest',
  jest: 'Jest',
  playwright: 'Playwright',
  pytest: 'pytest',
}
const NODE_RUNNERS = ['vitest', 'jest', 'playwright'] as const

const recordOf = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {}

/** The runner that a script starts itself. A script that starts several commands or watches files is not understood. */
function runnerOf(script: string): (typeof NODE_RUNNERS)[number] | null {
  if (/[&|;<>]|--watch\b|--ui\b/.test(script)) return null
  return NODE_RUNNERS.find((runner) => new RegExp(`(^|[\\s/])${runner}(\\s|$)`).test(script)) ?? null
}

function fromPackage(text: string): TestProposal[] {
  let file: Record<string, unknown>
  try {
    file = recordOf(JSON.parse(text))
  } catch {
    return []
  }
  const found = new Map<TestRunner, TestProposal>()
  // `test` is the usual one, so it wins over another script with the same runner.
  const scripts = Object.entries(recordOf(file.scripts)).sort(([a], [b]) => Number(b === 'test') - Number(a === 'test'))
  for (const [name, script] of scripts) {
    const runner = typeof script === 'string' ? runnerOf(script) : null
    if (!runner || found.has(runner) || !/^[\w:.-]{1,60}$/.test(name)) continue
    found.set(runner, {
      command: { name: `${NAMES[runner]} tests`, runner, command: name === 'test' ? 'npm test' : `npm run ${name}` },
      reason: `The script "${name}" in package.json starts ${NAMES[runner]}.`,
    })
  }
  const packages = { ...recordOf(file.dependencies), ...recordOf(file.devDependencies) }
  for (const runner of NODE_RUNNERS) {
    const name = runner === 'playwright' ? '@playwright/test' : runner
    if (found.has(runner) || !(name in packages)) continue
    const command = { vitest: 'npx vitest run', jest: 'npx jest', playwright: 'npx playwright test' }[runner]
    found.set(runner, {
      command: { name: `${NAMES[runner]} tests`, runner, command },
      reason: `package.json lists ${name}, but no script that only starts it.`,
    })
  }
  return [...found.values()]
}

function fromPyproject(text: string): TestProposal[] {
  // Only the word is looked for, so no reader for TOML is needed.
  const lines = text.split('\n').filter((line) => !line.trim().startsWith('#'))
  if (!lines.some((line) => /^\s*\[tool\.pytest\b|["'\s]pytest\b|^pytest\b/.test(line))) return []
  const usesUv = lines.some((line) => /^\s*\[tool\.uv\b|^\s*\[dependency-groups\]/.test(line))
  return [
    {
      command: { name: 'pytest tests', runner: 'pytest', command: usesUv ? 'uv run pytest' : 'pytest' },
      reason: 'pyproject.toml names pytest.',
    },
  ]
}

/** The commands that fit to the files, at most one for each runner. */
export function proposeTestCommands(files: Partial<Record<ProposalFile, string | null>>): TestProposal[] {
  return [
    ...(files['package.json'] ? fromPackage(files['package.json']) : []),
    ...(files['pyproject.toml'] ? fromPyproject(files['pyproject.toml']) : []),
  ]
}
