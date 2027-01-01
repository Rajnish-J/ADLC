// The memory items. Each opens to show its text, where it came from and what can be done with it.
import type { Actor, FileRef, MemoryItem, MemorySearch, MemorySource } from '@adlc/contracts'
import { BrainCircuit, ChevronRight, SearchX } from 'lucide-react'
import Link from 'next/link.js'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { day } from '../../../../../lib/format.ts'
import { controlsOf, MAX_SHOWN, type StoryRef } from './memory.ts'
import { MemoryActions } from './MemoryActions.tsx'

export const SOURCES: Record<MemorySource, string> = {
  manual: 'written by hand',
  run: 'captured from a run',
  story_done: 'written when its story was done',
  debug: 'learned when a failure was solved',
  promotion: 'promoted from a story',
  profile: 'from the project profile',
}

const place = ({ path, startLine, endLine }: FileRef) =>
  `${path}${startLine ? `:${startLine}${endLine && endLine !== startLine ? `-${endLine}` : ''}` : ''}`

interface MemoryRowsProps {
  projectKey: string
  actor: Actor
  items: MemoryItem[]
  stories: StoryRef[]
  /** Names by user id. */
  people: Record<string, string>
  /** Whether a search or filter is on. */
  filtered?: boolean
  /** How a search ran. */
  mode?: MemorySearch['mode'] | undefined
}

export function MemoryRows({ projectKey, actor, items, stories, people, filtered = false, mode }: MemoryRowsProps) {
  if (items.length === 0) {
    return filtered ? (
      <EmptyState icon={SearchX} title="No memory matches">
        Change or clear the search and filters to see more.
      </EmptyState>
    ) : (
      <EmptyState icon={BrainCircuit} title="No memories yet">
        What the team and its agents learn about this project shows up here.
      </EmptyState>
    )
  }
  return (
    <div className="space-y-3">
      {mode && (
        <p role="status" className="text-xs text-muted-foreground">
          {items.length === 1 ? '1 result' : `${items.length} results`}, best first, found by{' '}
          {mode === 'hybrid' ? 'words and meaning' : 'words'}.
        </p>
      )}
      <ul className="divide-y divide-border/60 rounded-md border bg-card/80">
        {items.map((item) => (
          <MemoryRow
            key={item.id}
            projectKey={projectKey}
            actor={actor}
            item={item}
            story={stories.find(({ id }) => id === item.storyId) ?? null}
            people={people}
          />
        ))}
      </ul>
      {items.length >= MAX_SHOWN && (
        <p className="text-xs text-muted-foreground">
          Only the first {MAX_SHOWN} are shown. Search or filter to find the others.
        </p>
      )}
    </div>
  )
}

interface MemoryRowProps extends Pick<MemoryRowsProps, 'projectKey' | 'actor' | 'people'> {
  item: MemoryItem
  story: StoryRef | null
}

function MemoryRow({ projectKey, actor, item, story, people }: MemoryRowProps) {
  const { title, content, kind, scope, status, tags, pinned, fileRefs, source, updatedAt } = item
  const { createdById, decidedById, decidedAt, decisionComment } = item
  const nameOf = (id: string) => people[id] ?? 'a removed user'
  return (
    <li>
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
          <ChevronRight
            aria-hidden
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
          />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium group-open:break-words group-open:whitespace-normal">{title}</p>
            <p className="truncate text-xs text-muted-foreground tabular-nums">
              {[kind, story ? `${scope} ${story.key}` : scope, `updated ${day(updatedAt)}`].join(', ')}
            </p>
          </div>
          {pinned && <Badge variant="outline">pinned</Badge>}
          <Badge variant={status === 'proposed' ? 'default' : 'secondary'}>{status}</Badge>
        </summary>
        <div className="space-y-3 px-3 pb-3 text-sm sm:pl-9">
          {content ? (
            <p className="max-w-3xl break-words whitespace-pre-wrap">{content}</p>
          ) : (
            <p className="text-muted-foreground">It has only a title.</p>
          )}
          {tags.length > 0 && (
            <ul aria-label="Tags" className="flex flex-wrap gap-1">
              {tags.map((tag) => (
                <li key={tag} className="max-w-full">
                  <Badge variant="outline" className="max-w-full">
                    <span className="truncate">{tag}</span>
                  </Badge>
                </li>
              ))}
            </ul>
          )}
          {fileRefs.length > 0 && (
            <ul aria-label="Files" className="font-mono text-xs break-all">
              {fileRefs.map((ref) => (
                <li key={place(ref)}>{place(ref)}</li>
              ))}
            </ul>
          )}
          <div className="space-y-1 text-xs text-muted-foreground">
            {story && (
              <p>
                Story:{' '}
                <Link
                  href={`/projects/${projectKey}/stories/${story.number}`}
                  className="underline underline-offset-4 hover:text-foreground"
                >
                  {story.key} {story.title}
                </Link>
              </p>
            )}
            <p>
              Source: {SOURCES[source]}
              {createdById && `, by ${nameOf(createdById)}`}
            </p>
            {decidedAt && (
              <p className="break-words">
                Decided {day(decidedAt)} by {decidedById ? nameOf(decidedById) : 'a removed user'}
                {decisionComment && `: ${decisionComment}`}
              </p>
            )}
          </div>
          <MemoryActions projectKey={projectKey} item={item} controls={controlsOf(actor, item, story)} />
        </div>
      </details>
    </li>
  )
}
