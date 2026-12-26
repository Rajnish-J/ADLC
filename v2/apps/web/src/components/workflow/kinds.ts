// How each kind of node looks. The name of the kind is always there: color is never the only signal.
import type { NodeKind } from '@adlc/contracts'
import {
  Bot,
  CircleCheckBig,
  CornerDownRight,
  Flag,
  GitBranch,
  Play,
  ShieldCheck,
  Variable,
  type LucideIcon,
} from 'lucide-react'

export const KINDS: Record<NodeKind, { name: string; icon: LucideIcon; tile: string }> = {
  trigger: { name: 'Trigger', icon: Play, tile: 'bg-sky-500/15 text-sky-600 dark:text-sky-300' },
  agent: { name: 'Agent', icon: Bot, tile: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300' },
  gate: { name: 'Gate', icon: ShieldCheck, tile: 'bg-violet-500/15 text-violet-600 dark:text-violet-300' },
  approval: { name: 'Approval', icon: CircleCheckBig, tile: 'bg-amber-500/15 text-amber-600 dark:text-amber-300' },
  condition: { name: 'Condition', icon: GitBranch, tile: 'bg-slate-500/15 text-slate-600 dark:text-slate-300' },
  'set-variable': { name: 'Set variable', icon: Variable, tile: 'bg-slate-500/15 text-slate-600 dark:text-slate-300' },
  goto: { name: 'Go to', icon: CornerDownRight, tile: 'bg-slate-500/15 text-slate-600 dark:text-slate-300' },
  end: { name: 'End', icon: Flag, tile: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300' },
}
