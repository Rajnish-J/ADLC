'use client'
import type { QualityMeasure } from '@adlc/contracts'
import { CircleHelp } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '../../../../../components/ui/popover.tsx'
import { MEASURES } from './quality.ts'

/** What a measure means. It opens with a click, so that it works on a phone and with the keyboard too. */
export function MeasureHelp({ measure }: { measure: QualityMeasure }) {
  const { label, help, missing } = MEASURES[measure]
  return (
    <Popover>
      <PopoverTrigger
        aria-label={`What "${label}" means`}
        className="grid size-6 shrink-0 place-items-center rounded-full text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <CircleHelp aria-hidden className="size-3.5" />
      </PopoverTrigger>
      <PopoverContent className="max-w-xs space-y-2 font-normal whitespace-normal">
        <p className="font-medium">{label}</p>
        <p className="text-muted-foreground">{help}</p>
        {missing && <p className="text-muted-foreground">{missing}</p>}
      </PopoverContent>
    </Popover>
  )
}
