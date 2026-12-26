import type { AuditEntry } from '@adlc/contracts'
import { actorName, byDay, describeEntry, type Names } from './activity.ts'

export interface EntriesProps {
  entries: AuditEntry[]
  names: Names
}

export function ActivityFeed({ entries, names }: EntriesProps) {
  return (
    <div className="space-y-6">
      {byDay(entries).map(({ day, entries }) => (
        <section key={day} aria-labelledby={`day-${day}`} className="space-y-2">
          <h2 id={`day-${day}`} className="text-sm font-medium text-muted-foreground tabular-nums">
            {day}
          </h2>
          <ol className="divide-y divide-border/60 rounded-md border bg-card/80">
            {entries.map((entry) => (
              <li key={entry.id} className="px-3 py-2 text-sm">
                <p className="break-words">
                  <span className="font-medium">{actorName(entry, names)}</span> {describeEntry(entry, names)}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {entry.createdAt.slice(11, 16)} UTC, {entry.client}
                </p>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  )
}
