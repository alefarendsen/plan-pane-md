import { expect, test } from 'claude-code/testing'

import { heading, item, plain, table } from '../hooks/layout'

test('plain leaves the words of a line and takes the marks off', () => {
  expect(plain('**b** *i* _i_ `c` ~~s~~ [l](https://x.y) \\*')).toBe('b i i c s l *')
  expect(plain('snake_case_name, 2 * 3 * 4')).toBe('snake_case_name, 2 * 3 * 4')
})

test('a heading gives its level and words, in either style', () => {
  expect(heading({ text: '### Plan **one** ##' })).toEqual({ level: 3, words: 'Plan one' })
  expect(heading({ text: 'C#' + '\n===' })).toEqual({ level: 1, words: 'C#' })
  expect(heading({ text: 'two\nlines\n---' })).toEqual({ level: 2, words: 'two lines' })
  expect(heading({ text: '#' })).toEqual({ level: 1, words: '' })
})

test('a list item gives its mark and what stands after it', () => {
  expect(item({ text: '- a\n  b\n    c' })).toEqual({ mark: '•', isDone: false, body: 'a\nb\n  c' })
  expect(item({ text: '12. a\n    b' })).toEqual({ mark: '12.', isDone: false, body: 'a\nb' })
  expect(item({ text: '- [ ] open' })).toEqual({ mark: '[ ]', isDone: false, body: 'open' })
  expect(item({ text: '- [x] done' })).toEqual({ mark: '[✓]', isDone: true, body: 'done' })
  expect(item({ text: '-' })).toEqual({ mark: '•', isDone: false, body: '' })
  expect(item({ text: '-     code' })?.body).toBe('    code')
})

const TABLE = '| `a` | N |\n|---|--:|\n| one two three four | 1 |\n| x \\| y |'

test('a table that fits takes the width of its words', () => {
  expect(table({ text: TABLE }, 60)).toEqual({
    head: ['`a`', 'N'],
    rows: [['one two three four', '1'], ['x | y', '']],
    isRight: [false, true],
    widths: [18, 1],
    wraps: false,
  })
})

test('in a narrow pane the widest column gives way, and past that there is no table', () => {
  expect(table({ text: TABLE }, 16)).toMatchObject({ widths: [12, 1], wraps: true })
  expect(table({ text: TABLE }, 10)).toBe(null)
})
