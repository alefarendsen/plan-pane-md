// Which row holds the focus, and which one an arrow key goes to.
import type { Block } from './blocks'
import type { Cursor } from '../types'

export const APPROVE = 'approve'

// The terminal keeps the focus on the nth element, not on a key, so it lands on another row
// when rows shift. `$.ui.focus` then has to come after the new drawing, and it waits for one
// only when the key is new: hence the turn in it.
export const rowKey = (turn: number, block: Block) => `row:${turn}:${block.id}`

// The surface keeps a draft under its box's key, so each block has a box of its own.
export const commentKey = (id: string) => `comment:${id}`
export const isCommentKey = (key: string | null) => key !== null && key.startsWith('comment:')

export const idOf = (key: string | null) => /^row:\d+:(.+)$/.exec(key ?? '')?.[1] ?? null

// The block whose row has the focus.
export const focusedBlock = (blocks: Block[], { at }: Cursor) => blocks.find(b => b.id === idOf(at))

// The key of the row above or below the focus, Approve being the last one, with its block.
export function neighbour(blocks: Block[], { at, row, turn }: Cursor, arrow: string): { key: string; block?: Block } | undefined {
  const from = at === APPROVE ? blocks.length : blocks.findIndex(b => b.id === (idOf(at) ?? row))
  const to = from + (arrow === 'down' ? 1 : -1)
  if (to === blocks.length) return { key: APPROVE }
  const block = blocks[to]
  return block && { key: rowKey(turn, block), block }
}
