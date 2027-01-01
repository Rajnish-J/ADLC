'use client'
// Searches and shows the projects, as cards or as a table. The API returns every project at once, so all of it happens here.
import type { ProjectDetails } from '@adlc/contracts'
import { Columns3, LayoutGrid, SearchX, Table2 } from 'lucide-react'
import { useState } from 'react'
import { EmptyState } from '../../../components/EmptyState.tsx'
import { Button } from '../../../components/ui/button.tsx'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu.tsx'
import { Input } from '../../../components/ui/input.tsx'
import { ProjectCards } from '../ProjectCards.tsx'
import { filterProjects } from './filterProjects.ts'
import {
  COLUMN_NAMES,
  COLUMNS,
  parseView,
  sortedBy,
  sortProjects,
  viewCookie,
  type ProjectsView,
} from './projectsView.ts'
import { ProjectsTable } from './ProjectsTable.tsx'

interface ProjectSearchProps {
  projects: ProjectDetails[]
  /** What the person chose before. */
  savedView?: ProjectsView
  initial?: string
}

/** What was chosen since the page was opened. Next.js can show this page again as the server sent it before. */
let chosen: ProjectsView | null = null

const LAYOUTS = [
  { layout: 'cards', label: 'Cards', Icon: LayoutGrid },
  { layout: 'table', label: 'Table', Icon: Table2 },
] as const

export function ProjectSearch({ projects, savedView = parseView(undefined), initial = '' }: ProjectSearchProps) {
  const [search, setSearch] = useState(initial)
  const [view, setView] = useState(chosen ?? savedView)
  if (projects.length === 0) return <ProjectCards projects={projects} />
  const found = filterProjects(projects, search)
  const isTable = view.layout === 'table'

  function change(next: ProjectsView) {
    chosen = next
    setView(next)
    document.cookie = viewCookie(next)
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Search projects"
          placeholder="Search by name, key or description"
          className="max-w-sm min-w-0 flex-1 basis-56"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div role="group" aria-label="Show as" className="flex rounded-lg border p-0.5">
          {LAYOUTS.map(({ layout, label, Icon }) => (
            <Button
              key={layout}
              size="sm"
              variant={view.layout === layout ? 'secondary' : 'ghost'}
              aria-pressed={view.layout === layout}
              onClick={() => change({ ...view, layout })}
            >
              <Icon aria-hidden /> {label}
            </Button>
          ))}
        </div>
        {isTable && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" />}>
              <Columns3 aria-hidden /> Columns
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {COLUMNS.map((column) => (
                <DropdownMenuCheckboxItem
                  key={column}
                  checked={view.columns.includes(column)}
                  onCheckedChange={(checked) =>
                    change({
                      ...view,
                      columns: COLUMNS.filter((one) => (one === column ? checked : view.columns.includes(one))),
                    })
                  }
                >
                  {COLUMN_NAMES[column]}
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <p role="status" className="sr-only">
        {search.trim() && `${found.length} of ${projects.length} projects match`}
      </p>
      {found.length === 0 ? (
        <div className="flex flex-col items-center gap-3">
          <div className="w-full">
            <EmptyState icon={SearchX} title="No project matches">
              Nothing matches &quot;{search.trim()}&quot;.
            </EmptyState>
          </div>
          <Button variant="outline" onClick={() => setSearch('')}>
            Clear search
          </Button>
        </div>
      ) : isTable ? (
        <ProjectsTable
          projects={sortProjects(found, view)}
          view={view}
          onSort={(column) => change(sortedBy(view, column))}
        />
      ) : (
        <ProjectCards projects={found} />
      )}
    </>
  )
}
