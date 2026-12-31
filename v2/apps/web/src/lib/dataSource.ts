// Temporary: data source switch. Shows either the demo project or everything else in the lists across projects, to check
// what comes from GitHub. To remove it, search for "data source switch".
export const DATA_SOURCE_COOKIE = 'data_source'
export type DataSource = 'mock' | 'real'

/** The key of the project that `npm run db:seed` adds. */
const DEMO_KEY = 'DEMO'

/** Real unless the person chose otherwise, so that a new project always shows up. */
export const parseDataSource = (saved: string | undefined): DataSource => (saved === 'mock' ? 'mock' : 'real')

export const inSource = (source: DataSource, projectKey: string): boolean =>
  (projectKey === DEMO_KEY) === (source === 'mock')

/** The key of a story's project: DEMO for DEMO-42. */
export const projectKeyOf = (storyKey: string): string => storyKey.slice(0, storyKey.lastIndexOf('-'))

/** Whether an address belongs to a project of the other source, which the lists no longer show. */
export function isOtherSource(source: DataSource, pathname: string): boolean {
  const key = /^\/projects\/([^/]+)/.exec(pathname)?.[1]
  return key !== undefined && !inSource(source, decodeURIComponent(key).toUpperCase())
}
