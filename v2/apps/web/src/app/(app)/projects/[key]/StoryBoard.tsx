'use client'
// The board of a project. A dropped card moves at once, and goes back when the API refuses.
import {
  closestCenter,
  DndContext,
  DragOverlay,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useDroppable,
  useSensor,
  useSensors,
  type CollisionDetection,
  type DragOverEvent,
  type KeyboardCoordinateGetter,
} from '@dnd-kit/core'
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import {
  can,
  STORY_STATUSES,
  StorySchema,
  type Actor,
  type BoardColumn,
  type BoardDetails,
  type Story,
} from '@adlc/contracts'
import { CalendarDays, GripVertical, ListChecks, Plus, SquareKanban, UserRound } from 'lucide-react'
import Link from 'next/link.js'
import { useOptimistic, useState } from 'react'
import { createPortal } from 'react-dom'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { useSession } from '../../../../components/SessionProvider.tsx'
import { PriorityBadge, StatusDot } from '../../../../components/StoryChips.tsx'
import { Badge } from '../../../../components/ui/badge.tsx'
import { Button } from '../../../../components/ui/button.tsx'
import { ScrollArea } from '../../../../components/ui/scroll-area.tsx'
import { useApiAction } from '../../../../hooks/use-api-action.ts'
import { useLiveRefresh } from '../../../../hooks/use-live-refresh.ts'
import { cn } from '../../../../lib/utils.ts'
import { applyMove, canDrop, isPickUp, toMove, type Drop } from './board.ts'
import { middleOf, nextPlace, type TargetData } from './boardKeys.ts'
import { NewStoryDialog } from './StoryFormDialog.tsx'

const dataOf = (item: { data: { current?: unknown } }) => item.data.current as TargetData

/**
 * The nearest card in the column under the pointer, or for the keyboard, in the column the card is in. Outside every
 * open column nothing is hit, so the card goes back.
 */
const detectTarget: CollisionDetection = (args) => {
  const { droppableContainers, droppableRects, collisionRect, pointerCoordinates } = args
  const center = collisionRect.left + collisionRect.width / 2
  const column = droppableContainers.find((one) => {
    const rect = droppableRects.get(one.id)
    if (!rect || dataOf(one).isCard) return false
    if (!pointerCoordinates) return center >= rect.left && center <= rect.right
    const { x, y } = pointerCoordinates
    return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
  })
  if (!column) return []
  const { status } = dataOf(column)
  const cards = droppableContainers.filter((one) => dataOf(one).isCard && dataOf(one).status === status)
  return cards.length > 0 ? closestCenter({ ...args, droppableContainers: cards }) : [{ id: column.id }]
}

const moveByKey: KeyboardCoordinateGetter = (event, { active, context }) => {
  const { collisionRect, droppableContainers, droppableRects, over } = context
  if (!collisionRect || !event.code.startsWith('Arrow')) return undefined
  event.preventDefault()
  const targets = droppableContainers.getEnabled().flatMap((one) => {
    const box = droppableRects.get(one.id)
    return box ? [{ ...dataOf(one), id: String(one.id), box }] : []
  })
  return nextPlace(event.code, collisionRect, targets, String(over?.id ?? active))
}

interface StoryBoardProps {
  projectKey: string
  actor: Actor
  details: BoardDetails
}

export function StoryBoard({ projectKey, actor, details }: StoryBoardProps) {
  const { user } = useSession()
  const { run } = useApiAction()
  const [stories, showMove] = useOptimistic(
    details.stories,
    (current, move: { id: string; input: Parameters<typeof applyMove>[2] }) =>
      applyMove(current, move.id, move.input, user),
  )
  const [dragged, setDragged] = useState<Story | null>(null)
  const [drop, setDrop] = useState<Drop | null>(null)
  useLiveRefresh({ projectKey }, dragged !== null)
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    // A short hold, so that a finger can still scroll the board.
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: moveByKey }),
  )

  if (stories.length === 0) {
    return (
      <EmptyState icon={SquareKanban} title="No stories yet">
        {can(actor, 'story.create')
          ? 'Create the first one to plan the work.'
          : 'The stories of this project show up here.'}
      </EmptyState>
    )
  }

  /** Where the card would land now. */
  function dropOf({ active, over }: Pick<DragOverEvent, 'active' | 'over'>): Drop | null {
    if (!over) return null
    const { status, isCard } = dataOf(over)
    if (!isCard) return { to: status, overId: null, after: false }
    const from = dataOf(active)
    const column = stories.filter((story) => story.status === status).map(({ id }) => id)
    // In its own column the other cards make room, so it takes the place of the one it is over.
    const after =
      from.status === status
        ? column.indexOf(String(active.id)) < column.indexOf(String(over.id))
        : active.rect.current.translated !== null && middleOf(active.rect.current.translated) > middleOf(over.rect)
    return { to: status, overId: String(over.id), after }
  }

  function track(event: Pick<DragOverEvent, 'active' | 'over'>) {
    const next = dropOf(event)
    setDrop((now) => (now?.to === next?.to && now?.overId === next?.overId && now?.after === next?.after ? now : next))
  }

  function end(event: Pick<DragOverEvent, 'active' | 'over'>) {
    const story = dragged
    const target = dropOf(event)
    setDragged(null)
    setDrop(null)
    const input = story && target && canDrop(actor, story, target.to) && toMove(stories, story, target)
    if (!input) return
    const picksUp = isPickUp(story, input.to)
    run({
      method: 'POST',
      path: `/projects/${projectKey}/stories/${story.number}/move`,
      body: input,
      schema: StorySchema,
      optimistic: () => showMove({ id: story.id, input }),
      ...(picksUp && { success: `You picked up ${story.key}` }),
    })
  }

  return (
    <DndContext
      // Fixed, so that the server and the browser render the same ids.
      id="story-board"
      sensors={sensors}
      collisionDetection={detectTarget}
      onDragStart={({ active }) => setDragged(stories.find(({ id }) => id === active.id) ?? null)}
      onDragMove={track}
      onDragOver={track}
      onDragEnd={end}
      onDragCancel={() => {
        setDragged(null)
        setDrop(null)
      }}
    >
      <ScrollArea horizontal className="min-w-0">
        <div className="grid auto-cols-[minmax(16rem,1fr)] grid-flow-col gap-4 pb-3 md:auto-cols-[minmax(17rem,1fr)]">
          {details.board.columns.map((column) => (
            <Column
              key={column.status}
              column={column}
              projectKey={projectKey}
              actor={actor}
              stories={stories.filter(({ status }) => status === column.status)}
              dragged={dragged}
              drop={drop?.to === column.status ? drop : null}
            />
          ))}
        </div>
      </ScrollArea>
      {dragged &&
        // In the body: the blurred panels around the board would shift what is fixed inside them.
        createPortal(
          <DragOverlay dropAnimation={null}>
            <div
              data-slot="lifted-card"
              className="cursor-grabbing rounded-lg border bg-background p-3 shadow-lg motion-safe:rotate-2"
            >
              <CardContent projectKey={projectKey} story={dragged} />
            </div>
          </DragOverlay>,
          document.body,
        )}
    </DndContext>
  )
}

interface ColumnProps {
  column: BoardColumn
  projectKey: string
  actor: Actor
  stories: Story[]
  dragged: Story | null
  /** Where in this column the dragged card would land. */
  drop: Drop | null
}

function Column({ column: { status, name }, projectKey, actor, stories, dragged, drop }: ColumnProps) {
  const closed = dragged !== null && !canDrop(actor, dragged, status)
  const { setNodeRef } = useDroppable({
    id: `column-${status}`,
    data: { status, isCard: false } satisfies TargetData,
    disabled: closed,
  })
  const starts = status === 'draft' || status === 'ready' ? status : null
  return (
    <section
      ref={setNodeRef}
      aria-label={name}
      className={cn(
        'flex min-w-0 flex-col gap-3 rounded-lg border bg-card/80 p-3 backdrop-blur transition-opacity',
        closed && 'opacity-50',
        drop && 'border-primary/40 bg-indigo-500/5',
      )}
    >
      <div className="flex items-center gap-2">
        <StatusDot status={status} />
        <h2 className="min-w-0 truncate text-sm font-medium">{name}</h2>
        <Badge variant="secondary" className="tabular-nums">
          {stories.length}
        </Badge>
      </div>
      <ScrollArea className="min-h-16" viewportClassName="max-h-[calc(100svh-22rem)] min-h-16">
        <SortableContext items={stories.map(({ id }) => id)} strategy={verticalListSortingStrategy}>
          <ul className="flex flex-col gap-2 p-0.5">
            {stories.map((story) => (
              <StoryCard
                key={story.id}
                projectKey={projectKey}
                story={story}
                canMove={STORY_STATUSES.some((to) => canDrop(actor, story, to))}
                closed={closed}
                line={dragged && dragged.status !== status && drop?.overId === story.id ? drop : null}
              />
            ))}
          </ul>
        </SortableContext>
      </ScrollArea>
      {starts && can(actor, 'story.create') && (
        <NewStoryDialog projectKey={projectKey} actor={actor} status={starts}>
          <Button variant="outline" size="sm" aria-label={`Add a story to ${name}`}>
            <Plus aria-hidden /> Add
          </Button>
        </NewStoryDialog>
      )}
    </section>
  )
}

interface StoryCardProps {
  projectKey: string
  story: Story
  canMove: boolean
  /** The dragged card may not go to this column. */
  closed: boolean
  /** Where a card from another column would land, next to this one. */
  line: Drop | null
}

function StoryCard({ projectKey, story, canMove, closed, line }: StoryCardProps) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: story.id,
    data: { status: story.status, isCard: true } satisfies TargetData,
    disabled: { draggable: !canMove, droppable: closed },
  })
  return (
    <li
      ref={setNodeRef}
      {...listeners}
      style={{ transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined, transition }}
      className={cn(
        'group/card relative rounded-lg border bg-background/90 p-3 shadow-sm hover:border-primary/30',
        canMove && 'cursor-grab',
        isDragging && 'opacity-40',
        line && 'before:absolute before:inset-x-0 before:h-0.5 before:rounded-full before:bg-indigo-500',
        line && (line.after ? 'before:-bottom-1.5' : 'before:-top-1.5'),
      )}
    >
      <CardContent projectKey={projectKey} story={story} />
      {canMove && (
        <Button
          ref={setActivatorNodeRef}
          {...attributes}
          variant="ghost"
          size="icon-xs"
          aria-label={`Move ${story.key}`}
          title="Drag, or press Space and use the arrow keys"
          className="absolute top-2 right-2 cursor-grab text-muted-foreground"
        >
          <GripVertical aria-hidden />
        </Button>
      )}
    </li>
  )
}

function CardContent({ projectKey, story }: { projectKey: string; story: Story }) {
  const { key, number, title, priority, assignee, labels, dueDate, isBlocked, acceptanceCriteria } = story
  const met = acceptanceCriteria.filter((criterion) => criterion.met).length
  return (
    <div className="space-y-2">
      <p className="pr-6 text-xs text-muted-foreground tabular-nums">{key}</p>
      <p className="text-sm font-medium break-words">
        {/* The browser would drag the link instead of the card. */}
        <Link href={`/projects/${projectKey}/stories/${number}`} draggable={false} className="hover:underline">
          {title}
        </Link>
      </p>
      <div className="flex flex-wrap gap-1">
        <PriorityBadge priority={priority} />
        {isBlocked && <Badge variant="destructive">blocked</Badge>}
        {labels.map((label) => (
          <Badge key={label} variant="outline" className="max-w-full">
            <span className="truncate">{label}</span>
          </Badge>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums [&_svg]:size-3.5">
        <span className="flex min-w-0 items-center gap-1">
          <UserRound aria-hidden /> <span className="truncate">{assignee?.displayName ?? 'unassigned'}</span>
        </span>
        {dueDate && (
          <span className="flex items-center gap-1" title="Due date">
            <CalendarDays aria-hidden /> <span className="sr-only">due</span> {dueDate}
          </span>
        )}
        {acceptanceCriteria.length > 0 && (
          <span className="flex items-center gap-1" title="Acceptance criteria met">
            <ListChecks aria-hidden /> {met}/{acceptanceCriteria.length} <span className="sr-only">criteria met</span>
          </span>
        )}
      </div>
    </div>
  )
}
