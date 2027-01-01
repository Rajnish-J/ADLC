// How the page of projects looks: cards or a table, which columns, and their order. It is kept in a cookie, so that the
// server already sends the right one. It holds nothing about the projects.
import { PROJECT_ROLES, type ProjectDetails } from '@adlc/contracts'
import { z } from 'zod'

export const VIEW_COOKIE = 'projects_view'

/** The columns beside the name, which is always there. */
export const COLUMNS = ['key', 'role', 'description', 'created'] as const
export type Column = (typeof COLUMNS)[number]
export const COLUMN_NAMES: Record<Column | 'name', string> = {
  name: 'Name',
  key: 'Key',
  role: 'My role',
  description: 'Description',
  created: 'Created',
}

export const SORTABLE = ['name', 'key', 'role', 'created'] as const
export type SortBy = (typeof SORTABLE)[number]

const ViewSchema = z.object({
  layout: z.enum(['cards', 'table']).catch('cards'),
  columns: z
    .array(z.string())
    .transform((given) => COLUMNS.filter((column) => given.includes(column)))
    .catch([...COLUMNS]),
  sortBy: z.enum(SORTABLE).catch('name'),
  descending: z.boolean().catch(false),
})
export type ProjectsView = z.infer<typeof ViewSchema>

/** What was kept. The usual view for everything that is missing or not known any more. */
export function parseView(saved: string | undefined): ProjectsView {
  try {
    return ViewSchema.parse(JSON.parse(decodeURIComponent(saved ?? '{}')))
  } catch {
    return ViewSchema.parse({})
  }
}

export const viewCookie = (view: ProjectsView): string =>
  `${VIEW_COOKIE}=${encodeURIComponent(JSON.stringify(view))}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`

/** Org admins come first, then the roles from the one that may do most. */
const rankOf = ({ role }: ProjectDetails) => (role === null ? -1 : PROJECT_ROLES.indexOf(role))

const COMPARE: Record<SortBy, (a: ProjectDetails, b: ProjectDetails) => number> = {
  name: (a, b) => a.project.name.localeCompare(b.project.name, 'en', { numeric: true, sensitivity: 'base' }),
  key: (a, b) => a.project.key.localeCompare(b.project.key, 'en'),
  role: (a, b) => rankOf(a) - rankOf(b),
  created: (a, b) => Date.parse(a.project.createdAt) - Date.parse(b.project.createdAt),
}

/** Those that are equal stay in the order of their names, whichever way the rest goes. */
export const sortProjects = (
  projects: readonly ProjectDetails[],
  { sortBy, descending }: Pick<ProjectsView, 'sortBy' | 'descending'>,
): ProjectDetails[] => projects.toSorted((a, b) => (descending ? -1 : 1) * COMPARE[sortBy](a, b) || COMPARE.name(a, b))

/** What a click on the head of a column does: sorts by it, or turns the order around. */
export const sortedBy = (view: ProjectsView, column: SortBy): ProjectsView => ({
  ...view,
  sortBy: column,
  descending: view.sortBy === column && !view.descending,
})
