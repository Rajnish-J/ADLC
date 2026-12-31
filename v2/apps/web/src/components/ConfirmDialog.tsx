'use client'
// Asks before something that cannot be undone.
import type { ReactElement } from 'react'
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
} from './ui/dialog.tsx'

interface ConfirmDialogProps {
  /** The button that opens it. Leave it out when `open` decides. */
  trigger?: ReactElement
  open?: boolean
  onOpenChange?: (open: boolean) => void
  title: string
  description: string
  confirm: string
  cancel?: string
  onConfirm: () => void
}

export function ConfirmDialog(props: ConfirmDialogProps) {
  const { trigger, open, onOpenChange, title, description, confirm, cancel = 'Cancel', onConfirm } = props
  return (
    <Dialog {...(open !== undefined && { open })} {...(onOpenChange && { onOpenChange })}>
      {trigger && <DialogTrigger render={trigger} />}
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="break-words">{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DialogClose render={<Button variant="outline">{cancel}</Button>} />
          <DialogClose
            render={
              <Button variant="destructive" onClick={onConfirm}>
                {confirm}
              </Button>
            }
          />
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
