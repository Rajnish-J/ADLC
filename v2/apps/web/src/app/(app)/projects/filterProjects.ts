import type { ProjectDetails } from '@adlc/contracts'

/** The projects whose name, key or description holds every word of the search. */
export function filterProjects(projects: ProjectDetails[], search: string): ProjectDetails[] {
  const wanted = search.toLowerCase().split(/\s+/).filter(Boolean)
  return projects.filter(({ project }) => {
    const text = `${project.name} ${project.key} ${project.description}`.toLowerCase()
    return wanted.every((word) => text.includes(word))
  })
}
