// Read-only lists for the tabs of a project. #35 to #39 replace them with the full features.
import type { AgentList, AuditPage, Member, MemoryItem, ProjectRepository, Story, WorkflowList } from '@adlc/contracts'
import { Activity, Bot, BrainCircuit, GitBranch, SquareKanban, UsersRound, Workflow } from 'lucide-react'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { Row, RowList } from '../../../../components/RowList.tsx'
import { Badge } from '../../../../components/ui/badge.tsx'
import { day, minute, words } from '../../../../lib/format.ts'

export function StoryRows({ stories }: { stories: Story[] }) {
  if (stories.length === 0) {
    return (
      <EmptyState icon={SquareKanban} title="No stories yet">
        The stories of this project show up here.
      </EmptyState>
    )
  }
  return (
    <RowList>
      {stories.map(({ id, key, title, status, priority, assignee, isBlocked }) => (
        <Row key={id} title={title} meta={`${key}, ${priority} priority, ${assignee?.displayName ?? 'unassigned'}`}>
          {isBlocked && <Badge variant="destructive">blocked</Badge>}
          <Badge variant="secondary">{words(status)}</Badge>
        </Row>
      ))}
    </RowList>
  )
}

export function WorkflowRows({ workflows }: WorkflowList) {
  if (workflows.length === 0) {
    return (
      <EmptyState icon={Workflow} title="No workflows yet">
        The workflows this project can run show up here.
      </EmptyState>
    )
  }
  return (
    <RowList>
      {workflows.map(({ id, name, description, source, isDefault, version }) => (
        <Row key={id} title={name} meta={description || `Version ${version}`}>
          {isDefault && <Badge>default</Badge>}
          <Badge variant="secondary">{source}</Badge>
        </Row>
      ))}
    </RowList>
  )
}

export function AgentRows({ agents }: AgentList) {
  if (agents.length === 0) {
    return (
      <EmptyState icon={Bot} title="No agents yet">
        The agents this project can use show up here.
      </EmptyState>
    )
  }
  return (
    <RowList>
      {agents.map(({ id, name, description, stage, source, enabled }) => (
        <Row key={id} title={name} meta={`${stage}${description && `, ${description}`}`}>
          {!enabled && <Badge variant="outline">disabled</Badge>}
          <Badge variant="secondary">{source}</Badge>
        </Row>
      ))}
    </RowList>
  )
}

/** `repository` is null when none is linked. */
export function RepositoryRow({ repository }: { repository: ProjectRepository | null }) {
  if (!repository) {
    return (
      <EmptyState icon={GitBranch} title="No repository linked">
        The GitHub repository of this project shows up here once it is linked.
      </EmptyState>
    )
  }
  const { owner, name, defaultBranch, lastSyncedAt, lastError, status } = repository
  const synced = lastSyncedAt ? `last synced ${minute(lastSyncedAt)}` : 'not synced yet'
  return (
    <>
      <RowList>
        <Row title={`${owner}/${name}`} meta={`${defaultBranch ? `${defaultBranch}, ` : ''}${synced}`}>
          <Badge variant={status === 'failed' ? 'destructive' : 'secondary'}>{words(status)}</Badge>
        </Row>
      </RowList>
      {lastError && <p className="text-sm text-destructive">{lastError}</p>}
    </>
  )
}

export function MemberRows({ members }: { members: Member[] }) {
  if (members.length === 0) {
    return (
      <EmptyState icon={UsersRound} title="No members yet">
        The people in this project show up here.
      </EmptyState>
    )
  }
  return (
    <RowList>
      {members.map(({ user, role, createdAt }) => (
        <Row key={user.id} title={user.displayName} meta={`${user.email}, joined ${day(createdAt)}`}>
          <Badge variant="secondary">{role}</Badge>
        </Row>
      ))}
    </RowList>
  )
}

export function MemoryRows({ items }: { items: MemoryItem[] }) {
  if (items.length === 0) {
    return (
      <EmptyState icon={BrainCircuit} title="No memories yet">
        What the team and its agents learn about this project shows up here.
      </EmptyState>
    )
  }
  return (
    <RowList>
      {items.map(({ id, title, kind, scope, status, pinned, updatedAt }) => (
        <Row key={id} title={title} meta={`${kind}, ${scope}, updated ${day(updatedAt)}`}>
          {pinned && <Badge variant="outline">pinned</Badge>}
          <Badge variant="secondary">{status}</Badge>
        </Row>
      ))}
    </RowList>
  )
}

/** `page` is null when the person may not read the audit log. */
export function ActivityRows({ page }: { page: AuditPage | null }) {
  if (!page) {
    return (
      <EmptyState icon={Activity} title="You cannot see this">
        Only leads, owners and org admins can see the activity of a project.
      </EmptyState>
    )
  }
  if (page.entries.length === 0) {
    return (
      <EmptyState icon={Activity} title="No activity yet">
        Changes in this project show up here.
      </EmptyState>
    )
  }
  const names = new Map(page.actors.map(({ id, displayName }) => [id, displayName]))
  const who = (id: string | null) => (id ? (names.get(id) ?? 'A removed user') : 'The platform')
  return (
    <>
      <RowList>
        {page.entries.map(({ id, action, actorId, client, createdAt }) => (
          <Row key={id} title={words(action.replaceAll('.', ' '))} meta={`${who(actorId)}, ${minute(createdAt)}`}>
            <Badge variant="secondary">{client}</Badge>
          </Row>
        ))}
      </RowList>
      {page.nextCursor && (
        <p className="text-xs text-muted-foreground">Showing the latest {page.entries.length} changes.</p>
      )}
    </>
  )
}
