// What the platform needs to check a step against the rules: what changed in the run, and what was found in it
// (ADR 0013). The platform decides what it means. Nothing here comes from what the coding agent says about itself.
import { CHECKED_FILES_MAX, type RunChecks } from '@adlc/contracts'
import type { RunFacts } from '../runs/changes.js'
import type { SeenActions } from './guard.js'
import { scanPackages, type Audits } from './packages.js'
import { programsOutside, type RunProgram } from './programs.js'
import { scanRisky } from './risky.js'
import { scanSecrets, type Scan } from './secrets.js'

const PATH_MAX = 1_000

export class SecurityChecks {
  private readonly audits: Audits = new Map()

  constructor(
    private readonly projectId: string,
    /** Runs a program that is installed on this computer. Left out, it is one that is not in the repository. */
    private readonly run?: RunProgram,
  ) {}

  /** @param seen What was seen of the coding agent. Undefined for one that tells nothing. */
  async of(facts: RunFacts, seen: SeenActions | undefined): Promise<RunChecks> {
    const run = this.run ?? programsOutside(facts.root)
    // A path that is too long to be sent is missing in the list, so the platform sees that it is not complete.
    const files = facts.files.filter(
      ({ path, oldPath }) => path.length <= PATH_MAX && (oldPath?.length ?? 0) <= PATH_MAX,
    )
    return {
      files: files.slice(0, CHECKED_FILES_MAX).map(({ path, oldPath, digest }) => ({ path, oldPath, digest })),
      fileCount: facts.files.length,
      scans: await Promise.all([
        scanned('secrets', () => scanSecrets(facts, this.projectId, run)),
        scanned('dependencies', () => scanPackages(facts, run, this.audits)),
        scanned('risky_changes', async () => scanRisky(facts)),
      ]),
      actions: seen?.actions ?? [],
      commandsSeen: seen?.commandsSeen ?? false,
    }
  }
}

/** One check that breaks must not take the others with it, and never counts as one that found nothing. */
const scanned = (scan: Scan['scan'], look: () => Promise<Scan>): Promise<Scan> =>
  look().catch(() => ({ scan, problem: 'The check did not work.', findings: [], count: 0 }))
