'use client'

import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { DayPicker, type DayPickerProps } from 'react-day-picker'
import { cn } from '@/lib/utils'
import { buttonVariants } from '@/components/ui/button'

/** Set `--cell` on it for larger days. */
function Calendar({ className, ...props }: DayPickerProps) {
  return (
    <DayPicker
      showOutsideDays
      className={cn('w-fit [--cell:--spacing(8)]', className)}
      classNames={{
        months: 'relative',
        month: 'space-y-3',
        month_caption: 'flex h-8 items-center justify-center text-sm font-medium',
        nav: 'absolute inset-x-0 top-0 flex h-8 items-center justify-between',
        button_previous: buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
        button_next: buttonVariants({ variant: 'ghost', size: 'icon-sm' }),
        month_grid: 'border-collapse',
        weekday: 'w-(--cell) text-xs font-normal text-muted-foreground',
        day: 'p-0 text-center',
        day_button:
          'inline-flex size-(--cell) cursor-pointer items-center justify-center rounded-lg text-sm tabular-nums outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50',
        today: 'font-semibold text-indigo-600 dark:text-indigo-300',
        selected:
          '[&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary/80 [&>button]:hover:text-primary-foreground',
        outside: 'text-muted-foreground opacity-60',
      }}
      components={{
        Chevron: ({ orientation }) =>
          orientation === 'left' ? <ChevronLeftIcon className="size-4" /> : <ChevronRightIcon className="size-4" />,
      }}
      {...props}
    />
  )
}

export { Calendar }
