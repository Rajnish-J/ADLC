'use client'
import { StoryActivityPageSchema, type StoryActivityPage } from '@adlc/contracts'
import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '../../../../../../components/ui/button.tsx'
import { callApi } from '../../../../../../lib/callApi.ts'
import { minute } from '../../../../../../lib/format.ts'
import { Part } from './Part.tsx'
import { describeActivity } from './story.ts'

/** Both pages as one. Entries can be in both, because a live refresh brings the newest page again. */
export function mergePages(newest: StoryActivityPage, loaded: StoryActivityPage | null): StoryActivityPage {
  if (!loaded) return newest
  const entries = new Map([...loaded.entries, ...newest.entries].map((entry) => [entry.id, entry]))
  const actors = new Map([...loaded.actors, ...newest.actors].map((actor) => [actor.id, actor]))
  return {
    entries: [...entries.values()].sort((a, b) => b.id - a.id),
    actors: [...actors.values()],
    nextCursor: loaded.nextCursor,
  }
}

interface StoryActivityProps {
  /** The address of the story at the API. */
  path: `/${string}`
  /** The newest entries. */
  page: StoryActivityPage
  /** Names of the project's members by id, for people an entry is about. */
  names: Record<string, string>
}

export function StoryActivity({ path, page, names }: StoryActivityProps) {
  /** Everything shown when older entries were last loaded. */
  const [loaded, setLoaded] = useState<StoryActivityPage | null>(null)
  const [busy, setBusy] = useState(false)
  const shown = mergePages(page, loaded)
  const actors = new Map(shown.actors.map(({ id, displayName }) => [id, displayName]))
  const nameOf = (id: string) => actors.get(id) ?? names[id] ?? 'a removed user'

  async function loadMore() {
    setBusy(true)
    const { data, problem } = await callApi('GET', `${path}/activity?before=${shown.nextCursor}`, {
      schema: StoryActivityPageSchema,
    })
    setBusy(false)
    if (problem !== undefined) toast.error(problem)
    else setLoaded(mergePages(shown, data))
  }

  return (
    <Part title="Activity">
      {shown.entries.length === 0 ? (
        <p className="text-sm text-muted-foreground">No activity yet.</p>
      ) : (
        <ol className="space-y-3">
          {shown.entries.map((entry) => (
            <li key={entry.id} className="text-sm">
              <p className="break-words">
                <span className="font-medium">
                  {entry.actorId ? (actors.get(entry.actorId) ?? 'A removed user') : 'The platform'}
                </span>{' '}
                {describeActivity(entry, nameOf)}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">{minute(entry.createdAt)}</p>
            </li>
          ))}
        </ol>
      )}
      {shown.nextCursor && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" disabled={busy} onClick={loadMore}>
            {busy ? 'Loading...' : 'Load more'}
          </Button>
        </div>
      )}
    </Part>
  )
}
