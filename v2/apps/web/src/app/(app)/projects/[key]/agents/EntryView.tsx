// One agent or skill, with everything that is known about it.
import type { Actor } from '@adlc/contracts'
import { ArrowLeft } from 'lucide-react'
import Link from 'next/link.js'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { day } from '../../../../../lib/format.ts'
import { UseInChatButton } from '../../../chat/NewChat.tsx'
import { LongText } from '../workflow/runs/[runId]/LongText.tsx'
import { AgentSwitch } from './AgentSwitch.tsx'
import { mayConfigure, readOnlyReason, roleName, TARGET_NAMES, type Entry } from './catalog.ts'
import { SourceBadge } from './CatalogRows.tsx'
import { EditEntryDialog } from './EntryFormDialog.tsx'

interface EntryViewProps {
  project: { id: string; key: string }
  actor: Actor
  entry: Entry
}

export function EntryView({ project, actor, entry }: EntryViewProps) {
  const projectKey = project.key
  const agent = 'stage' in entry ? entry : null
  const kind = agent ? 'agent' : 'skill'
  const { name, description, instructions, source, issues } = entry
  const reason = readOnlyReason(entry)
  const facts: [string, string | null][] = [
    ['Slug', entry.slug],
    ['Stage', agent && agent.stage],
    ['Runs', agent && TARGET_NAMES[agent.executionTarget]],
    ['Model', agent && (agent.model ?? 'default of the harness')],
    ['Tools', agent && (agent.tools.join(', ') || 'none')],
    ['Who may use it', roleName(entry.minProjectRole)],
    ['File', entry.sourcePath],
    ['Branch', entry.branch],
    ['Added', day(entry.createdAt)],
  ]
  return (
    <>
      <Link
        href={`/projects/${projectKey}/${kind}s`}
        className="flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft aria-hidden className="size-4" /> All {kind}s
      </Link>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-xl font-semibold tracking-tight break-words">{name}</h2>
            {agent && !agent.enabled && <Badge variant="outline">disabled</Badge>}
            <SourceBadge source={source} />
          </div>
          {description && <p className="max-w-3xl text-sm break-words text-muted-foreground">{description}</p>}
          {reason && <p className="max-w-3xl text-xs break-words text-muted-foreground">{reason}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {agent && mayConfigure(actor) && <AgentSwitch projectKey={projectKey} agent={agent} />}
          {agent?.enabled !== false && <UseInChatButton attach={{ kind, id: entry.id }} projectId={project.id} />}
          {!reason && mayConfigure(actor) && <EditEntryDialog projectKey={projectKey} kind={kind} entry={entry} />}
        </div>
      </div>
      {issues.length > 0 && (
        <section aria-label="Import issues" className="space-y-1 rounded-lg bg-destructive/10 px-3 py-2 text-sm">
          <h3 className="font-medium">Problems found while importing it</h3>
          <ul className="list-disc pl-5 break-words">
            {issues.map((issue) => (
              <li key={issue}>{issue}</li>
            ))}
          </ul>
        </section>
      )}
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {facts.map(
          ([label, value]) =>
            value && (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="break-words">{value}</dd>
              </div>
            ),
        )}
      </dl>
      <LongText label="Instructions" text={instructions} open />
    </>
  )
}
