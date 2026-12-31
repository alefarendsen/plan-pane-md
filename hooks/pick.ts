// Which row holds the focus, and which one an arrow key goes to.
import type { Block } from './blocks'
import type { Cursor } from '../types'

export const SEND = 'send'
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

// The key of the row above or below the focus, with its block. The buttons come after the last block.
export function neighbour(
  blocks: Block[],
  buttons: string[],
  { at, row, turn }: Cursor,
  arrow: string,
): { key: string; block?: Block } | undefined {
  const button = buttons.indexOf(at ?? '')
  const from = button >= 0 ? blocks.length + button : blocks.findIndex(b => b.id === (idOf(at) ?? row))
  const to = from + (arrow === 'down' ? 1 : -1)
  const key = buttons[to - blocks.length]
  if (key) return { key }
  const block = blocks[to]
  return block && { key: rowKey(turn, block), block }
}
