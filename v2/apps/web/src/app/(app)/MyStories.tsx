import type { Story } from '@adlc/contracts'
import { SquareKanban } from 'lucide-react'
import { EmptyState } from '../../components/EmptyState.tsx'
import { Row, RowList } from '../../components/RowList.tsx'
import { Badge } from '../../components/ui/badge.tsx'
import { words } from '../../lib/format.ts'

const SHOWN = 8

/** The open stories assigned to the signed-in person. Each links to its project until stories have a page (#35). */
export function MyStories({ stories }: { stories: Story[] }) {
  const open = stories.filter(({ status }) => status !== 'done')
  if (open.length === 0) {
    return (
      <EmptyState icon={SquareKanban} title="No open stories">
        Stories assigned to you show up here until they are done.
      </EmptyState>
    )
  }
  return (
    <>
      <RowList>
        {open.slice(0, SHOWN).map(({ id, key, number, title, status, priority, isBlocked }) => (
          <Row
            key={id}
            title={title}
            href={`/projects/${key.slice(0, -`-${number}`.length)}`}
            meta={`${key}, ${priority} priority`}
          >
            {isBlocked && <Badge variant="destructive">blocked</Badge>}
            <Badge variant="secondary">{words(status)}</Badge>
          </Row>
        ))}
      </RowList>
      {open.length > SHOWN && (
        <p className="text-xs text-muted-foreground">
          Showing {SHOWN} of {open.length} open stories.
        </p>
      )}
    </>
  )
}
