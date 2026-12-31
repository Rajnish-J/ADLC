'use client'
// One context package: its pieces in groups, why each is there, and what a person may do about them for the story.
import {
  ContextPackageWithTextsSchema,
  type CodePiece,
  type ContextChoice,
  type ContextChoiceKind,
  type ContextPackageWithTexts,
  type MemoryPiece,
} from '@adlc/contracts'
import { ChevronRight, PackageOpen } from 'lucide-react'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { useTransition } from 'react'
import { toast } from 'sonner'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { callApi } from '../../../../../lib/callApi.ts'
import { minute } from '../../../../../lib/format.ts'
import { queryOf } from '../../../../../lib/forms.ts'
import {
  byGroup,
  choiceFor,
  contextHref,
  counted,
  GROUPS,
  number,
  placeHref,
  placeText,
  purposeText,
  USES,
  type StoryRef,
} from './context.ts'

const LINK = 'underline underline-offset-4 hover:no-underline'

type Choose = (path: string, symbol: string, choice: ContextChoiceKind | null, said: string) => void

interface PackageViewProps {
  projectKey: string
  data: ContextPackageWithTexts
  /** The story of the package. Null when it has none, or when the story is gone. */
  story: StoryRef | null
  choices: ContextChoice[]
  /** Whether the person may pin pieces for the story, or leave them out. */
  mayChoose: boolean
}

export function PackageView({ projectKey, data, story, choices, mayChoose }: PackageViewProps) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  const { package: made, texts, uses } = data
  const { id, runId, purpose, task, branch, budget, tokens, pieces, leftOut } = made

  const choose: Choose = (path, symbol, choice, said) =>
    startTransition(async () => {
      if (!story) return
      const saved = await callApi('PUT', `/projects/${projectKey}/context/choices`, {
        body: { storyId: story.id, path, symbol, choice },
      })
      if (saved.problem !== undefined) {
        toast.error(saved.problem)
        return
      }
      if (runId) {
        // What a run got stays as it was.
        toast.success(`${said} It counts from the next package for ${story.key}.`)
        startTransition(() => router.refresh())
        return
      }
      const next = await callApi('POST', `/projects/${projectKey}/context/packages`, {
        body: { task, purpose, budget, branch, storyId: story.id },
        schema: ContextPackageWithTextsSchema,
      })
      if (next.problem === undefined) toast.success(said)
      else toast.error(`${said} The package could not be made again: ${next.problem}`)
      startTransition(() => {
        if (next.data) {
          router.replace(contextHref(projectKey, { package: next.data.package.id }), { scroll: false })
        } else router.refresh()
      })
    })

  return (
    <section aria-label="Context package" aria-busy={busy} className="space-y-6">
      <div className="space-y-2">
        <p role="status" className="text-sm">
          <span className="font-medium">{counted(pieces.length, 'piece')}</span>, about {number(tokens)} of{' '}
          {number(budget)} tokens{uses && ', as a step of a run got it'}
        </p>
        <div aria-hidden className="h-1.5 max-w-md overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-indigo-500"
            style={{ width: `${Math.min(100, (100 * tokens) / budget)}%` }}
          />
        </div>
        <p className="text-xs break-words text-muted-foreground tabular-nums">
          For {purposeText(purpose)}
          {made.story && `, ${made.story}`}, from {branch} at {made.commitSha.slice(0, 7)}, {minute(made.createdAt)}.{' '}
          {made.search === 'hybrid'
            ? 'Found by words, meaning and relations.'
            : 'Found by words and relations, not by meaning.'}
        </p>
        {!story && pieces.length > 0 && (
          <p className="text-xs text-muted-foreground">Pieces can be pinned or left out when a story is picked.</p>
        )}
      </div>

      {pieces.length === 0 && (
        <EmptyState icon={PackageOpen} title="Nothing fits this task">
          Name a file, a function or a word that is in the code, or look for it in{' '}
          <Link href={contextHref(projectKey, { view: 'search' })} className={LINK}>
            Search
          </Link>
          .
        </EmptyState>
      )}
      {byGroup(pieces).map(({ group, pieces }) => (
        <section key={group} aria-label={GROUPS[group].title} className="space-y-2">
          <div>
            <h3 className="text-base font-medium">{GROUPS[group].title}</h3>
            <p className="text-xs text-muted-foreground">{GROUPS[group].about}</p>
          </div>
          <ul className="divide-y divide-border/60 rounded-md border bg-card/80">
            {pieces.map(({ piece, at }) => (
              <li key={piece.type === 'code' ? `${placeText(piece)} ${piece.symbol}` : piece.memoryId}>
                {piece.type === 'code' ? (
                  <Code
                    projectKey={projectKey}
                    piece={piece}
                    from={made}
                    text={texts[at] ?? null}
                    use={uses?.[at]}
                    chosen={choiceFor(choices, piece)}
                    choose={mayChoose ? choose : null}
                    busy={busy}
                  />
                ) : (
                  <Memory projectKey={projectKey} piece={piece} text={texts[at] ?? null} />
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}

      {leftOut.count > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer">
            {counted(leftOut.count, 'more piece')} did not fit. An agent can ask for{' '}
            {leftOut.count === 1 ? 'it' : 'them'}.
          </summary>
          <ul className="mt-2 space-y-1 font-mono text-xs break-all text-muted-foreground">
            {leftOut.places.map((place) => (
              <li key={place}>{place}</li>
            ))}
            {leftOut.count > leftOut.places.length && (
              <li className="font-sans">and {number(leftOut.count - leftOut.places.length)} more</li>
            )}
          </ul>
        </details>
      )}
      {story && choices.length > 0 && (
        <Choices key={id} story={story} choices={choices} choose={mayChoose ? choose : null} busy={busy} />
      )}
    </section>
  )
}

interface CodeProps {
  projectKey: string
  piece: CodePiece
  from: ContextPackageWithTexts['package']
  text: string | null
  use: NonNullable<ContextPackageWithTexts['uses']>[number] | undefined
  chosen: ContextChoice | null
  /** Null when the person may not. */
  choose: Choose | null
  busy: boolean
}

function Code({ projectKey, piece, from, text, use, chosen, choose, busy }: CodeProps) {
  const { path, symbol, reasons, tokens, signatureOnly, certainty } = piece
  const name = symbol ?? path
  return (
    <div className="space-y-2 px-3 py-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="font-mono text-sm break-all">
            <Link href={placeHref(projectKey, from, piece)} className="hover:underline">
              {placeText(piece)}
            </Link>
          </p>
          {symbol && <p className="font-mono text-xs break-all">{symbol}</p>}
          <p className="text-xs break-words text-muted-foreground">{reasons.join('; ')}</p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {chosen?.choice === 'pin' && <Badge>pinned</Badge>}
          {chosen?.choice === 'remove' && <Badge variant="outline">left out from now on</Badge>}
          {certainty === 'likely' && <Badge variant="outline">likely</Badge>}
          {use && <Badge variant={use === 'changed' || use === 'opened' ? 'secondary' : 'outline'}>{USES[use]}</Badge>}
          <span className="text-xs text-muted-foreground tabular-nums">{number(tokens)} tokens</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Text text={text} label={signatureOnly ? 'Show the signature' : 'Show the code'} mono />
        <Link
          href={contextHref(projectKey, { view: 'map', path, symbol })}
          className={`text-xs text-muted-foreground ${LINK}`}
          aria-label={`Show ${name} on the map`}
        >
          Map
        </Link>
        {choose &&
          (chosen ? (
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              aria-label={`Take back the choice for ${name}`}
              onClick={() => choose(path, chosen.symbol, null, 'Choice taken back.')}
            >
              {chosen.choice === 'pin' ? 'Unpin' : 'Take back'}
            </Button>
          ) : (
            <>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                aria-label={`Pin ${name}`}
                onClick={() => choose(path, symbol ?? '', 'pin', 'Pinned.')}
              >
                {symbol ? 'Pin' : 'Pin the file'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={busy}
                aria-label={`Leave out ${name}`}
                onClick={() => choose(path, symbol ?? '', 'remove', 'Left out.')}
              >
                {symbol ? 'Leave out' : 'Leave the file out'}
              </Button>
            </>
          ))}
      </div>
    </div>
  )
}

function Memory({ projectKey, piece, text }: { projectKey: string; piece: MemoryPiece; text: string | null }) {
  return (
    <div className="space-y-2 px-3 py-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <p className="text-sm font-medium break-words">
            <Link
              href={`/projects/${projectKey}/memory${queryOf({ q: piece.title.slice(0, 1_000) })}`}
              className="hover:underline"
            >
              {piece.title}
            </Link>
          </p>
          <p className="text-xs break-words text-muted-foreground">{piece.reasons.join('; ')}</p>
        </div>
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{number(piece.tokens)} tokens</span>
      </div>
      <Text text={text} label="Show the text" />
    </div>
  )
}

/** The text of a piece, closed at first. */
function Text({ text, label, mono = false }: { text: string | null; label: string; mono?: boolean }) {
  if (text === null) return <p className="text-xs text-muted-foreground">Its text is no longer here.</p>
  return (
    // Open, it takes the whole row.
    <details className="group open:w-full">
      <summary className="flex w-fit cursor-pointer list-none items-center gap-1 text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
        <ChevronRight aria-hidden className="size-3.5 transition-transform group-open:rotate-90" />
        {label}
      </summary>
      <pre
        tabIndex={0}
        className={`mt-2 max-h-96 overflow-auto rounded-lg bg-muted/60 p-3 text-xs ${mono ? '' : 'font-sans whitespace-pre-wrap'}`}
      >
        {text}
      </pre>
    </details>
  )
}

interface ChoicesProps {
  story: StoryRef
  choices: ContextChoice[]
  choose: Choose | null
  busy: boolean
}

/** Everything chosen for the story, so that what was left out can come back. */
function Choices({ story, choices, choose, busy }: ChoicesProps) {
  return (
    <section aria-label={`Chosen for ${story.key}`} className="space-y-2">
      <div>
        <h3 className="text-base font-medium">Chosen for {story.key}</h3>
        <p className="text-xs text-muted-foreground">It counts for every package of this story, also in runs.</p>
      </div>
      <ul className="divide-y divide-border/60 rounded-md border bg-card/80">
        {choices.map(({ path, symbol, choice }) => (
          <li key={`${path} ${symbol}`} className="flex items-center justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <p className="font-mono text-sm break-all">{path}</p>
              <p className="font-mono text-xs break-all text-muted-foreground">{symbol || 'the whole file'}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Badge variant={choice === 'pin' ? 'default' : 'outline'}>
                {choice === 'pin' ? 'pinned' : 'left out'}
              </Badge>
              {choose && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  aria-label={`Take back: ${path} ${symbol}`.trim()}
                  onClick={() => choose(path, symbol, null, 'Choice taken back.')}
                >
                  Take back
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  )
}
