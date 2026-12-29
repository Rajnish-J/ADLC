// What sending evidence has in common, for the tests and for the recording of a run (ADR 0011).
import { EVIDENCE_BATCH_MAX, isExtendedEvidence, type EvidenceCapture, type EvidenceItem } from '@adlc/contracts'
import { PlatformError } from '../platform/client.js'
import { pause } from '../platform/liveEvents.js'

/** Below what the platform takes in one request. */
const BATCH_MAX_CHARS = 500_000
const RETRY_MS = [1_000, 4_000]

/** Only the facts, for a project that records no more. Null when nothing is left. */
export function factsOf(item: EvidenceItem): EvidenceItem | null {
  if (!isExtendedEvidence(item)) return item
  if (item.type !== 'command.finished' && item.type !== 'test.finished') return null
  const facts: Record<string, unknown> = { ...item }
  for (const name of ['command', 'content', 'contentWithheld']) delete facts[name]
  return facts as EvidenceItem
}

/** What a project takes with this setting. */
export const allowed = (items: readonly EvidenceItem[], capture: EvidenceCapture) =>
  capture === 'extended'
    ? items
    : items.flatMap((item) => {
        const facts = factsOf(item)
        return facts ? [facts] : []
      })

/** Parts that fit in one request each, in the same order. */
export function* batches(items: readonly EvidenceItem[]): Generator<EvidenceItem[]> {
  let batch: EvidenceItem[] = []
  let size = 0
  for (const item of items) {
    const length = JSON.stringify(item).length
    if (batch.length > 0 && (batch.length === EVIDENCE_BATCH_MAX || size + length > BATCH_MAX_CHARS)) {
      yield batch
      batch = []
      size = 0
    }
    batch.push(item)
    size += length
  }
  if (batch.length > 0) yield batch
}

/** Asks a platform that is away again, a few times. */
export async function whileAway<T>(
  ask: () => Promise<T>,
  signal: AbortSignal,
  retryMs: readonly number[] = RETRY_MS,
): Promise<T> {
  for (let tries = 0; ; tries++) {
    try {
      return await ask()
    } catch (error) {
      const isAway = error instanceof PlatformError && error.failure === 'unreachable'
      if (!isAway || tries >= retryMs.length || signal.aborted) throw error
      await pause(retryMs[tries]!, signal)
    }
  }
}
