// Refuses what a rule forbids before a coding agent does it, as far as the agent asks first. Claude Code and the
// agent of ADLC do. A help and not the wall: the platform checks what changed when the step is handed in (ADR 0013).
import { describeRule, matchesCommand, matchesPath, type LayeredRule, type RunChecks } from '@adlc/contracts'

type Action = RunChecks['actions'][number]
const ACTIONS_MAX = 100
const PATH_MAX = 1_000

export interface SeenActions {
  actions: Action[]
  /** Whether the coding agent told which commands it ran. */
  commandsSeen: boolean
}

/** What a tool is about to do. */
export type Wanted = { path: string } | { command: string }

export class Guard {
  private readonly counts = new Map<string, Action>()

  /** @param rules Those of the step that the coding agent works on. */
  constructor(private readonly rules: () => readonly LayeredRule[]) {}

  /** Why it may not be done, for the coding agent. Null when nothing is against it. */
  refusal(wanted: Wanted): string | null {
    const against = this.against(wanted).filter(({ rule }) => rule.effect === 'block')
    if (against.length === 0) return null
    for (const { rule } of against) this.count(rule.id, 'prevented', 'path' in wanted ? wanted.path : null)
    const [first] = against
    const whose = first!.layer === 'project' ? 'the project' : 'the person who started this run'
    return (
      `A rule of ${whose} forbids this: ${describeRule(first!.rule)} Do not try to do it in another way. Go on ` +
      'without it. If the step cannot be done without it, hand the step in with an error that says so.'
    )
  }

  /** A command that ran. A changed file is not counted: git tells about it. */
  ran(command: string): void {
    for (const { rule } of this.against({ command })) this.count(rule.id, 'detected', null)
  }

  /** What was seen since the last step was handed in. What already happened comes first. */
  get actions(): Action[] {
    return [...this.counts.values()].sort((a, b) => a.how.localeCompare(b.how)).slice(0, ACTIONS_MAX)
  }

  reset(): void {
    this.counts.clear()
  }

  private against(wanted: Wanted): LayeredRule[] {
    return this.rules().filter(({ rule, exceptions = [] }) => {
      if ('command' in wanted) {
        return rule.kind === 'commands' && rule.commands.some((one) => matchesCommand(one, wanted.command))
      }
      const { path } = wanted
      return (
        rule.kind === 'protected_paths' &&
        !exceptions.includes(path) &&
        rule.paths.some((one) => matchesPath(one, path))
      )
    })
  }

  private count(ruleId: string, how: Action['how'], path: string | null): void {
    const place = path?.slice(0, PATH_MAX) ?? null
    const key = `${how} ${ruleId} ${place}`
    const known = this.counts.get(key)
    if (known) known.count++
    else this.counts.set(key, { ruleId, how, path: place, count: 1 })
  }
}
