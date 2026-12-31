// What of a memory item is embedded, and how to tell that its vector is out of date.
import { createHash } from 'node:crypto'

/** Embedding models take about 8000 tokens; this many characters stays well inside that. */
export const MAX_EMBEDDED_CHARS = 8_000

/** The statuses whose items are embedded, and searched when no status is asked for. */
export const SEARCHABLE_STATUSES = ['accepted', 'proposed'] as const

export const embeddingText = (title: string, content: string): string =>
  `${title}\n\n${content}`.trim().slice(0, MAX_EMBEDDED_CHARS)

/** A different hash than the stored one means that the model or the text changed since the item was embedded. */
export const embeddingHash = (model: string, title: string, content: string): string =>
  createHash('sha256')
    .update(JSON.stringify([model, title, content]))
    .digest('hex')
