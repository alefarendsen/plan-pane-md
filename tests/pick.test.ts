import { expect, test } from 'claude-code/testing'

import { split } from '../hooks/blocks'
import { focusedBlock, isCommentKey, neighbour, rowKey } from '../hooks/pick'

// The test kit raises no `ui.key`: this is what the arrow keys ask in the pane.
const blocks = split('/p/a.md', '# a\n\nb\n\nb')
const keys = blocks.map(b => rowKey(3, b))
const at = (key: string | null, row: string | null = null) => ({ turn: 3, at: key, row, editing: null })

test('down walks every block and ends on Approve, and up walks back', () => {
  const walk = (from: string, arrow: string) => {
    const seen: string[] = []
    for (let key: string | undefined = from; key; key = neighbour(blocks, at(key), arrow)?.key) seen.push(key)
    return seen
  }
  expect(walk(keys[0]!, 'down')).toEqual([...keys, 'approve'])
  expect(walk('approve', 'up')).toEqual([...keys, 'approve'].reverse())
})

test('blocks that read the same have keys of their own', () => {
  expect(new Set(keys).size).toBe(3)
})

test('with the focus on none of them, the arrows go from the block picked last, or to the first', () => {
  expect(neighbour(blocks, at(null, blocks[1]!.id), 'down')?.block).toBe(blocks[2])
  expect(neighbour(blocks, at(null), 'down')?.block).toBe(blocks[0])
  expect(neighbour(blocks, at(null), 'up')).toBe(undefined)
})

test('the right arrow finds the block with the focus, and none on Approve or in a comment', () => {
  expect(focusedBlock(blocks, at(keys[2]!))).toBe(blocks[2])
  expect(focusedBlock(blocks, at('approve', blocks[2]!.id))).toBe(undefined)
  expect(focusedBlock(blocks, at('comment:x', blocks[2]!.id))).toBe(undefined)
  expect([isCommentKey('comment:x'), isCommentKey(keys[0]!), isCommentKey(null)]).toEqual([true, false, false])
})
