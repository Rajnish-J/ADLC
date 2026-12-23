import { z } from 'zod'
import { StoryStatusSchema } from './stories.js'

export const BoardColumnSchema = z.strictObject({
  /** The column shows the stories with this status. */
  status: StoryStatusSchema,
  name: z.string().trim().min(1).max(50),
})
export type BoardColumn = z.infer<typeof BoardColumnSchema>

/** The columns from left to right. A status without a column is hidden. */
export const BoardColumnsSchema = z
  .array(BoardColumnSchema)
  .min(1)
  .refine((columns) => new Set(columns.map((column) => column.status)).size === columns.length, {
    message: 'A status can have only one column.',
  })

export const DEFAULT_BOARD_COLUMNS: readonly BoardColumn[] = [
  { status: 'draft', name: 'Draft' },
  { status: 'ready', name: 'Ready' },
  { status: 'in_progress', name: 'In progress' },
  { status: 'in_review', name: 'In review' },
  { status: 'done', name: 'Done' },
]

export const BoardSchema = z.object({
  id: z.uuid(),
  projectId: z.uuid(),
  name: z.string(),
  /** The board a project opens with. */
  isDefault: z.boolean(),
  columns: BoardColumnsSchema,
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
})
export type Board = z.infer<typeof BoardSchema>
