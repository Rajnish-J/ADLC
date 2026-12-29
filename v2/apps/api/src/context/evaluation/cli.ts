// `npm run context:eval` from v2/ measures the search on changes that were merged into this repository. It needs no
// database. With --embeddings, the code of this repository goes to the AI provider of v2/.env.
import { parseArgs } from 'node:util'
import { ContextBudgetSchema, ContextPurposeSchema } from '@adlc/contracts'
import { loadAiSettings } from '@adlc/core/env'
import { createAiClient } from '../../ai/client.js'
import { textToEmbed } from '../indexer.js'
import type { ReadFile } from '../memoryStore.js'
import { TUNING } from '../rank.js'
import { nameOf } from '../relations.js'
import sources from './cases.json' with { type: 'json' }
import { loadCases, type CaseSource } from './cases.js'
import { differences, KEYWORDS_ONLY, measure, tableOf, tuningFrom } from './measure.js'

const USAGE = `Usage: npm run context:eval -- [options]
  --small              Only the set that every pull request is checked with
  --purpose <purpose>  plan, implement (default) or review
  --budget <tokens>    8000 by default
  --compare <json>     Other numbers for the search, for example '{"often": 0}'
  --embeddings         Also search by meaning. Sends the code of this repository to the AI provider`

const TASK_MAX = 8_000

try {
  const { values } = parseArgs({
    options: {
      small: { type: 'boolean', default: false },
      purpose: { type: 'string', default: 'implement' },
      budget: { type: 'string', default: '8000' },
      compare: { type: 'string' },
      embeddings: { type: 'boolean', default: false },
      help: { type: 'boolean', default: false },
    },
  })
  if (values.help) {
    console.log(USAGE)
    process.exit(0)
  }
  const purpose = ContextPurposeSchema.parse(values.purpose)
  const budget = ContextBudgetSchema.parse(Number(values.budget))
  const other = values.compare === undefined ? null : tuningFrom(values.compare)
  const ai = values.embeddings ? createAiClient(loadAiSettings(process.env)) : null
  if (values.embeddings && !ai?.embeddingsAvailable) {
    throw new Error('Embeddings are not configured. Set AI_BASE_URL, AI_API_KEY, AI_CHAT_MODEL and AI_EMBEDDING_MODEL.')
  }

  const vectorsOf = async (path: string, { text, symbols, pieces }: ReadFile) => {
    const lines = text.split('\n')
    const texts = pieces.map(({ startLine, endLine }) => {
      const around = symbols
        .filter((one) => one.startLine <= startLine && one.endLine >= startLine)
        .sort((a, b) => a.endLine - a.startLine - (b.endLine - b.startLine))[0]
      return textToEmbed(path, around ? nameOf(around) : null, lines.slice(startLine - 1, endLine).join('\n'))
    })
    return ai!.embed(texts)
  }
  const wanted = (sources as CaseSource[]).filter(({ small }) => !values.small || small)
  const started = performance.now()
  const cases = await loadCases(wanted, ai ? vectorsOf : undefined)
  const settings = { purpose, budget, tuning: TUNING }
  const now = await measure(cases, settings)
  const vectorOf = async (task: string) => (await ai!.embed([task.slice(0, TASK_MAX)]))[0]!

  console.log(`${cases.length} merged changes, purpose ${purpose}, ${budget} tokens\n`)
  const changed = other && (await measure(cases, { ...settings, tuning: other }))
  console.log(
    tableOf([
      { name: 'Plain keyword search', scores: await measure(cases, { ...settings, tuning: KEYWORDS_ONLY }) },
      { name: 'Packages without embeddings', scores: now },
      { name: 'Packages with embeddings', scores: ai ? await measure(cases, { ...settings, vectorOf }) : null },
      ...(changed ? [{ name: `Without embeddings, with ${values.compare}`, scores: changed }] : []),
    ]),
  )
  if (changed) {
    const list = differences(now, changed)
    console.log(`\nNeeded files found, by change:\n${list.map((line) => `- ${line}`).join('\n') || '- no difference'}`)
  }
  // Not with the results, which are the same each time.
  console.error(`\nTook ${((performance.now() - started) / 1000).toFixed(1)} s.`)
} catch (error) {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
}
