// What the team learns from a failure that was solved: the text of the memory item that a lead can accept. Every member
// reads the memory, and it has no end date. So the item has the name of the cause, but none of the evidence for it.
import { FileRefSchema, type Cause, type Diagnosis, type TestCase } from '@adlc/contracts'
import type { Learned } from '../memory/service.js'

const TITLE_MAX = 200

type SolvedDiagnosis = Pick<Diagnosis, 'verdict' | 'rightCause'> & { causes: Pick<Cause, 'title'>[] }

export interface Solved {
  sessionId: string
  workflowName: string
  failures: Pick<TestCase, 'name' | 'file' | 'line' | 'signature'>[]
  /** The latest one first. */
  diagnoses: SolvedDiagnosis[]
  resolution: string
}

/** The cause that a person confirmed, else the most likely one of the latest diagnosis, unless a person said it is wrong. */
function causeOf(diagnoses: SolvedDiagnosis[]): string | null {
  const right = diagnoses.find(({ verdict }) => verdict === 'right')
  if (right) return right.causes[right.rightCause ?? 0]?.title ?? null
  const [latest] = diagnoses
  return latest?.verdict === 'wrong' ? null : (latest?.causes[0]?.title ?? null)
}

export function learnedFrom(solved: Solved): Pick<Learned, 'title' | 'content' | 'fileRefs' | 'sourceRefs'> {
  const { sessionId, workflowName, failures, diagnoses, resolution } = solved
  const [failure] = failures
  const about = failure?.name ?? failure?.file ?? workflowName
  const signatures = new Set(failures.flatMap(({ signature }) => (signature ? [signature] : [])))
  const [first = `session:${sessionId}`, ...others] = signatures
  const cause = causeOf(diagnoses)
  const more = failures.length > 1 ? ` ${failures.length - 1} more failed with it.` : ''
  const place = failure?.file && FileRefSchema.safeParse({ path: failure.file, startLine: failure.line ?? undefined })
  return {
    title: `Solved: ${about}`.slice(0, TITLE_MAX),
    content: [
      failure ? `**What failed:** ${about}.${more}` : `**What failed:** a step of the workflow ${workflowName}.`,
      ...(cause ? [`**Cause:** ${cause}`] : []),
      `**What solved it:** ${resolution}`,
    ].join('\n\n'),
    fileRefs: place && place.success ? [place.data] : [],
    sourceRefs: [first, ...others],
  }
}
