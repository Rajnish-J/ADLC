import type { ProjectDetails } from '@adlc/contracts'
import { FolderKanban } from 'lucide-react'
import Link from 'next/link.js'
import { EmptyState } from '../../components/EmptyState.tsx'
import { Badge } from '../../components/ui/badge.tsx'
import { Skeleton } from '../../components/ui/skeleton.tsx'

const GRID = 'grid gap-4 sm:grid-cols-2 lg:grid-cols-3'

export function ProjectCards({ projects }: { projects: ProjectDetails[] }) {
  if (projects.length === 0) {
    return (
      <EmptyState icon={FolderKanban} title="No projects yet">
        Projects you create or are added to show up here. To see code from GitHub, create a project and link a
        repository on its Code tab.
      </EmptyState>
    )
  }
  return (
    <ul className={GRID}>
      {projects.map(({ project, role }) => (
        <li key={project.id}>
          {/* The whole card is one link, so one tab stop. */}
          <Link
            href={`/projects/${project.key}`}
            className="flex h-full flex-col gap-3 rounded-xl bg-card/80 p-4 shadow-sm ring-1 ring-foreground/10 backdrop-blur transition-colors hover:bg-indigo-500/5 hover:ring-indigo-500/50"
          >
            <span className="flex items-center justify-between gap-2">
              <span className="grid size-8 place-items-center rounded-lg bg-indigo-500/15 text-indigo-600 dark:text-indigo-300">
                <FolderKanban aria-hidden className="size-4" />
              </span>
              <Badge variant="secondary">{role ?? 'org admin'}</Badge>
            </span>
            <span className="flex flex-col gap-1">
              <h2 className="text-base font-medium break-words">{project.name}</h2>
              <span className="font-mono text-xs text-muted-foreground">{project.key}</span>
            </span>
            <p className="line-clamp-3 text-sm text-muted-foreground">{project.description || 'No description.'}</p>
          </Link>
        </li>
      ))}
    </ul>
  )
}

export function ProjectCardsSkeleton() {
  return (
    <div role="status" aria-busy className={GRID}>
      <span className="sr-only">Loading projects</span>
      {[1, 2, 3].map((n) => (
        <Skeleton key={n} aria-hidden className="h-40 rounded-xl" />
      ))}
    </div>
  )
}
