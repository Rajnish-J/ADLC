// The prompt of an agent step: text that can insert values, and nothing else. The orchestrator makes the text
// (app/workflows/prompts.py). This finds the same references, so that the editor can say early what is wrong.

/** Characters of a prompt. */
export const STEP_PROMPT_MAX = 20_000
/** The task of the run. */
export const PROMPT_INPUT = 'input'
/** What can be inserted of an earlier step, as in `{{ build.output }}`. */
export const PROMPT_FIELDS = ['output', 'status', 'error'] as const
export type PromptField = (typeof PROMPT_FIELDS)[number]
/** The kinds of steps that have a result. */
export const KINDS_WITH_RESULT = ['agent', 'gate', 'approval'] as const

const REFERENCE = /\{\{[ \t]*([A-Za-z0-9_.-]+)[ \t]*\}\}/g

/** What a prompt inserts, each once and in order. Anything else between braces is text. */
export const referencesOf = (prompt: string): string[] => [
  ...new Set([...prompt.matchAll(REFERENCE)].map(([, name]) => name!)),
]

/** The id of the step and the field. An id can have dots, and a field cannot. Null when it is no value of a step. */
export function stepReference(name: string): { step: string; field: PromptField } | null {
  const at = name.lastIndexOf('.')
  const field = PROMPT_FIELDS.find((one) => one === name.slice(at + 1))
  return at > 0 && field ? { step: name.slice(0, at), field } : null
}

/** Whether a prompt can name the step. */
export const canBeReferenced = (id: string) => /^[A-Za-z0-9_.-]+$/.test(id)
