'use client'
// What an assistant has just remembered for the person, with a way to take it back.
import type { Remembered } from '@adlc/contracts'
import { BrainCircuit } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '../../../../components/ui/button.tsx'
import { requestApi } from '../../../../lib/callApi.ts'

interface RememberedLineProps {
  item: Remembered
  isKept: boolean
  onForgotten: () => void
}

export function RememberedLine({ item: { id, level, text }, isKept, onForgotten }: RememberedLineProps) {
  const [busy, setBusy] = useState(false)

  async function forget() {
    setBusy(true)
    const result = await requestApi('DELETE', `/me/memory/${id}`)
    setBusy(false)
    // Deleted on the memory page meanwhile: that is what the person wants.
    if (result.problem !== undefined && result.code !== 'not_found') return void toast.error(result.problem)
    onForgotten()
  }

  if (!isKept) {
    return (
      <p role="status" className="text-xs text-muted-foreground">
        This is no longer remembered.
      </p>
    )
  }
  return (
    <div className="flex w-fit max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border bg-card/70 px-3 py-2 text-sm">
      <BrainCircuit aria-hidden className="size-4 shrink-0 text-indigo-600 dark:text-indigo-300" />
      <p className="min-w-0 flex-1 basis-48 break-words">
        <span className="block text-xs text-muted-foreground">
          Remembered {level === 'personal' ? 'for all your chats' : 'for this chat'}. Only you can see it.
        </span>
        {text}
      </p>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => void forget()}>
        Undo
      </Button>
    </div>
  )
}
