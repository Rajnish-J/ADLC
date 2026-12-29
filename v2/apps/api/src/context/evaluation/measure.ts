// How good the packages are, for tasks with a known answer.
import type { ContextPurpose } from '@adlc/contracts'
import { z } from 'zod'
import { pack } from '../pack.js'
import { rankFiles, TUNING, type Tuning } from '../rank.js'
import { understand } from '../task.js'
import type { EvaluationCase } from './cases.js'

export interface Settings {
  purpose: ContextPurpose
  budget: number
  tuning: Tuning
  /** The vector of a task. Without it, nothing is searched by meaning. */
  vectorOf?: (task: string) => Promise<number[]>
}

export interface CaseScore {
  pr: number
  /** How many of the needed files are in the package, from 0 to 1. */
  recall: number
  /** How many of the files in the package were needed, from 0 to 1. */
  precision: number
  /** 1 when the first file is a needed one, 1/2 when the second is the first needed one, and so on. 0 for none. */
  first: number
  files: number
  tokens: number
}
export type Scores = Omit<CaseScore, 'pr'> & { cases: CaseScore[] }

/** The plain keyword search to compare with: the words of the task in the text, and nothing else. */
export const KEYWORDS_ONLY: Tuning = { ...TUNING, path: 0, named: 0, seeds: 0, often: 0, prose: 1 }

const share = (part: number, of: number) => (of === 0 ? 0 : part / of)

export async function measure(
  cases: readonly EvaluationCase[],
  { purpose, budget, tuning, vectorOf }: Settings,
): Promise<Scores> {
  const scores: CaseScore[] = []
  for (const { pr, task, store, needed } of cases) {
    const words = understand(task)
    const vector = vectorOf ? await vectorOf(task) : null
    const { pieces, tokens } = await pack(store, await rankFiles(store, words, { purpose, tuning, vector }), words, {
      purpose,
      budget,
    })
    const files = [...new Set(pieces.flatMap((piece) => (piece.type === 'code' ? [piece.path] : [])))]
    const found = files.filter((path) => needed.includes(path))
    const at = files.findIndex((path) => needed.includes(path))
    scores.push({
      pr,
      recall: share(found.length, needed.length),
      precision: share(found.length, files.length),
      first: at < 0 ? 0 : 1 / (at + 1),
      files: files.length,
      tokens,
    })
  }
  const mean = (name: keyof CaseScore) =>
    share(
      scores.reduce((sum, score) => sum + score[name], 0),
      scores.length,
    )
  return {
    cases: scores,
    recall: mean('recall'),
    precision: mean('precision'),
    first: mean('first'),
    files: mean('files'),
    tokens: mean('tokens'),
  }
}

const number = z.number().min(0)
const numbers = Object.fromEntries(
  Object.entries(TUNING).flatMap(([name, value]) => (typeof value === 'number' ? [[name, number]] : [])),
)
const pairs = Object.fromEntries(Object.keys(TUNING.passedOn).map((kind) => [kind, z.tuple([number, number])]))
const ChangesSchema = z.strictObject({ ...numbers, passedOn: z.strictObject(pairs).partial() }).partial()

/** The numbers of the search with some of them changed, from JSON such as `{"often": 0}`. */
export function tuningFrom(json: string): Tuning {
  const { passedOn, ...changes } = ChangesSchema.parse(JSON.parse(json)) as Partial<Tuning>
  return { ...TUNING, ...changes, passedOn: { ...TUNING.passedOn, ...passedOn } }
}

const percent = (value: number) => `${(100 * value).toFixed(1)}%`

/** A table in Markdown. The same scores give the same text. */
export function tableOf(rows: readonly { name: string; scores: Scores | null }[]): string {
  return [
    '| Search | Needed files found (recall) | Of the package needed (precision) | First needed file (1 is best) | Files | Tokens |',
    '|---|---|---|---|---|---|',
    ...rows.map(({ name, scores }) =>
      scores
        ? `| ${name} | ${percent(scores.recall)} | ${percent(scores.precision)} | ${scores.first.toFixed(2)} | ` +
          `${scores.files.toFixed(1)} | ${Math.round(scores.tokens)} |`
        : `| ${name} | not measured | | | | |`,
    ),
  ].join('\n')
}

/** The cases whose recall differs, the largest difference first. */
export function differences(before: Scores, after: Scores): string[] {
  const others = new Map(after.cases.map((score) => [score.pr, score.recall]))
  return before.cases
    .map(({ pr, recall }) => ({ pr, recall, other: others.get(pr) ?? recall }))
    .filter(({ recall, other }) => recall !== other)
    .sort((a, b) => Math.abs(b.other - b.recall) - Math.abs(a.other - a.recall) || a.pr - b.pr)
    .map(({ pr, recall, other }) => `#${pr}: ${percent(recall)} → ${percent(other)}`)
}
