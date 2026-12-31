// Takes a block apart for the terminal, which draws headings, list items and tables by hand.
import type { Block } from './blocks'

// The words of a line of Markdown, without the marks around them.
export const plain = (markdown: string) =>
  markdown
    .replace(/!?\[([^\[\]]*)\]\([^()\s]*\)/g, '$1')
    .replace(/(`+)(.+?)\1/g, '$2')
    .replace(/(\*{1,3})(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/(?<!\w)(_{1,3})(?=\S)(.+?)(?<=\S)\1(?!\w)/g, '$2')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/\\([\\`*_{}\[\]()#+\-.!|~>])/g, '$1')

export function heading({ text }: Pick<Block, 'text'>): { level: number; words: string } {
  const hashes = /^(#{1,6})(?:\s+|$)/.exec(text)
  if (hashes) return { level: hashes[1]!.length, words: plain(text.slice(hashes[0].length).replace(/(^|\s)#+\s*$/, '')) }
  const lines = text.split('\n')
  const underline = lines.pop() ?? ''
  return { level: underline.startsWith('=') ? 1 : 2, words: plain(lines.map(l => l.trim()).join(' ')) }
}

// A list item's mark as drawn, and what stands after it. Null when there is no mark.
export function item({ text }: Pick<Block, 'text'>): { mark: string; isDone: boolean; body: string } | null {
  const found = /^([-*+]|\d{1,9}[.)])(\s+|$)/.exec(text)
  if (!found) return null
  const [whole, sign = '', space = ''] = found
  const width = space.length > 4 || space === '' ? sign.length + 1 : whole.length
  const body = text
    .slice(width)
    .split('\n')
    .map((l, i) => (i === 0 ? l : l.replace(new RegExp(`^ {0,${width}}`), '')))
    .join('\n')
  const task = /^\[([ xX])\]\s+/.exec(body)
  if (task) return { mark: task[1] === ' ' ? '[ ]' : '[✓]', isDone: task[1] !== ' ', body: body.slice(task[0].length) }
  return { mark: /\d/.test(sign) ? sign : '•', isDone: false, body }
}

export type Table = { head: string[]; rows: string[][]; isRight: boolean[]; widths: number[]; wraps: boolean }

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\|/, '')
    .replace(/(^|[^\\])\|$/, '$1')
    .split(/(?<!\\)\|/)
    .map(c => c.trim().replace(/\\\|/g, '|'))

export const COLUMN_GAP = 3
const NARROWEST = 8

// A table with a width for each column, the widest giving way first when they don't all fit in
// `room` columns. Null when even narrow columns don't fit.
export function table({ text }: Pick<Block, 'text'>, room: number): Table | null {
  const [first = '', delimiter = '', ...rest] = text.split('\n')
  const head = cells(first)
  const rows = rest.map(cells).map(row => head.map((_, i) => row[i] ?? ''))
  const isRight = cells(delimiter).map(d => /^-+:$/.test(d))
  const wanted = head.map((h, i) => Math.max(1, ...[h, ...rows.map(r => r[i]!)].map(c => [...plain(c)].length)))
  const widths = [...wanted]
  const free = room - COLUMN_GAP * (head.length - 1)
  for (let over = widths.reduce((a, b) => a + b, 0) - free; over > 0; over--) {
    const widest = widths.indexOf(Math.max(...widths))
    if (widths[widest]! <= NARROWEST) return null
    widths[widest]!--
  }
  return { head, rows, isRight, widths, wraps: widths.some((w, i) => w < wanted[i]!) }
}
