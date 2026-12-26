'use client'
// Picks a calendar date: in a popover, or on phones in a sheet at the bottom.
import { CalendarDays, X } from 'lucide-react'
import { useState } from 'react'
import { useIsMobile } from '../hooks/use-mobile.ts'
import { fromLocalDate, toLocalDate } from '../lib/calendarDate.ts'
import { cn } from '../lib/utils.ts'
import { Button } from './ui/button.tsx'
import { Calendar } from './ui/calendar.tsx'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover.tsx'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from './ui/sheet.tsx'

interface DatePickerProps {
  id: string
  /** What the date is, for the sheet and the clear button, such as "Due date". */
  label: string
  /** For example 2026-12-31. */
  value: string | null
  onChange: (value: string | null) => void
  disabled?: boolean
}

export function DatePicker({ id, label, value, onChange, disabled }: DatePickerProps) {
  const [open, setOpen] = useState(false)
  const isMobile = useIsMobile()
  const trigger = (
    <Button
      id={id}
      type="button"
      variant="outline"
      disabled={disabled}
      className={cn('flex-1 justify-start tabular-nums', !value && 'text-muted-foreground')}
    >
      <CalendarDays aria-hidden /> {value ?? 'No date'}
    </Button>
  )
  const selected = value ? toLocalDate(value) : undefined
  const calendar = (className?: string) => (
    <Calendar
      mode="single"
      autoFocus
      selected={selected}
      {...(selected && { defaultMonth: selected })}
      onSelect={(date) => {
        onChange(date ? fromLocalDate(date) : null)
        setOpen(false)
      }}
      {...(className && { className })}
    />
  )
  return (
    <div className="flex items-center gap-1">
      {isMobile ? (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetTrigger render={trigger} />
          <SheetContent
            side="bottom"
            className="max-h-[85svh] items-center rounded-t-2xl pb-[calc(1rem+env(safe-area-inset-bottom,0px))]"
          >
            <SheetHeader className="self-stretch">
              <SheetTitle>{label}</SheetTitle>
              <SheetDescription>Pick a day.</SheetDescription>
            </SheetHeader>
            {calendar('[--cell:--spacing(11)]')}
          </SheetContent>
        </Sheet>
      ) : (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger render={trigger} />
          <PopoverContent>{calendar()}</PopoverContent>
        </Popover>
      )}
      {value && !disabled && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          aria-label={`Clear ${label.toLowerCase()}`}
          title={`Clear ${label.toLowerCase()}`}
          onClick={() => onChange(null)}
        >
          <X aria-hidden />
        </Button>
      )}
    </div>
  )
}
