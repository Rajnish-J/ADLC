'use client'
// Thumbs up or down on an answer. Pressing the same one again takes it back. A thumbs-down can say what to do better.
import { ChatRatingSchema, type ChatRating } from '@adlc/contracts'
import { ThumbsDown, ThumbsUp } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { Button } from '../../../../components/ui/button.tsx'
import { Input } from '../../../../components/ui/input.tsx'
import { Label } from '../../../../components/ui/label.tsx'
import { callApi } from '../../../../lib/callApi.ts'

interface RatingButtonsProps {
  path: `/${string}`
  rating: ChatRating | null
  onChange: (rating: ChatRating | null) => void
}

export function RatingButtons({ path, rating, onChange }: RatingButtonsProps) {
  const id = useId()
  const [busy, setBusy] = useState(false)
  const [writing, setWriting] = useState(false)
  const [note, setNote] = useState(rating?.note ?? '')

  async function rate(next: ChatRating['rating'], text: string | null = null) {
    setBusy(true)
    const takenBack = text === null && rating?.rating === next
    const result = takenBack
      ? await callApi('DELETE', path)
      : await callApi('PUT', path, { body: { rating: next, note: text || null }, schema: ChatRatingSchema })
    setBusy(false)
    if (result.problem !== undefined) return void toast.error(result.problem)
    onChange(result.data ?? null)
    if (takenBack || next === 'up') setNote('')
    setWriting(next === 'down' && !takenBack && text === null)
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void rate('down', note.trim())
  }

  return (
    <>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Good answer"
        title="Good answer"
        aria-pressed={rating?.rating === 'up'}
        className="aria-pressed:text-emerald-600 dark:aria-pressed:text-emerald-300"
        disabled={busy}
        onClick={() => void rate('up')}
      >
        <ThumbsUp aria-hidden />
      </Button>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label="Bad answer"
        title="Bad answer"
        aria-pressed={rating?.rating === 'down'}
        className="aria-pressed:text-rose-600 dark:aria-pressed:text-rose-300"
        disabled={busy}
        onClick={() => void rate('down')}
      >
        <ThumbsDown aria-hidden />
      </Button>
      {rating?.rating === 'down' && !writing && (
        <Button variant="link" size="sm" className="h-auto max-w-64 p-0" onClick={() => setWriting(true)}>
          <span className="truncate">{rating.note ? `Note: ${rating.note}` : 'Add a note'}</span>
        </Button>
      )}
      {rating?.rating === 'down' && writing && (
        <form onSubmit={save} className="order-last flex w-full max-w-lg flex-wrap items-end gap-2">
          <div className="min-w-48 flex-1 space-y-1">
            <Label htmlFor={id} className="text-xs">
              What should be better? The next answers in this chat get this note.
            </Label>
            <Input
              id={id}
              autoFocus
              maxLength={500}
              placeholder="Answer shorter"
              value={note}
              onChange={({ target }) => setNote(target.value)}
            />
          </div>
          <Button type="submit" size="sm" disabled={busy}>
            Save note
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setWriting(false)}>
            Close
          </Button>
        </form>
      )}
    </>
  )
}
