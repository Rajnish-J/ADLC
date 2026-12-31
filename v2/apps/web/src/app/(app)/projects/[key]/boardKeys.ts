// Moving a lifted card with the arrow keys: left and right to the next column that takes it, up and down by one card.
import type { Story } from '@adlc/contracts'

/** What a drop target is: a card, or the column itself. */
export interface TargetData {
  status: Story['status']
  isCard: boolean
}

export interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface Target extends TargetData {
  id: string
  box: Box
}

export const middleOf = ({ top, height }: Box) => top + height / 2

/** Where the lifted card goes, or undefined when there is nothing that way. `overId` is the target it is on now. */
export function nextPlace(
  key: string,
  lifted: Box,
  targets: Target[],
  overId: string,
): { x: number; y: number } | undefined {
  const over = targets.find(({ id }) => id === overId)
  if (!over) return undefined
  const cardsIn = (status: Story['status']) =>
    targets.filter((target) => target.isCard && target.status === status).sort((a, b) => a.box.top - b.box.top)
  // Its middle a little above or below the middle of the other card: that decides on which side of it the card lands.
  const beside = ({ box }: Target, after = false) => ({
    x: box.left,
    y: middleOf(box) - lifted.height / 2 + (after ? 2 : -2),
  })

  if (key === 'ArrowUp' || key === 'ArrowDown') {
    const cards = cardsIn(over.status)
    const index = cards.indexOf(over)
    const isAfter = middleOf(lifted) > middleOf(over.box)
    if (key === 'ArrowUp') {
      const above = cards[index - 1]
      return above && beside(above)
    }
    const below = cards[index + 1]
    if (below) return beside(below)
    // Past the last card, to the end of the column.
    return over.isCard && !isAfter ? beside(over, true) : undefined
  }

  const columns = targets.filter(({ isCard }) => !isCard).sort((a, b) => a.box.left - b.box.left)
  const current = columns.findIndex(({ status }) => status === over.status)
  const step = key === 'ArrowRight' ? 1 : key === 'ArrowLeft' ? -1 : 0
  const column = step === 0 ? undefined : columns[current + step]
  if (!column) return undefined
  const distance = ({ box }: Target) => Math.abs(middleOf(box) - middleOf(lifted))
  const nearest = cardsIn(column.status).sort((a, b) => distance(a) - distance(b))[0]
  // In an empty column, under its name.
  return nearest ? beside(nearest) : { x: column.box.left, y: column.box.top + 40 }
}
