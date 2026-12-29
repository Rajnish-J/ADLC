import { RouteTabs } from '../../../../components/RouteTabs.tsx'
import { insightOf, INSIGHTS, type InsightLabel } from './insights.ts'

/** The second row of tabs, below Insights. */
export function InsightTabs({ projectKey, current }: { projectKey: string; current: InsightLabel }) {
  const href = (path: string) => `/projects/${projectKey}${path}`
  return (
    <RouteTabs
      nested
      label="Insights"
      tabs={INSIGHTS.map(({ label, path }) => ({ label, href: href(path) }))}
      current={href(insightOf(current).path)}
    />
  )
}
