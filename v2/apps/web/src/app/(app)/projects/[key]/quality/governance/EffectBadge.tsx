import type { PolicyEffect } from '@adlc/contracts'
import type { ReactNode } from 'react'
import { Badge } from '../../../../../../components/ui/badge.tsx'

const VARIANTS = { block: 'destructive', approval: 'secondary', note: 'outline' } as const

/** The words say it too, so that nobody needs the color. */
export const EffectBadge = ({ effect, children }: { effect: PolicyEffect; children: ReactNode }) => (
  <Badge variant={VARIANTS[effect]}>{children}</Badge>
)
