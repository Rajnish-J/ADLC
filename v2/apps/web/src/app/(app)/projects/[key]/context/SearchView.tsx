'use client'
// One search over the code and the memory of the project. What is looked for is in the address.
import { CodeSearchResultSchema, MemorySearchSchema, type CodeSearchResult } from '@adlc/contracts'
import { Search } from 'lucide-react'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { useTransition, type FormEvent, type ReactNode } from 'react'
import { Row, RowList, RowListSkeleton } from '../../../../../components/RowList.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { useApiData } from '../../../../../hooks/use-api-data.ts'
import { queryOf } from '../../../../../lib/forms.ts'
import { contextHref, counted, placeHref, placeText } from './context.ts'

const CODE_SHOWN = 30
const MEMORY_SHOWN = 10

export function SearchView({ projectKey, q }: { projectKey: string; q: string | null }) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = String(new FormData(event.currentTarget).get('q')).trim()
    startTransition(() => router.push(contextHref(projectKey, { view: 'search', q: text || null }), { scroll: false }))
  }

  return (
    <div className="space-y-6">
      <form role="search" onSubmit={search} aria-busy={busy} className="max-w-xl space-y-2">
        <Label htmlFor="context-search">Search the code and the memory</Label>
        <div className="flex gap-2">
          {/* A new key takes over the text of the address, for example after Back. */}
          <Input
            key={q}
            id="context-search"
            name="q"
            type="search"
            maxLength={1_000}
            placeholder="PaymentService.charge, or: where do we send mails?"
            defaultValue={q ?? ''}
          />
          <Button type="submit" variant="outline" size="icon" aria-label="Search" title="Search">
            <Search aria-hidden />
          </Button>
        </div>
      </form>
      {q === null ? (
        <p className="text-sm text-muted-foreground">
          Finds functions, classes, tables and files by their name, by words in them and by what they do. It is the same
          search that agents use.
        </p>
      ) : (
        <>
          <CodeHits projectKey={projectKey} q={q} />
          <MemoryHits projectKey={projectKey} q={q} />
        </>
      )}
    </div>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="space-y-2">
      <h3 className="text-base font-medium">{title}</h3>
      {children}
    </section>
  )
}

export function Problem({ problem, retry }: { problem: string; retry: () => void }) {
  return (
    <div role="alert" className="space-y-2 text-sm text-destructive">
      <p>{problem}</p>
      <Button variant="outline" size="sm" onClick={retry}>
        Try again
      </Button>
    </div>
  )
}

function CodeHits({ projectKey, q }: { projectKey: string; q: string }) {
  const query = queryOf({ q, limit: CODE_SHOWN })
  const { data, problem, retry } = useApiData(`/projects/${projectKey}/context/search${query}`, CodeSearchResultSchema)
  return (
    <Part title="Code">
      {problem ? (
        <Problem problem={problem} retry={retry} />
      ) : data ? (
        <CodeRows projectKey={projectKey} result={data} />
      ) : (
        <RowListSkeleton label="Searching the code" />
      )}
    </Part>
  )
}

export function CodeRows({ projectKey, result }: { projectKey: string; result: CodeSearchResult }) {
  const { hits, branch, commitSha, search } = result
  if (hits.length === 0) return <p className="text-sm text-muted-foreground">No code matches.</p>
  return (
    <>
      <p role="status" className="text-xs text-muted-foreground tabular-nums">
        {counted(hits.length, 'result')}, best first, in {branch} at {commitSha.slice(0, 7)}, found by{' '}
        {search === 'hybrid' ? 'words, names and meaning' : 'words and names'}.
      </p>
      <ul className="divide-y divide-border/60 rounded-md border bg-card/80">
        {hits.map((hit) => (
          <li
            key={`${placeText(hit)} ${hit.symbol}`}
            className="flex flex-col gap-2 px-3 py-2 sm:flex-row sm:items-start sm:justify-between"
          >
            <div className="min-w-0 space-y-1">
              <p className="font-mono text-sm break-all">
                <Link href={placeHref(projectKey, { branch, commitSha }, hit)} className="hover:underline">
                  {placeText(hit)}
                </Link>
              </p>
              <p className="line-clamp-2 font-mono text-xs break-all">{hit.signature}</p>
              <p className="text-xs break-words text-muted-foreground">{hit.reasons.join('; ')}</p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {hit.kind && <Badge variant="outline">{hit.kind}</Badge>}
              <Link
                href={contextHref(projectKey, { view: 'map', path: hit.path, symbol: hit.symbol })}
                className="text-xs text-muted-foreground underline underline-offset-4 hover:no-underline"
                aria-label={`Show ${hit.symbol ?? hit.path} on the map`}
              >
                Map
              </Link>
            </div>
          </li>
        ))}
      </ul>
    </>
  )
}

function MemoryHits({ projectKey, q }: { projectKey: string; q: string }) {
  const query = queryOf({ q, limit: MEMORY_SHOWN })
  const { data, problem, retry } = useApiData(`/projects/${projectKey}/memory/search${query}`, MemorySearchSchema)
  return (
    <Part title="Memory">
      {problem ? (
        <Problem problem={problem} retry={retry} />
      ) : !data ? (
        <RowListSkeleton label="Searching the memory" />
      ) : data.results.length === 0 ? (
        <p className="text-sm text-muted-foreground">No memory matches.</p>
      ) : (
        <RowList>
          {data.results.map(({ item }) => (
            <Row
              key={item.id}
              title={item.title}
              href={`/projects/${projectKey}/memory${queryOf({ q: item.title.slice(0, 1_000) })}`}
              meta={item.content}
            >
              <Badge variant="outline">{item.kind}</Badge>
              <Badge variant={item.status === 'proposed' ? 'default' : 'secondary'}>{item.status}</Badge>
            </Row>
          ))}
        </RowList>
      )}
    </Part>
  )
}
