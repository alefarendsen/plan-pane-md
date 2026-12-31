import { expect, test } from 'claude-code/testing'

import { split } from '../hooks/blocks'
import { compare } from '../hooks/changes'

// What `compare` says, by the words of the blocks.
function changes(old: string, now: string) {
  const blocks = split('/p/a.md', now)
  const words = (id: string) => blocks.find(b => b.id === id)?.source ?? 'end'
  const { changed, gone } = compare(split('/p/a.md', old), blocks)
  return {
    changed: Object.fromEntries([...changed].map(([id, c]) => [words(id), c.kind === 'new' ? 'new' : c.old])),
    gone: Object.fromEntries([...gone].map(([id, bs]) => [words(id), bs.map(b => b.source)])),
  }
}
const p = (...blocks: string[]) => blocks.join('\n\n')

test('the same text has no changes, and neither has one with only its blank lines moved', () => {
  expect(changes(p('a', 'b'), p('a', 'b'))).toEqual({ changed: {}, gone: {} })
  expect(changes(p('a', 'b'), 'a\n\n\n\nb\n')).toEqual({ changed: {}, gone: {} })
})

test('a block is new, edited or gone', () => {
  expect(changes(p('a', 'c'), p('a', 'b', 'c'))).toEqual({ changed: { b: 'new' }, gone: {} })
  expect(changes(p('a', 'b', 'c'), p('a', 'x', 'c'))).toEqual({ changed: { x: 'b' }, gone: {} })
  expect(changes(p('a', 'b', 'c'), p('a', 'c'))).toEqual({ changed: {}, gone: { c: ['b'] } })
  expect(changes(p('a', 'b'), 'a')).toEqual({ changed: {}, gone: { end: ['b'] } })
})

test('an item that only got another number is no change', () => {
  expect(changes('1. a\n2. b\n3. c\n4. d', '1. a\n2. c\n3. d')).toEqual({ changed: {}, gone: { '2. c': ['2. b'] } })
  expect(changes('1. a\n2. b', '1. a\n3. b')).toEqual({ changed: {}, gone: {} })
})

test('among several changes an edit is told by the words it shares', () => {
  const old = p('a', 'ship it on friday', 'old news', 'z')
  const now = p('a', 'something else', 'ship it on monday', 'z')
  expect(changes(old, now)).toEqual({
    changed: { 'something else': 'new', 'ship it on monday': 'ship it on friday' },
    gone: { z: ['old news'] },
  })
})

test('blocks that stayed between two changes are left alone', () => {
  expect(changes(p('one', 'keep', 'two', 'end'), p('uno', 'keep', 'dos', 'end'))).toEqual({
    changed: { uno: 'one', dos: 'two' },
    gone: {},
  })
})

test('a heading that becomes a paragraph is not an edit of it', () => {
  expect(changes(p('# a', 'z'), p('a', 'z'))).toEqual({ changed: { a: 'new' }, gone: { z: ['# a'] } })
})
