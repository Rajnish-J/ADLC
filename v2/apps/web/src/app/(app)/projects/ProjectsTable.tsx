'use client'
import type { ProjectDetails } from '@adlc/contracts'
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import Link from 'next/link.js'
import type { ReactNode } from 'react'
import { Badge } from '../../../components/ui/badge.tsx'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '../../../components/ui/table.tsx'
import { day } from '../../../lib/format.ts'
import { COLUMN_NAMES, SORTABLE, type Column, type ProjectsView, type SortBy } from './projectsView.ts'

interface ProjectsTableProps {
  /** In the order to show. */
  projects: ProjectDetails[]
  view: ProjectsView
  onSort: (column: SortBy) => void
}

const CELLS: Record<Column, (details: ProjectDetails) => ReactNode> = {
  key: ({ project }) => <span className="font-mono text-xs">{project.key}</span>,
  role: ({ role }) => <Badge variant="secondary">{role ?? 'org admin'}</Badge>,
  description: ({ project }) => (
    <span className="line-clamp-2 max-w-md min-w-48 text-muted-foreground">
      {project.description || 'No description.'}
    </span>
  ),
  created: ({ project }) => <span className="text-muted-foreground tabular-nums">{day(project.createdAt)}</span>,
}

export function ProjectsTable({ projects, view, onSort }: ProjectsTableProps) {
  const { columns, sortBy, descending } = view
  return (
    // On a phone it moves sideways. It can have the focus, so that the arrow keys move it too.
    <div
      role="region"
      aria-label="Table of projects"
      tabIndex={0}
      className="overflow-x-auto rounded-md border bg-card/80 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <Table>
        <caption className="sr-only">Projects, with a link to each one</caption>
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {(['name', ...columns] as const).map((column) => {
              const sortable = SORTABLE.find((one) => one === column)
              if (!sortable) return <TableHead key={column}>{COLUMN_NAMES[column]}</TableHead>
              const isSorted = sortBy === sortable
              const Icon = !isSorted ? ChevronsUpDown : descending ? ArrowDown : ArrowUp
              return (
                <TableHead
                  key={column}
                  className="whitespace-nowrap"
                  aria-sort={isSorted ? (descending ? 'descending' : 'ascending') : 'none'}
                >
                  <button
                    type="button"
                    onClick={() => onSort(sortable)}
                    className="-mx-1 inline-flex items-center gap-1 rounded-sm px-1 py-1 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {COLUMN_NAMES[column]}
                    <Icon aria-hidden className={`size-3.5 ${isSorted ? '' : 'opacity-50'}`} />
                  </button>
                </TableHead>
              )
            })}
          </TableRow>
        </TableHeader>
        <TableBody>
          {projects.map((details) => (
            <TableRow key={details.project.id}>
              <th scope="row" className="min-w-40 px-3 py-2 text-left align-middle font-medium break-words">
                <Link href={`/projects/${details.project.key}`} className="rounded-sm hover:underline">
                  {details.project.name}
                </Link>
              </th>
              {columns.map((column) => (
                <TableCell key={column}>{CELLS[column](details)}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
