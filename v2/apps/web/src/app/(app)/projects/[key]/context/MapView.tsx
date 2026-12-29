'use client'
// One file or symbol with what uses it and what it uses. The picture and the list below it say the same: the picture is
// for a quick look, the list has everything and works with a keyboard and a screen reader.
import { CodeNeighboursSchema, RepoPathSchema, type CodeNeighbour, type CodeNeighbours } from '@adlc/contracts'
import { Waypoints } from 'lucide-react'
import Link from 'next/link.js'
import { useRouter } from 'next/navigation.js'
import { useState, useTransition, type FormEvent } from 'react'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { Field } from '../../../../../components/FormDialog.tsx'
import { RowListSkeleton } from '../../../../../components/RowList.tsx'
import { SearchSelect } from '../../../../../components/SearchSelect.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { useApiData } from '../../../../../hooks/use-api-data.ts'
import { queryOf } from '../../../../../lib/forms.ts'
import { contextHref, counted, placeHref, relationsOf, shortened, type Relation } from './context.ts'
import { Problem } from './SearchView.tsx'

const LINK = 'underline underline-offset-4 hover:no-underline'

interface MapViewProps {
  projectKey: string
  path: string | null
  symbol: string | null
}

export function MapView({ projectKey, path, symbol }: MapViewProps) {
  return (
    <div className="space-y-6">
      <FileForm key={path} projectKey={projectKey} path={path} />
      {path ? (
        <Around projectKey={projectKey} path={path} symbol={symbol} />
      ) : (
        <EmptyState icon={Waypoints} title="Pick a place in the code">
          Type the path of a file, or open the map from a result in{' '}
          <Link href={contextHref(projectKey, { view: 'search' })} className={LINK}>
            Search
          </Link>
          . You then see what uses it, what it uses, and which tests cover it.
        </EmptyState>
      )}
    </div>
  )
}

function FileForm({ projectKey, path }: { projectKey: string; path: string | null }) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  const [error, setError] = useState<string>()

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const file = RepoPathSchema.safeParse(String(new FormData(event.currentTarget).get('path')).trim())
    setError(file.success ? undefined : 'Give the path of a file, starting at the root of the repository.')
    if (!file.success) return
    startTransition(() => router.push(contextHref(projectKey, { view: 'map', path: file.data }), { scroll: false }))
  }

  return (
    <form onSubmit={submit} noValidate className="max-w-xl">
      <Field id="context-file" label="File" error={error}>
        {(control) => (
          <div className="flex gap-2">
            <Input
              {...control}
              name="path"
              className="font-mono"
              placeholder="src/payments/service.ts"
              defaultValue={path ?? ''}
            />
            <Button type="submit" variant="outline" disabled={busy}>
              Show
            </Button>
          </div>
        )}
      </Field>
    </form>
  )
}

function Around({ projectKey, path, symbol }: { projectKey: string; path: string; symbol: string | null }) {
  const query = queryOf({ path, symbol })
  const { data, problem, retry } = useApiData(
    `/projects/${projectKey}/context/neighbours${query}`,
    CodeNeighboursSchema,
  )
  if (problem) return <Problem problem={problem} retry={retry} />
  if (!data) return <RowListSkeleton label="Loading the map" />
  return <Neighbours projectKey={projectKey} data={data} />
}

const symbolName = ({ container, name }: CodeNeighbours['symbols'][number]) =>
  container ? `${container}.${name}` : name

export function Neighbours({ projectKey, data }: { projectKey: string; data: CodeNeighbours }) {
  const router = useRouter()
  const { path, symbol, symbols, neighbours, truncated, branch, commitSha, blobSha } = data
  const relations = relationsOf(neighbours)
  // The same name can be there twice, such as a type and a value.
  const items = [...new Set(symbols.map(symbolName))].map((name) => ({ value: name, label: name }))
  const own = symbols.find((one) => symbolName(one) === symbol)
  const lines = own && { startLine: own.startLine, endLine: own.endLine }
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 space-y-1">
          <h3 className="font-mono text-sm font-medium break-all">
            <Link href={placeHref(projectKey, data, { path, blobSha, ...lines })} className="hover:underline">
              {path}
            </Link>
          </h3>
          <p className="text-xs text-muted-foreground tabular-nums">
            {symbol ?? 'The whole file'}, in {branch} at {commitSha.slice(0, 7)},{' '}
            {counted(neighbours.length, 'relation')}
            {truncated && '. There are more than are shown'}.
          </p>
        </div>
        {items.length > 0 && (
          <div className="flex w-full flex-col gap-2 sm:w-72">
            <Label htmlFor="context-symbol">Function, class or table</Label>
            <SearchSelect
              id="context-symbol"
              what="symbol"
              items={items}
              value={items.find(({ value }) => value === symbol) ?? null}
              onChange={(item) =>
                router.push(contextHref(projectKey, { view: 'map', path, symbol: item?.value ?? null }), {
                  scroll: false,
                })
              }
              placeholder="The whole file"
              empty="No symbol matches."
            />
          </div>
        )}
      </div>
      {relations.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing is known that uses it or that it uses. Relations are known for TypeScript, JavaScript and Python.
        </p>
      ) : (
        <>
          <Picture projectKey={projectKey} data={data} relations={relations} />
          <div className="grid items-start gap-6 lg:grid-cols-2">
            {relations.map((relation) => (
              <List
                key={`${relation.side} ${relation.title}`}
                projectKey={projectKey}
                data={data}
                relation={relation}
              />
            ))}
          </div>
        </>
      )}
    </div>
  )
}

const fileOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const nameOf = ({ path, symbol }: Pick<CodeNeighbour, 'path' | 'symbol'>) => symbol ?? fileOf(path)
const keyOf = ({ kind, direction, path, symbol, of }: CodeNeighbour) => [kind, direction, path, symbol, of].join(' ')

/** The map again, with this place in the middle. */
const mapOf = (projectKey: string, { path, symbol, lines }: CodeNeighbour) =>
  // A route has a name, but is no symbol that can be asked for.
  contextHref(projectKey, { view: 'map', path, symbol: lines ? symbol : null })

function List({ projectKey, data, relation }: { projectKey: string; data: CodeNeighbours; relation: Relation }) {
  return (
    <section aria-label={relation.title} className="min-w-0 space-y-2">
      <h4 className="text-sm font-medium">
        {relation.title}{' '}
        <span className="font-normal text-muted-foreground tabular-nums">{relation.neighbours.length}</span>
      </h4>
      <ul className="divide-y divide-border/60 rounded-md border bg-card/80">
        {relation.neighbours.map((one) => {
          const at = one.lines && { startLine: one.lines.start, endLine: one.lines.end }
          return (
            <li key={keyOf(one)} className="flex items-start justify-between gap-3 px-3 py-2">
              <div className="min-w-0 space-y-0.5">
                <p className="font-mono text-sm break-all">
                  <Link href={mapOf(projectKey, one)} className="hover:underline">
                    {nameOf(one)}
                  </Link>
                </p>
                <p className="text-xs break-all text-muted-foreground tabular-nums">
                  <Link href={placeHref(projectKey, data, { ...one, ...at })} className={LINK}>
                    {one.path}
                    {one.lines && `:${one.lines.start}`}
                  </Link>
                  {one.of && one.of !== data.symbol && `, about ${one.of}`}
                  {one.kind === 'changes_with' && `, ${one.times} times in one commit`}
                </p>
              </div>
              {one.certainty === 'likely' && <Badge variant="outline">likely</Badge>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// The picture. Its sizes are those of the drawing, which then scales with the page.
const WIDTH = 960
const BOX = { width: 270, height: 40 }
const STEP = 52
const SHOWN = 8
const LETTERS = 32

function Picture({ projectKey, data, relations }: { projectKey: string; data: CodeNeighbours; relations: Relation[] }) {
  // A place can have several relations. One box is enough.
  const boxesOf = (side: Relation['side']) => {
    const all = relations.filter((one) => one.side === side)
    const boxes = new Map(
      all.flatMap(({ title, neighbours }) => neighbours.map((one) => [`${one.path} ${one.symbol}`, { title, one }])),
    )
    return { shown: [...boxes.values()].slice(0, SHOWN), more: Math.max(0, boxes.size - SHOWN) }
  }
  const left = boxesOf('left')
  const right = boxesOf('right')
  const rows = Math.max(left.shown.length + (left.more ? 1 : 0), right.shown.length + (right.more ? 1 : 0), 1)
  const height = rows * STEP + 8
  const middle = { x: (WIDTH - BOX.width) / 2, y: (height - BOX.height) / 2 }
  if (left.shown.length + right.shown.length === 0) return null

  const side = ({ shown, more }: typeof left, x: number, isLeft: boolean) => {
    const top = (height - (shown.length + (more ? 1 : 0)) * STEP) / 2 + (STEP - BOX.height) / 2
    const from = { x: isLeft ? x + BOX.width : middle.x + BOX.width, to: isLeft ? middle.x : x }
    const half = (from.x + from.to) / 2
    const center = height / 2
    return (
      <>
        {shown.map(({ title, one }, i) => {
          const y = top + i * STEP
          const at = y + BOX.height / 2
          const [start, end] = isLeft ? [at, center] : [center, at]
          return (
            <g key={`${one.path} ${one.symbol}`}>
              <path
                d={`M ${from.x} ${start} C ${half} ${start}, ${half} ${end}, ${from.to} ${end}`}
                className="fill-none stroke-muted-foreground/50"
                strokeDasharray={one.certainty === 'likely' ? '4 4' : undefined}
              />
              <Link href={mapOf(projectKey, one)} tabIndex={-1} className="group/box">
                <Box x={x} y={y} name={nameOf(one)} about={one.symbol ? `${title}, in ${fileOf(one.path)}` : title} />
              </Link>
            </g>
          )
        })}
        {more > 0 && (
          <text
            x={x + BOX.width / 2}
            y={top + shown.length * STEP + BOX.height / 2}
            textAnchor="middle"
            className="fill-muted-foreground text-xs"
          >
            and {more} more below
          </text>
        )}
      </>
    )
  }
  return (
    <div aria-hidden className="rounded-xl border bg-card/60 p-4 max-md:hidden">
      <svg viewBox={`0 0 ${WIDTH} ${height}`} className="mx-auto w-full max-w-5xl">
        {side(left, 0, true)}
        {side(right, WIDTH - BOX.width, false)}
        <Box {...middle} name={data.symbol ?? nameOf({ path: data.path, symbol: null })} about="" isMiddle />
      </svg>
    </div>
  )
}

function Box(props: { x: number; y: number; name: string; about: string; isMiddle?: boolean }) {
  const { x, y, name, about, isMiddle = false } = props
  return (
    <>
      <rect
        x={x + 0.5}
        y={y + 0.5}
        width={BOX.width - 1}
        height={BOX.height - 1}
        rx={8}
        className={
          isMiddle
            ? 'fill-indigo-500/15 stroke-indigo-500'
            : 'fill-card stroke-border group-hover/box:stroke-foreground'
        }
      />
      <text x={x + 10} y={y + (about ? 17 : 24)} className="fill-foreground font-mono text-xs">
        {shortened(name, LETTERS)}
      </text>
      {about && (
        <text x={x + 10} y={y + 32} className="fill-muted-foreground text-[10px]">
          {shortened(about, 48)}
        </text>
      )}
    </>
  )
}
