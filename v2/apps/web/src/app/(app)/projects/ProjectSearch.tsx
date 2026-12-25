'use client'
// The API returns every project at once, so the search happens here.
import type { ProjectDetails } from '@adlc/contracts'
import { SearchX } from 'lucide-react'
import { useState } from 'react'
import { EmptyState } from '../../../components/EmptyState.tsx'
import { Button } from '../../../components/ui/button.tsx'
import { Input } from '../../../components/ui/input.tsx'
import { ProjectCards } from '../ProjectCards.tsx'
import { filterProjects } from './filterProjects.ts'

export function ProjectSearch({ projects, initial = '' }: { projects: ProjectDetails[]; initial?: string }) {
  const [search, setSearch] = useState(initial)
  if (projects.length === 0) return <ProjectCards projects={projects} />
  const found = filterProjects(projects, search)
  return (
    <>
      <Input
        type="search"
        aria-label="Search projects"
        placeholder="Search by name, key or description"
        className="max-w-sm"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <p role="status" className="sr-only">
        {search.trim() && `${found.length} of ${projects.length} projects match`}
      </p>
      {found.length > 0 ? (
        <ProjectCards projects={found} />
      ) : (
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
      )}
    </>
  )
}
