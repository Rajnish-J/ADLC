// What a workflow wants of the coding agent of a step, and who does not follow it. Only the coding agent of ADLC is
// reached in a way that lets the extension choose its model, its tools and its limit. Knows nothing about VS Code.
import { ADLC_HARNESS, type AiModels, type WorkflowSpec } from '@adlc/contracts'
import { labelOf } from './harnesses.js'

const agentSteps = ({ nodes }: WorkflowSpec, harness: string | null) =>
  nodes.flatMap((node) =>
    node.kind === 'agent'
      ? [{ name: node.label.trim() || node.id, harness: node.data.harness ?? harness, data: node.data }]
      : [],
  )

/** One sentence for each step with a setting that its coding agent does not follow. */
export function notFollowed(spec: WorkflowSpec, harness: string | null): string[] {
  return agentSteps(spec, harness).flatMap(({ name, harness: id, data }) => {
    if (id === null || id === ADLC_HARNESS) return []
    const settings = [
      ...(data.model === undefined ? [] : ['the model']),
      ...(data.maxTurns === undefined ? [] : ['the limit of requests']),
    ]
    const sentences =
      settings.length > 0 ? [`${labelOf(id)} does not follow ${settings.join(' and ')} of "${name}".`] : []
    // It is told which ones, but nothing stops it.
    if (data.tools !== undefined) sentences.push(`${labelOf(id)} is only asked to use fewer tools in "${name}".`)
    return sentences
  })
}

/** One sentence for each step whose model the platform does not have. It is only asked when a step names one. */
export async function missingModels(
  spec: WorkflowSpec,
  harness: string,
  list: () => Promise<Pick<AiModels, 'models'>>,
): Promise<string[]> {
  const wanted = agentSteps(spec, harness).filter(({ harness: id, data }) => id === ADLC_HARNESS && data.model)
  if (wanted.length === 0) return []
  const { models } = await list()
  return wanted
    .filter(
      ({ data }) => !models.some(({ id, problem }) => !problem && (id === data.model || id.endsWith(`/${data.model}`))),
    )
    .map(({ name, data }) => `ADLC does not have the model ${data.model} of "${name}", so it will stop at that step.`)
}
