// The board of a project: its columns, and the stories and issue links on it.
import { isDeepStrictEqual } from 'node:util'
import type { Board, BoardDetails, Me, UpdateBoardInput } from '@adlc/contracts'
import { and, asc, eq, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { projectBoards, stories } from '../db/schema.js'
import { notFound } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { auditEntry, lockProject, type Caller } from '../projects/service.js'
import { linksOf, toStories } from './present.js'

type BoardRow = typeof projectBoards.$inferSelect

const toBoard = (row: BoardRow): Board => ({
  id: row.id,
  projectId: row.projectId,
  name: row.name,
  isDefault: row.isDefault,
  columns: row.columns,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
})

async function findBoard(db: Pick<Db, 'select'>, projectId: string): Promise<BoardRow> {
  const [board] = await db
    .select()
    .from(projectBoards)
    .where(and(eq(projectBoards.projectId, projectId), eq(projectBoards.isDefault, true)))
  if (!board) throw notFound('This project has no board.')
  return board
}

export async function getBoard(db: Db, me: Me, key: string): Promise<BoardDetails> {
  const { project } = await loadProjectAccess(db, me, key)
  const board = await findBoard(db, project.id)
  const rows = await db
    .select()
    .from(stories)
    .where(eq(stories.projectId, project.id))
    .orderBy(asc(stories.rank), asc(stories.number))
  return {
    board: toBoard(board),
    stories: await toStories(
      db,
      rows.map((story) => ({ story, projectKey: project.key })),
    ),
    links: await linksOf(
      db,
      rows.map(({ id }) => id),
    ),
  }
}

export async function updateBoard(
  db: Db,
  caller: Caller,
  key: string,
  input: UpdateBoardInput,
  bus?: EventBus,
): Promise<Board> {
  const { project, board, changed } = await db.transaction(async (tx) => {
    const access = await lockProject(tx, caller.me, key, 'project.view')
    assertCan(access.actor, 'board.edit')
    const { project } = access
    const current = await findBoard(tx, project.id)
    const fields = (['name', 'columns'] as const).filter(
      (field) => input[field] !== undefined && !isDeepStrictEqual(input[field], current[field]),
    )
    if (fields.length === 0) return { project, board: current, changed: false }
    const [board] = await tx
      .update(projectBoards)
      .set({ name: input.name, columns: input.columns, updatedAt: sql`now()` })
      .where(eq(projectBoards.id, current.id))
      .returning()
    const valuesOf = (row: BoardRow) => Object.fromEntries(fields.map((field) => [field, row[field]]))
    const target = { action: 'board.updated', targetType: 'board', targetId: current.id }
    const values = { before: valuesOf(current), after: valuesOf(board!) }
    await recordAudit(tx, auditEntry(caller, project, { ...target, ...values }))
    return { project, board: board!, changed: true }
  })
  if (changed) {
    const event = {
      type: 'project.changed',
      projectKey: project.key,
      action: 'board.updated',
      actorId: caller.me.user.id,
    } as const
    bus?.publish({ orgId: project.orgId, projectId: project.id, event })
  }
  return toBoard(board)
}
