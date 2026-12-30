import { describeRule, EFFECT_TEXTS, type AnyRule } from '@adlc/contracts'
import { ShieldCheck } from 'lucide-react'
import type { ReactNode } from 'react'
import { promiseOf } from './governance.ts'

interface RuleRowProps {
  rule: AnyRule
  /** The coding agents that the project allows. */
  allowed: readonly string[]
  /** Such as that it has no effect. */
  note?: ReactNode
  /** At the end, such as buttons. */
  children?: ReactNode
}

/** One rule in one sentence, what happens otherwise, and what it can promise. */
export function RuleRow({ rule, allowed, note, children }: RuleRowProps) {
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 px-3 py-3">
      <div className="flex min-w-0 flex-1 basis-72 gap-3">
        <ShieldCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium break-words">
            {describeRule(rule)} <span className="font-normal">{EFFECT_TEXTS[rule.effect]}</span>
          </p>
          <p className="text-xs text-muted-foreground">{promiseOf(rule.kind, allowed)}</p>
          {note}
        </div>
      </div>
      {children && <div className="flex shrink-0 items-center gap-1">{children}</div>}
    </li>
  )
}
