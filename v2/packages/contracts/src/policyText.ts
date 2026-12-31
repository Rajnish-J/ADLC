// The rules in words, for people and for coding agents.
import type { AnyRule, PolicyEffect, RequiredCheck } from './policies.js'

const list = (items: readonly string[]) =>
  items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`

const CHECKS: Record<RequiredCheck, string> = {
  tests_green: 'the tests are green',
  gate_passed: 'a quality gate passed',
  person_approved: 'a person approved something in the run',
}

/** What a rule asks for, as one sentence. */
export function describeRule(rule: AnyRule): string {
  switch (rule.kind) {
    case 'secrets':
      return 'Never put a password, key or token into a file.'
    case 'protected_paths':
      return `Do not change ${list(rule.paths)}.`
    case 'commands':
      return `Do not run ${list(rule.commands.map((command) => `\`${command}\``))}.`
    case 'size':
      return `Change at most ${rule.maxFiles} ${rule.maxFiles === 1 ? 'file' : 'files'}.`
    case 'dependencies':
      return 'Do not add new packages, or ones with a known hole.'
    case 'risky_changes':
      return 'Do not switch off checks or skip tests.'
    case 'required_checks':
      return `At the end of the run, ${list(rule.checks.map((check) => CHECKS[check]))}.`
  }
}

/** What happens when the rule is not kept. */
export const EFFECT_TEXTS: Record<PolicyEffect, string> = {
  block: 'Otherwise the run stops.',
  approval: 'Otherwise a person has to approve it.',
  note: 'Otherwise it is noted.',
}
