'use client'
import { FEEDBACK_COMMENT_MAX, RunOpinionsSchema, type RunOpinions } from '@adlc/contracts'
import { ThumbsDownIcon, ThumbsUpIcon } from 'lucide-react'
import { useId, useState } from 'react'
import { Button } from '../../../../../../../components/ui/button.tsx'
import { Label } from '../../../../../../../components/ui/label.tsx'
import { Textarea } from '../../../../../../../components/ui/textarea.tsx'
import { useApiAction } from '../../../../../../../hooks/use-api-action.ts'
import { Part } from '../../../stories/[number]/Part.tsx'

const RATINGS = [
  { rating: 1, label: 'Good', Icon: ThumbsUpIcon },
  { rating: -1, label: 'Not good', Icon: ThumbsDownIcon },
] as const

/** What people think of the work of the agents. A thumb is saved at once, and a comment is a second step. */
export function Feedback({ path, feedback }: { path: `/${string}`; feedback: RunOpinions }) {
  const id = useId()
  const { busy, run } = useApiAction()
  const { up, down, comments, mine } = feedback
  const [comment, setComment] = useState(mine?.comment ?? '')
  const said = comment.trim() || null

  const rate = (rating: 1 | -1, success: string) =>
    run({
      method: 'PUT',
      path: `${path}/feedback`,
      body: { rating, comment: said },
      schema: RunOpinionsSchema,
      success,
    })
  const takeBack = () =>
    run({
      method: 'DELETE',
      path: `${path}/feedback`,
      success: 'Your answer is gone',
      onSuccess: () => setComment(''),
    })

  return (
    <Part title="Was this run good?" count={up + down > 0 ? `${up} good, ${down} not good` : ''}>
      <div className="flex flex-wrap gap-2">
        {RATINGS.map(({ rating, label, Icon }) => {
          const isMine = mine?.rating === rating
          return (
            <Button
              key={rating}
              variant={isMine ? 'secondary' : 'outline'}
              aria-pressed={isMine}
              disabled={busy}
              onClick={() => (isMine ? takeBack() : rate(rating, 'Thank you'))}
            >
              <Icon aria-hidden data-icon="inline-start" />
              {label}
            </Button>
          )
        })}
      </div>
      {mine && (
        <div className="space-y-2">
          <Label htmlFor={`${id}-comment`}>
            Why? <span className="font-normal text-muted-foreground">(optional)</span>
          </Label>
          <Textarea
            id={`${id}-comment`}
            maxLength={FEEDBACK_COMMENT_MAX}
            value={comment}
            onChange={({ target }) => setComment(target.value)}
          />
          <div className="flex justify-end">
            <Button
              size="sm"
              disabled={busy || said === mine.comment}
              onClick={() => rate(mine.rating, 'Comment saved')}
            >
              Save comment
            </Button>
          </div>
        </div>
      )}
      {comments.length > 0 && (
        <ul className="space-y-2 border-t pt-3">
          {comments.map(({ rating, comment }, at) => (
            <li key={at} className="text-sm break-words whitespace-pre-wrap">
              <span className="text-muted-foreground">{rating === 1 ? 'Good: ' : 'Not good: '}</span>
              {comment}
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        It is about the agents. Everyone in the project can read it, without your name.
      </p>
    </Part>
  )
}
