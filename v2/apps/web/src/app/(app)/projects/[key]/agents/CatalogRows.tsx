// The lists of agents and skills, and what is around them.
import type { Actor, CatalogSource, SkillList } from '@adlc/contracts'
import { Bot, GraduationCap, SearchX } from 'lucide-react'
import type { ReactNode } from 'react'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { PillLinks } from '../../../../../components/PillLinks.tsx'
import { Row, RowList } from '../../../../../components/RowList.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { AgentSwitch } from './AgentSwitch.tsx'
import { mayConfigure, type AgentEntry, type CatalogKind } from './catalog.ts'

export const SourceBadge = ({ source }: { source: CatalogSource }) => <Badge variant="secondary">{source}</Badge>

const IssuesBadge = ({ issues }: { issues: string[] }) =>
  issues.length > 0 && (
    <Badge variant="destructive">{issues.length === 1 ? '1 issue' : `${issues.length} issues`}</Badge>
  )

/** The switch between agents and skills, with the filters beside it. */
export function CatalogBar({
  projectKey,
  kind,
  children,
}: {
  projectKey: string
  kind: CatalogKind
  children: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="sm:order-last">
        <PillLinks
          label="Catalog"
          links={[
            { label: 'Agents', href: `/projects/${projectKey}/agents`, current: kind === 'agent' },
            { label: 'Skills', href: `/projects/${projectKey}/skills`, current: kind === 'skill' },
          ]}
        />
      </div>
      {children}
    </div>
  )
}

const NoMatch = ({ kind }: { kind: CatalogKind }) => (
  <EmptyState icon={SearchX} title={`No ${kind} matches`}>
    Change or clear the filters to see more.
  </EmptyState>
)

const details = (...parts: (string | null)[]) => parts.filter(Boolean).join(', ')

interface AgentRowsProps {
  projectKey: string
  actor: Actor
  agents: AgentEntry[]
  /** Whether the list is empty because of the filters. */
  filtered?: boolean
}

export function AgentRows({ projectKey, actor, agents, filtered = false }: AgentRowsProps) {
  if (agents.length === 0) {
    return filtered ? (
      <NoMatch kind="agent" />
    ) : (
      <EmptyState icon={Bot} title="No agents yet">
        The agents this project can use show up here.
      </EmptyState>
    )
  }
  return (
    <RowList>
      {agents.map((agent) => (
        <Row
          key={agent.id}
          title={agent.name}
          href={`/projects/${projectKey}/agents/${agent.id}`}
          meta={details(agent.stage, agent.branch, agent.description)}
        >
          <IssuesBadge issues={agent.issues} />
          {!agent.enabled && <Badge variant="outline">disabled</Badge>}
          <SourceBadge source={agent.source} />
          {mayConfigure(actor) && <AgentSwitch projectKey={projectKey} agent={agent} />}
        </Row>
      ))}
    </RowList>
  )
}

export function SkillRows({
  projectKey,
  skills,
  filtered = false,
}: SkillList & { projectKey: string; filtered?: boolean }) {
  if (skills.length === 0) {
    return filtered ? (
      <NoMatch kind="skill" />
    ) : (
      <EmptyState icon={GraduationCap} title="No skills yet">
        Skills are knowledge that the steps of a workflow bring along. They are created here, or found in the
        repository.
      </EmptyState>
    )
  }
  return (
    <RowList>
      {skills.map(({ id, name, slug, branch, description, issues, source }) => (
        <Row
          key={id}
          title={name}
          href={`/projects/${projectKey}/skills/${id}`}
          meta={details(slug, branch, description)}
        >
          <IssuesBadge issues={issues} />
          <SourceBadge source={source} />
        </Row>
      ))}
    </RowList>
  )
}
