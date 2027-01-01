'use client'
// The repositories that somebody can link, to search and choose from. GitHub and the connections decide what is in it.
import { RepositoryChoicesSchema, type RepositoryChoice, type RepositoryChoices } from '@adlc/contracts'
import { Lock } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { requestApi } from '../../../../../lib/callApi.ts'
import { minute } from '../../../../../lib/format.ts'
import { cn } from '../../../../../lib/utils.ts'
import { GitHubProblem } from './GitHubProblem.tsx'
import { addressOf, choicesPath, noteOf, withPage } from './repositoryChoices.ts'

/** How long somebody stops typing before it searches. */
const PAUSE_MS = 300

interface RepositoryPickerProps {
  projectKey: string
  chosen: RepositoryChoice | null
  onChoose: (choice: RepositoryChoice) => void
  /** Where to come back to after connecting GitHub. */
  returnTo: string
}

export function RepositoryPicker({ projectKey, chosen, onChoose, returnTo }: RepositoryPickerProps) {
  const id = useId()
  const [search, setSearch] = useState('')
  /** A new object asks again, also for the same page. */
  const [asked, setAsked] = useState({ page: 1 })
  const [list, setList] = useState<RepositoryChoices | null>(null)
  const [refusal, setRefusal] = useState<{ problem: string; code: string | null } | null>(null)
  const [busy, setBusy] = useState(true)
  const started = useRef(false)

  const again = (page: number) => {
    setBusy(true)
    setAsked({ page })
  }

  useEffect(() => {
    const { page } = asked
    let late = false
    // The first list, and another page, need not wait for somebody who types.
    const wait = started.current && page === 1 ? PAUSE_MS : 0
    const timer = setTimeout(async () => {
      started.current = true
      const answer = await requestApi('GET', choicesPath(projectKey, search, page), { schema: RepositoryChoicesSchema })
      if (late) return
      setBusy(false)
      if (answer.problem !== undefined) return setRefusal(answer)
      setRefusal(null)
      setList((shown) => withPage(page === 1 ? null : shown, answer.data))
    }, wait)
    return () => {
      late = true
      clearTimeout(timer)
    }
  }, [projectKey, search, asked])

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Your repositories</Label>
      {refusal && (
        <>
          <GitHubProblem problem={refusal.problem} code={refusal.code} returnTo={returnTo} />
          {refusal.code !== 'github_authorization_required' && (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => again(asked.page)}>
              Try again
            </Button>
          )}
        </>
      )}
      {(list || !refusal) && (
        <Choices
          id={id}
          search={search}
          list={list}
          busy={busy}
          chosen={chosen}
          onChoose={onChoose}
          onSearch={(text) => {
            setSearch(text)
            again(1)
          }}
          onMore={() => again(asked.page + 1)}
        />
      )}
    </div>
  )
}

interface ChoicesProps extends Pick<RepositoryPickerProps, 'chosen' | 'onChoose'> {
  id: string
  search: string
  /** Null until the first answer. */
  list: RepositoryChoices | null
  busy: boolean
  onSearch: (text: string) => void
  onMore: () => void
}

export function Choices({ id, search, list, busy, chosen, onChoose, onSearch, onMore }: ChoicesProps) {
  if (list && list.sources.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        The organization has no Git connection, so there is no list. An org admin adds one in Settings. Until then, give
        the address of a public repository below.
      </p>
    )
  }
  const notes = (list?.sources ?? []).flatMap((source) => noteOf(source) ?? [])
  const left = list ? list.total - list.repositories.length : 0
  return (
    <>
      <Input
        id={id}
        type="search"
        placeholder="Search by owner or name"
        value={search}
        maxLength={200}
        onChange={({ target }) => onSearch(target.value)}
      />
      <p role="status" className="text-xs text-muted-foreground">
        {busy
          ? 'Asking GitHub...'
          : list &&
            (list.total === 0 ? 'Nothing found.' : list.total === 1 ? '1 repository' : `${list.total} repositories`)}
      </p>
      {list && list.total > 0 && (
        <div className="max-h-56 overflow-y-auto rounded-lg border border-input p-1" aria-busy={busy}>
          <ul aria-label="Repositories">
            {list.repositories.map((one) => {
              const isChosen = chosen !== null && addressOf(chosen) === addressOf(one)
              return (
                <li key={addressOf(one)}>
                  <button
                    type="button"
                    aria-pressed={isChosen}
                    onClick={() => onChoose(one)}
                    className={cn(
                      'flex w-full flex-wrap items-center gap-x-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50',
                      isChosen && 'bg-accent font-medium',
                    )}
                  >
                    <span className="min-w-0 break-all">{`${one.owner}/${one.name}`}</span>
                    <Badge variant="secondary">
                      {one.private && <Lock aria-hidden />}
                      {one.private ? 'Private' : 'Public'}
                    </Badge>
                    <span className="ml-auto text-xs font-normal text-muted-foreground tabular-nums">
                      {one.changedAt ? `changed ${minute(one.changedAt)}` : 'no commits yet'}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          {left > 0 && (
            <Button type="button" variant="ghost" size="sm" className="w-full" disabled={busy} onClick={onMore}>
              Show more ({left} left)
            </Button>
          )}
        </div>
      )}
      {list?.cut && (
        <p className="text-xs text-muted-foreground">
          GitHub has more than are listed here. Give the address of the others.
        </p>
      )}
      {notes.map(({ text, link }) => (
        <p key={text} className="text-xs text-muted-foreground">
          {text}
          {link && (
            <>
              {' '}
              <a href={link.href} target="_blank" rel="noreferrer" className="underline underline-offset-4">
                {link.label}
                <span className="sr-only"> (in a new tab)</span>
              </a>
            </>
          )}
        </p>
      ))}
    </>
  )
}
