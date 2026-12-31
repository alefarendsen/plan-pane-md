import { describe, expect, test } from 'claude-code/testing'

import { locate, split } from '../hooks/blocks'

const md = (text: string) => split('/p/a.md', text)
const brief = (text: string) => md(text).map(b => [b.kind, b.line, b.endLine, b.indent])

describe('split', () => {
  test('headings, paragraphs and quotes, with their lines', () => {
    expect(brief('# One\ntext\nmore\n\n> a\n> b\n## Two')).toEqual([
      ['heading', 1, 1, 0],
      ['paragraph', 2, 3, 0],
      ['quote', 5, 6, 0],
      ['heading', 7, 7, 0],
    ])
  })

  test('an underlined heading is one block', () => {
    expect(brief('One\n===\n\nTwo\n---\ntext')).toEqual([
      ['heading', 1, 2, 0],
      ['heading', 4, 5, 0],
      ['paragraph', 6, 6, 0],
    ])
  })

  test('the frontmatter and rules are left out, and line numbers stay those of the file', () => {
    expect(brief('---\ntags: x\n---\n# Plan\n\n---\n\n* * *\nend')).toEqual([
      ['heading', 4, 4, 0],
      ['paragraph', 9, 9, 0],
    ])
  })

  test('a frontmatter that never closes is text', () => {
    expect(brief('---\ntags: x')).toEqual([['paragraph', 2, 2, 0]])
  })

  test('nested list items are blocks of their own, indented to the text of their parent', () => {
    expect(brief('1. a\n   - b\n     - c\n   - d\n2. e')).toEqual([
      ['item', 1, 1, 0],
      ['item', 2, 2, 3],
      ['item', 3, 3, 5],
      ['item', 4, 4, 3],
      ['item', 5, 5, 0],
    ])
  })

  test('two spaces under a numbered item, or a tab, nest too', () => {
    expect(brief('1. a\n  - b\n2. c').map(b => b[3])).toEqual([0, 3, 0])
    expect(brief('- a\n\t- b\n\t\t- c').map(b => b[3])).toEqual([0, 2, 4])
  })

  test('an item is drawn without the indent it has in the file', () => {
    expect(md('- a\n  - b\n    goes on')[1]).toMatchObject({ source: '- b\n  goes on', line: 2, endLine: 3 })
  })

  test('a paragraph, a fence and a table inside an item stand at its text', () => {
    const blocks = md('1. a\n\n   text\n\n   ```ts\n   x\n     y\n   ```\n\n   | a | b |\n   |---|---|\n   | 1 | 2 |\n\nout')
    expect(blocks.map(b => [b.kind, b.indent])).toEqual([
      ['item', 0],
      ['paragraph', 3],
      ['code', 3],
      ['table', 3],
      ['paragraph', 0],
    ])
    expect(blocks[2]?.source).toBe('```ts\nx\n  y\n```')
  })

  test('a fence is one block, whatever it holds', () => {
    const text = '````md\n# no heading\n\n```\n- no item\n| a | b |\n|---|---|\n````\nafter'
    expect(brief(text)).toEqual([
      ['code', 1, 8, 0],
      ['paragraph', 9, 9, 0],
    ])
  })

  test('a fence that never closes runs to the last line with text', () => {
    expect(brief('~~~\na\n\nb\n\n')).toEqual([['code', 1, 4, 0]])
  })

  test('a fence can open on the line of an item', () => {
    expect(brief('- ```\n  - x\n  ```\n- b')).toEqual([
      ['item', 1, 3, 0],
      ['item', 4, 4, 0],
    ])
  })

  test('a table is one block and ends at a blank line', () => {
    expect(brief('intro\n| a | b \\| c |\n|:--|--:|\n| 1 | 2 |\n| 3 | 4 |\n\nafter')).toEqual([
      ['paragraph', 1, 1, 0],
      ['table', 2, 5, 0],
      ['paragraph', 7, 7, 0],
    ])
  })

  test('a pipe in a sentence makes no table', () => {
    expect(brief('a | b\nc | d')).toEqual([['paragraph', 1, 2, 0]])
  })

  test('indented code is a code block', () => {
    expect(md('a\n\n    x\n\n      y\n\nb')[1]).toMatchObject({
      kind: 'code',
      line: 3,
      endLine: 5,
      source: '    x\n\n      y',
    })
  })

  test('a number in running text starts no list', () => {
    expect(brief('We sold\n12. That is all')).toEqual([['paragraph', 1, 2, 0]])
  })

  test('only a blank line in the file makes a gap', () => {
    expect(md('\n- a\n- b\n\n- c').map(b => b.gap)).toEqual([false, false, true])
  })

  test('a reference link is written out, and its definition shows as it stands', () => {
    const blocks = md('See [the doc][D] and [d][] and [other][x].\n\n[d]: https://example.com')
    expect(blocks[0]?.text).toBe('See [the doc](https://example.com) and [d](https://example.com) and [other][x].')
    expect(blocks[0]?.source).toContain('[the doc][D]')
    expect(blocks[1]).toMatchObject({ kind: 'line', text: '[d]: https://example.com' })
  })

  test('an empty file has no blocks', () => {
    expect(md('')).toEqual([])
    expect(md('---\na: b\n---\n')).toEqual([])
  })

  test('a file that is no Markdown gives a block a line, as written', () => {
    expect(split('/p/a.ts', 'if (x) {\n\n  # y\n}').map(b => [b.kind, b.line, b.text])).toEqual([
      ['line', 1, 'if (x) {'],
      ['line', 3, '  # y'],
      ['line', 4, '}'],
    ])
  })

  test('every line with text is in one block, whatever the Markdown', () => {
    const parts = ['# h', 'text', '- a', '  - b', '    c', '1. d', '   > q', '```', '| a | b |', '|---|---|', '']
    parts.push('\t- t', '***', '===', '    x')
    let seed = 7
    const pick = () => parts[(seed = (seed * 1103515245 + 12345) % 2147483648) % parts.length] ?? ''
    for (let round = 0; round < 400; round++) {
      const lines = ['start', ...Array.from({ length: 12 }, pick)]
      const blocks = md(lines.join('\n'))
      let last = 0
      for (const b of blocks) {
        expect(b.line > last && b.endLine >= b.line, lines.join('\n')).toBe(true)
        // Only blank lines and rules may fall between two blocks.
        for (let n = last + 1; n < b.line; n++) expect(['', '***'], lines.join('\n')).toContain(lines[n - 1])
        last = b.endLine
      }
      expect(new Set(blocks.map(b => b.id)).size).toBe(blocks.length)
    }
  })
})

describe('locate', () => {
  test('finds the block that reads the same, the nearest of several', () => {
    const blocks = md('new\n\nsame\n\nx\n\nsame')
    expect(locate(blocks, { line: 1, source: 'same' })?.line).toBe(3)
    expect(locate(blocks, { line: 6, source: 'same' })?.line).toBe(7)
  })

  test('falls back to the block at the old line, and to the first', () => {
    const blocks = md('\na\n\nb')
    expect(locate(blocks, { line: 3, source: 'gone' })?.line).toBe(2)
    expect(locate(blocks, { line: 1, source: 'gone' })?.line).toBe(2)
    expect(locate([], { line: 1, source: 'gone' })).toBe(undefined)
  })
})
