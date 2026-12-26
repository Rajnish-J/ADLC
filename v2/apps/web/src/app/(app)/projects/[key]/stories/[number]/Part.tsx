import type { ReactNode } from 'react'
import { Card, CardContent } from '../../../../../../components/ui/card.tsx'

interface PartProps {
  title: string
  /** Beside the title. */
  count?: string
  children: ReactNode
}

/** One titled card of the story page. */
export function Part({ title, count, children }: PartProps) {
  return (
    <section aria-label={title}>
      <Card>
        <CardContent className="space-y-3">
          <div className="flex items-baseline justify-between gap-2">
            <h3 className="text-base font-medium">{title}</h3>
            {count && <p className="text-xs text-muted-foreground tabular-nums">{count}</p>}
          </div>
          {children}
        </CardContent>
      </Card>
    </section>
  )
}
