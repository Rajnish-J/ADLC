// Where memory comes from, what of it is used, and what an assistant is told.
import {
  MEMORY_INSIGHTS_PAGE,
  OLD_MEMORY_DAYS,
  type ChatAssistantInfo,
  type MemoryInsight,
  type MemoryInsights,
  type MemoryPreview,
  type MemorySource,
} from '@adlc/contracts'
import { BrainCircuit } from 'lucide-react'
import Link from 'next/link.js'
import { Fragment } from 'react'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { PillLinks } from '../../../../../components/PillLinks.tsx'
import { RowList } from '../../../../../components/RowList.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { day } from '../../../../../lib/format.ts'
import { queryOf } from '../../../../../lib/forms.ts'
import { number } from '../context/context.ts'
import { insightsQuery, LEVELS, originLink, roomText, useText, type InsightsFilter } from './insights.ts'
import { SOURCES } from './MemoryRows.tsx'
import { PreviewPicker } from './PreviewPicker.tsx'

const LINK =
  'underline underline-offset-4 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50'
const sourceText = (source: string) =>
  source === 'chat' ? 'remembered in a chat' : (SOURCES[source as MemorySource] ?? source)

interface InsightsViewProps {
  projectKey: string
  insights: MemoryInsights
  preview: MemoryPreview
  assistants: ChatAssistantInfo[]
  filter: InsightsFilter
}

export function InsightsView({ projectKey, insights, preview, assistants, filter }: InsightsViewProps) {
  return (
    <div className="space-y-8">
      {insights.shown.all === 0 ? (
        <EmptyState icon={BrainCircuit} title="Nothing is remembered yet">
          Once the team or an assistant writes something down, you see here where it came from and whether it is used.
        </EmptyState>
      ) : (
        <>
          <Counts counts={insights.counts} />
          <Items projectKey={projectKey} insights={insights} filter={filter} />
        </>
      )}
      <Preview
        projectKey={projectKey}
        chats={insights.chats}
        preview={preview}
        assistants={assistants}
        filter={filter}
      />
    </div>
  )
}

function Counts({ counts }: Pick<MemoryInsights, 'counts'>) {
  const groups = [
    { name: 'Level', counts: counts.level, label: (value: string) => LEVELS[value as MemoryInsight['level']] },
    { name: 'Kind', counts: counts.kind, label: (value: string) => value },
    { name: 'Status', counts: counts.status, label: (value: string) => value },
    { name: 'Source', counts: counts.source, label: sourceText },
  ]
  return (
    <section aria-labelledby="memory-counts" className="space-y-3">
      <h2 id="memory-counts" className="text-base font-medium">
        What there is
      </h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {groups.map(({ name, counts, label }) => (
          <div key={name} className="rounded-md border bg-card/80 px-3 py-2">
            <h3 className="text-xs text-muted-foreground">{name}</h3>
            {counts.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">None</p>
            ) : (
              <dl className="mt-1 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-sm">
                {counts.map(({ value, count }) => (
                  <Fragment key={value}>
                    <dt className="min-w-0 break-words">{label(value)}</dt>
                    <dd className="text-right tabular-nums">{number(count)}</dd>
                  </Fragment>
                ))}
              </dl>
            )}
          </div>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">
        The items of the project, and your own. Nobody can see what is remembered for someone else, and it is not
        counted here. Your own items have no kind and no status.
      </p>
    </section>
  )
}

function Items({ projectKey, insights, filter }: Pick<InsightsViewProps, 'projectKey' | 'insights' | 'filter'>) {
  const { items, shown } = insights
  const hrefOf = (change: Partial<InsightsFilter>) =>
    `/projects/${projectKey}/memory${queryOf(insightsQuery({ ...filter, ...change }))}`
  const pages = Math.ceil(shown[filter.show] / MEMORY_INSIGHTS_PAGE)
  return (
    <section aria-labelledby="memory-items" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="memory-items" className="text-base font-medium">
          Where it came from
        </h2>
        <PillLinks
          label="Which items"
          links={[
            { label: `All ${number(shown.all)}`, show: 'all' as const },
            { label: `Never used ${number(shown.unused)}`, show: 'unused' as const },
            { label: `Very old ${number(shown.old)}`, show: 'old' as const },
          ].map(({ label, show }) => ({ label, href: hrefOf({ show, page: 1 }), current: show === filter.show }))}
        />
      </div>
      <p className="max-w-3xl text-xs text-muted-foreground">
        {filter.show === 'old'
          ? `Nobody changed these for ${OLD_MEMORY_DAYS} days. Check whether they are still true.`
          : 'Pinned items and your own go to every chat. The others are given to runs and found by search. Searches in chats are not counted, because chats are private.'}
      </p>
      {items.length === 0 ? (
        <p className="rounded-md border bg-card/80 px-3 py-6 text-center text-sm text-muted-foreground">
          {filter.show === 'all' ? 'There is nothing on this page.' : 'There is none. That is good.'}
        </p>
      ) : (
        <RowList>
          {items.map((item) => (
            <ItemRow key={item.id} projectKey={projectKey} item={item} />
          ))}
        </RowList>
      )}
      {pages > 1 && (
        <nav aria-label="Pages" className="flex items-center gap-4 text-sm">
          {filter.page > 1 && (
            <Link href={hrefOf({ page: filter.page - 1 })} className={LINK}>
              Previous
            </Link>
          )}
          <span className="text-muted-foreground tabular-nums">
            Page {filter.page} of {pages}
          </span>
          {filter.page < pages && (
            <Link href={hrefOf({ page: filter.page + 1 })} className={LINK}>
              Next
            </Link>
          )}
        </nav>
      )}
    </section>
  )
}

function ItemRow({ projectKey, item }: { projectKey: string; item: MemoryInsight }) {
  const { level, text, kind, status, source, pinned, isOld, origins, updatedAt } = item
  return (
    <li className="space-y-1 px-3 py-2">
      <div className="flex items-start gap-2">
        <p className="line-clamp-2 min-w-0 flex-1 text-sm font-medium break-words">{text}</p>
        {pinned && <Badge variant="outline">pinned</Badge>}
        {isOld && <Badge variant="outline">old</Badge>}
        {status && <Badge variant={status === 'proposed' ? 'default' : 'secondary'}>{status}</Badge>}
      </div>
      <p className="text-xs break-words text-muted-foreground tabular-nums">
        {[LEVELS[level], kind, `changed ${day(updatedAt)}`, useText(item)].filter(Boolean).join(', ')}
      </p>
      <p className="text-xs break-words text-muted-foreground">
        Source: {sourceText(source)}
        {origins.map((origin) => {
          const { text, href } = originLink(projectKey, origin)
          return (
            <Fragment key={origin.type}>
              {', '}
              {origin.type === 'person' && 'by '}
              {href ? (
                <Link href={href} className={LINK}>
                  {text}
                </Link>
              ) : (
                text
              )}
            </Fragment>
          )
        })}
      </p>
    </li>
  )
}

interface PreviewProps extends Pick<InsightsViewProps, 'projectKey' | 'preview' | 'assistants' | 'filter'> {
  chats: MemoryInsights['chats']
}

function Preview({ projectKey, chats, preview, assistants, filter }: PreviewProps) {
  const chat = chats.find(({ id }) => id === filter.chat)
  const name = filter.assistant ?? chat?.assistant ?? 'default'
  const assistant = assistants.find((one) => one.name === name)
  const canSearch = assistant?.tools.some((tool) => tool.name === 'search_memory' && tool.available)
  return (
    <section aria-labelledby="memory-preview" className="space-y-3">
      <div className="space-y-1">
        <h2 id="memory-preview" className="text-base font-medium">
          What an assistant is told
        </h2>
        <p className="max-w-3xl text-xs text-muted-foreground">
          This is the exact text that goes along with each of your messages. To correct an answer, change the item that
          it came from.
        </p>
      </div>
      <PreviewPicker projectKey={projectKey} filter={filter} chats={chats} assistants={assistants} current={name} />
      <p className="text-sm">
        Every assistant gets the same memory.{' '}
        {canSearch
          ? `${assistant!.label} can also search the rest of the memory of this project.`
          : `${assistant?.label ?? 'This one'} cannot search the rest of the memory.`}
      </p>
      {preview.text ? (
        <pre
          tabIndex={0}
          aria-label="The memory as the assistant reads it"
          className="max-h-[28rem] overflow-auto rounded-md border bg-card/80 p-3 font-mono text-xs break-words whitespace-pre-wrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {preview.text}
        </pre>
      ) : (
        <p className="rounded-md border bg-card/80 px-3 py-6 text-center text-sm text-muted-foreground">
          Nothing. No item of this project is pinned, and nothing is remembered for you.
        </p>
      )}
      <dl className="grid gap-x-6 gap-y-1 text-xs sm:grid-cols-2">
        {preview.levels.map(({ level, ...room }) => (
          <div key={level} className="flex flex-wrap justify-between gap-x-3">
            <dt className="text-muted-foreground">{LEVELS[level]}</dt>
            <dd className="tabular-nums">{roomText(room)}</dd>
          </div>
        ))}
      </dl>
      <h3 className="text-sm font-medium">Left out because there is no room</h3>
      {preview.leftOut.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing was left out.</p>
      ) : (
        <RowList>
          {preview.leftOut.map(({ level, id, text }) => (
            <li key={id} className="px-3 py-2">
              <p className="line-clamp-2 text-sm break-words">{text}</p>
              <p className="text-xs text-muted-foreground">{LEVELS[level]}</p>
            </li>
          ))}
        </RowList>
      )}
    </section>
  )
}
