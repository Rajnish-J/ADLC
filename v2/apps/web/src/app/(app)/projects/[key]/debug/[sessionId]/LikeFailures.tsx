'use client'
// What was learned from failures with a like meaning. Asked for once, when the page opens: it can cost a call of the AI
// provider, and the page loads its data again whenever something changes.
import { SimilarFailuresSchema, type SimilarFailures } from '@adlc/contracts'
import Link from 'next/link.js'
import { useEffect, useState } from 'react'
import { Badge } from '../../../../../../components/ui/badge.tsx'
import { callApi } from '../../../../../../lib/callApi.ts'

export function LikeFailures({ projectKey, path }: { projectKey: string; path: `/${string}` }) {
  const [items, setItems] = useState<SimilarFailures['items']>([])
  useEffect(() => {
    let isHere = true
    void callApi('GET', `${path}/similar`, { schema: SimilarFailuresSchema }).then(({ data }) => {
      // Without an answer the page is as good as before.
      if (isHere && data) setItems(data.items)
    })
    return () => {
      isHere = false
    }
  }, [path])
  if (items.length === 0) return null
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium">Failures that look alike</h4>
      <ul className="divide-y divide-border/60">
        {items.map(({ memoryId, title, content, isAccepted, story, sessionId }) => (
          <li key={memoryId} className="space-y-1 py-2 text-sm first:pt-0 last:pb-0">
            <p className="flex flex-wrap items-center gap-2 font-medium break-words">
              {sessionId ? (
                <Link href={`/projects/${projectKey}/debug/${sessionId}`} className="hover:underline">
                  {title}
                </Link>
              ) : (
                title
              )}
              {!isAccepted && <Badge variant="outline">not checked by a lead</Badge>}
            </p>
            {story && (
              <p className="text-xs text-muted-foreground">
                {story.key} {story.title}
              </p>
            )}
            <p className="break-words whitespace-pre-wrap text-muted-foreground">{content}</p>
          </li>
        ))}
      </ul>
    </div>
  )
}
