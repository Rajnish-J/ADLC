'use client'
// Every entry as it was recorded. A row opens to its old and new values. Where there is little room it is a list.
import type { AuditEntry } from '@adlc/contracts'
import { ChevronDown } from 'lucide-react'
import { Fragment, useState } from 'react'
import { Row, RowList } from '../../../../../components/RowList.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../../../../components/ui/table.tsx'
import { minute } from '../../../../../lib/format.ts'
import { cn } from '../../../../../lib/utils.ts'
import { actionWords, actorName, changesOf, kindWords } from './activity.ts'
import type { EntriesProps } from './ActivityFeed.tsx'

export function AuditTable({ entries, names }: EntriesProps) {
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set())
  const toggle = (id: number) => setOpen(new Set(open.has(id) ? [...open].filter((one) => one !== id) : [...open, id]))
  const toggleOf = ({ id, action }: AuditEntry) => (
    <Button
      variant="ghost"
      size="icon"
      aria-expanded={open.has(id)}
      aria-label={`Details of ${actionWords(action)}`}
      title="Details"
      onClick={() => toggle(id)}
    >
      <ChevronDown aria-hidden className={cn('motion-safe:transition-transform', open.has(id) && 'rotate-180')} />
    </Button>
  )
  return (
    <div className="@container">
      <div className="overflow-hidden rounded-xl border bg-card/80 @max-3xl:hidden">
        <Table className="table-fixed">
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="w-44">Time</TableHead>
              <TableHead>Person</TableHead>
              <TableHead>Action</TableHead>
              <TableHead className="w-28">Changed</TableHead>
              <TableHead className="w-32">From</TableHead>
              <TableHead className="w-14">
                <span className="sr-only">Details</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {entries.map((entry) => (
              <Fragment key={entry.id}>
                <TableRow>
                  <TableCell className="text-muted-foreground tabular-nums">{minute(entry.createdAt)}</TableCell>
                  <TableCell className="truncate font-medium">{actorName(entry, names)}</TableCell>
                  <TableCell className="truncate">{actionWords(entry.action)}</TableCell>
                  <TableCell className="truncate text-muted-foreground">{kindWords(entry.targetType)}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{entry.client}</Badge>
                  </TableCell>
                  <TableCell className="text-right">{toggleOf(entry)}</TableCell>
                </TableRow>
                {open.has(entry.id) && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={6}>
                      <Details entry={entry} />
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="@3xl:hidden">
        <RowList>
          {entries.map((entry) => (
            <Fragment key={entry.id}>
              <Row title={actionWords(entry.action)} meta={`${actorName(entry, names)}, ${minute(entry.createdAt)}`}>
                {toggleOf(entry)}
              </Row>
              {open.has(entry.id) && (
                <li className="px-3 py-2">
                  <Details entry={entry} />
                </li>
              )}
            </Fragment>
          ))}
        </RowList>
      </div>
    </div>
  )
}

const Value = ({ children }: { children: string | undefined }) =>
  children === undefined ? <span className="text-muted-foreground">none</span> : children || '""'

/** The values as recorded, for whoever has to look something up. */
export function Details({ entry }: { entry: AuditEntry }) {
  return (
    <dl className="grid gap-x-4 gap-y-1 text-xs break-words sm:grid-cols-[10rem_minmax(0,1fr)]">
      <dt className="text-muted-foreground">target id</dt>
      <dd className="font-mono">{entry.targetId}</dd>
      {changesOf(entry).map(({ name, before, after }) => (
        <Fragment key={name}>
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="font-mono whitespace-pre-wrap">
            {before !== undefined && (
              <>
                <Value>{before}</Value>
                <span className="text-muted-foreground"> changed to </span>
              </>
            )}
            <Value>{after}</Value>
          </dd>
        </Fragment>
      ))}
    </dl>
  )
}
