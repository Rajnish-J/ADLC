// What the platform needs to check a step against the rules: what changed in the run, and what was found in it
// (ADR 0013). The platform decides what it means. Nothing here comes from what the coding agent says about itself.
import { CHECKED_FILES_MAX, type RunChecks } from '@adlc/contracts'
import type { RunFacts } from '../runs/changes.js'
import type { SeenActions } from './guard.js'
import { scanSecrets } from './secrets.js'

const PATH_MAX = 1_000

/** @param seen What was seen of the coding agent. Undefined for one that tells nothing. */
export async function checksOf(facts: RunFacts, projectId: string, seen: SeenActions | undefined): Promise<RunChecks> {
  // A path that is too long to be sent is missing in the list, so the platform sees that it is not complete.
  const files = facts.files.filter(({ path, oldPath }) => path.length <= PATH_MAX && (oldPath?.length ?? 0) <= PATH_MAX)
  return {
    files: files.slice(0, CHECKED_FILES_MAX).map(({ path, oldPath, digest }) => ({ path, oldPath, digest })),
    fileCount: facts.files.length,
    scans: [await scanSecrets(facts, projectId)],
    actions: seen?.actions ?? [],
    commandsSeen: seen?.commandsSeen ?? false,
  }
}
