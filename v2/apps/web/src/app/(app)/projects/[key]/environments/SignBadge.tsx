import { Badge } from '../../../../../components/ui/badge.tsx'
import type { Sign, Tone } from './environments.ts'

const TONES: Record<Tone, string> = {
  good: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  bad: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  busy: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  quiet: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
}

export const SignBadge = ({ text, tone }: Sign) => <Badge className={TONES[tone]}>{text}</Badge>
