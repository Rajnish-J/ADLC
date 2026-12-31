'use client'
// What the forms in dialogs share. On phones the dialog is a sheet at the bottom.
import { useState, type ReactElement, type ReactNode } from 'react'
import { Button } from './ui/button.tsx'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  PHONE_SHEET,
} from './ui/dialog.tsx'
import { Label } from './ui/label.tsx'

interface FormDialogProps {
  trigger: ReactElement
  title: string
  description: string
  children: (close: () => void) => ReactNode
}

/** The form exists only while the dialog is open, so it always starts from the latest data. */
export function FormDialog({ trigger, title, description, children }: FormDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={trigger} />
      <DialogContent className={`max-h-[92svh] overflow-y-auto sm:max-w-lg ${PHONE_SHEET}`}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children(() => setOpen(false))}
      </DialogContent>
    </Dialog>
  )
}

interface FormEndProps {
  /** Why the API refused it. */
  notice: string | null
  busy: boolean
  submit: string
  destructive?: boolean
}

export function FormEnd({ notice, busy, submit, destructive = false }: FormEndProps) {
  return (
    <>
      {notice && (
        <p role="alert" className="text-sm text-destructive">
          {notice}
        </p>
      )}
      <DialogFooter className="max-md:pb-[calc(1rem+env(safe-area-inset-bottom,0px))]">
        <DialogClose render={<Button variant="outline">Cancel</Button>} />
        <Button type="submit" variant={destructive ? 'destructive' : 'default'} disabled={busy}>
          {busy ? 'Saving...' : submit}
        </Button>
      </DialogFooter>
    </>
  )
}

interface FieldProps {
  id: string
  label: string
  required?: boolean
  hint?: string | undefined
  error?: string | undefined
  /** Gets what ties the control to its label, hint and error. */
  children: (control: {
    id: string
    'aria-invalid': boolean
    'aria-describedby': string | undefined
    required: boolean
  }) => ReactNode
}

export function Field({ id, label, required = false, hint, error, children }: FieldProps) {
  const note = error ?? hint
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>
        {label} {required && <span className="text-destructive">*</span>}
      </Label>
      {children({
        id,
        'aria-invalid': error !== undefined,
        'aria-describedby': note ? `${id}-note` : undefined,
        required,
      })}
      {note && (
        <p
          id={`${id}-note`}
          role={error ? 'alert' : undefined}
          className={`text-xs ${error ? 'text-destructive' : 'text-muted-foreground'}`}
        >
          {note}
        </p>
      )}
    </div>
  )
}
