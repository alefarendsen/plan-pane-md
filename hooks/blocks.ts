// Splits a file into the blocks the pane draws, each with its place in the file.

export type BlockKind = 'heading' | 'paragraph' | 'item' | 'table' | 'code' | 'quote' | 'line'

export type Block = {
  // Names the block by what it says, so it keeps its name when lines are added above it.
  id: string
  kind: BlockKind
  // First and last line in the file, counted from 1.
  line: number
  endLine: number
  // The block's own lines, without the indent it has in the file.
  source: string
  // What to draw: `source`, its reference links written out.
  text: string
  // Columns to draw it from the left edge: a nested list item, or what stands inside an item.
  indent: number
  // Whether a blank line stands before it in the file.
  gap: boolean
}

type Unnamed = Omit<Block, 'id'>
type List = { marker: number; content: number; indent: number }

const FENCE = /^(`{3,}(?=[^`]*$)|~{3,})/
const HEADING = /^#{1,6}(\s|$)/
const RULE = /^([-*_])(\s*\1){2,}\s*$/
const UNDERLINE = /^(=+|-{2,})\s*$/
const ITEM = /^([-*+]|\d{1,9}[.)])(\s+|$)/
const DELIMITER = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/
const DEFINITION = /^\[([^\]]+)\]:\s*<?([^\s>]+)/

export const isMarkdown = (path: string) => /\.(md|mdx|markdown|mdown|mkd)$/i.test(path)

// The width of a line's indent, a tab reaching the next multiple of four, and the rest of the line.
function lead(line: string): { columns: number; rest: string } {
  let columns = 0
  let i = 0
  for (; line[i] === ' ' || line[i] === '\t'; i++) columns += line[i] === ' ' ? 1 : 4 - (columns % 4)
  return { columns, rest: line.slice(i) }
}

function dedent(line: string, by: number): string {
  const { columns, rest } = lead(line)
  return rest === '' ? '' : ' '.repeat(Math.max(0, columns - by)) + rest
}

const cells = (row: string) =>
  row.trim().replace(/^\|/, '').replace(/(^|[^\\])\|$/, '$1').split(/(?<!\\)\|/).length

function hash(text: string): string {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = (h * 33 + text.charCodeAt(i)) >>> 0
  return h.toString(36)
}

// The first line after the frontmatter.
function bodyStart(lines: string[]): number {
  if (lines[0]?.trim() !== '---') return 0
  return lines.findIndex((l, i) => i > 0 && l.trim() === '---') + 1
}

// Every line that isn't blank as a block of its own, for a file that isn't Markdown.
function splitLines(text: string): Unnamed[] {
  return text.split('\n').flatMap((source, i): Unnamed[] =>
    source.trim() === ''
      ? []
      : [{ kind: 'line', line: i + 1, endLine: i + 1, source, text: source, indent: 0, gap: false }],
  )
}

function splitMarkdown(text: string): Unnamed[] {
  const lines = text.split('\n')
  const at = (i: number) => lead(lines[i] ?? '')
  const isBlank = (i: number) => at(i).rest === ''

  const isTable = (i: number) => {
    const next = at(i + 1).rest
    return next.includes('|') && DELIMITER.test(next) && cells(at(i).rest) === cells(next)
  }
  // Whether line `i` starts a block of its own right after a line of text.
  const interrupts = (i: number, isInList: boolean) => {
    const { columns, rest } = at(i)
    if (FENCE.test(rest) || HEADING.test(rest) || RULE.test(rest) || rest.startsWith('>')) return true
    const item = ITEM.exec(rest)
    if (item) return isInList || (columns < 4 && item[2] !== '' && (/^[-*+]/.test(rest) || /^1[.)]/.test(rest)))
    return isTable(i)
  }
  // The last line of the text that starts at `i`.
  const textEnd = (i: number, isInList: boolean) => {
    let end = i
    while (end + 1 < lines.length && !isBlank(end + 1) && !interrupts(end + 1, isInList)) {
      if (!isInList && UNDERLINE.test(at(end + 1).rest)) break
      end++
    }
    return end
  }
  // The line that closes the fence opened at `i`, or the file's last line with text.
  const fenceEnd = (i: number, mark: string) => {
    let end = i
    for (let j = i + 1; j < lines.length; j++) {
      const rest = at(j).rest.trimEnd()
      if (rest !== '') end = j
      if (rest.length >= mark.length && rest === mark[0]!.repeat(rest.length)) break
    }
    return end
  }

  const blocks: Unnamed[] = []
  const definitions = new Map<string, string>()
  const lists: List[] = []
  let gap = false

  for (let i = bodyStart(lines); i < lines.length; ) {
    const { columns, rest } = at(i)
    if (rest === '') {
      gap = true
      i++
      continue
    }

    const isRule = RULE.test(rest)
    const item = isRule ? null : ITEM.exec(rest)
    const isOutside = (list: List) => columns < (item ? list.marker + 2 : list.content)
    while (lists.length > 0 && isOutside(lists[lists.length - 1]!)) lists.pop()
    const list = lists[lists.length - 1]
    const indent = list ? list.indent + list.content - list.marker : 0
    const fence = FENCE.exec(rest)

    let kind: BlockKind = 'paragraph'
    let end = i
    let strip = columns

    if (columns - (list?.content ?? 0) >= 4 && !(item && list)) {
      kind = 'code'
      strip = list?.content ?? 0
      for (let j = i; j < lines.length && (isBlank(j) || at(j).columns - strip >= 4); j++) if (!isBlank(j)) end = j
    } else if (fence) {
      kind = 'code'
      end = fenceEnd(i, fence[1]!)
    } else if (isRule) {
      gap = true
      i++
      continue
    } else if (HEADING.test(rest)) {
      kind = 'heading'
    } else if (item) {
      kind = 'item'
      const space = item[2]!.length
      const content = columns + item[1]!.length + (space === 0 || space > 4 ? 1 : space)
      lists.push({ marker: columns, content, indent })
      const inner = FENCE.exec(rest.slice(item[0].length))
      end = inner ? fenceEnd(i, inner[1]!) : textEnd(i, true)
    } else if (rest.startsWith('>')) {
      kind = 'quote'
      while (end + 1 < lines.length && (at(end + 1).rest.startsWith('>') || (!isBlank(end + 1) && !interrupts(end + 1, true)))) end++
    } else if (isTable(i)) {
      kind = 'table'
      end = textEnd(i + 1, true)
    } else {
      end = textEnd(i, list !== undefined)
      if (end + 1 < lines.length && UNDERLINE.test(at(end + 1).rest)) {
        kind = 'heading'
        end++
      } else if (DEFINITION.test(rest)) {
        // Markdown draws nothing for a link definition: show the line itself.
        kind = 'line'
        end = i
        const [, label = '', url = ''] = DEFINITION.exec(rest) ?? []
        definitions.set(label.toLowerCase(), url)
      }
    }

    const source = lines.slice(i, end + 1).map(l => dedent(l, strip)).join('\n')
    blocks.push({ kind, line: i + 1, endLine: end + 1, source, text: source, indent, gap: gap && blocks.length > 0 })
    gap = false
    i = end + 1
  }

  // A block is drawn by itself, away from the definitions its reference links name.
  const writeOut = (markdown: string) =>
    markdown.replace(/\[([^\[\]]+)\]\[([^\[\]]*)\]/g, (link: string, words: string, label: string) => {
      const url = definitions.get((label || words).toLowerCase())
      return url === undefined ? link : `[${words}](${url})`
    })
  return blocks.map(b => (b.kind === 'code' || b.kind === 'line' ? b : { ...b, text: writeOut(b.source) }))
}

export function split(path: string, text: string): Block[] {
  const seen = new Map<string, number>()
  return (isMarkdown(path) ? splitMarkdown(text) : splitLines(text)).map(b => {
    const name = hash(b.source)
    const count = (seen.get(name) ?? 0) + 1
    seen.set(name, count)
    return { id: `${name}.${count}`, ...b }
  })
}

// Finds a picked block again after the file changed: the nearest one that reads the same,
// else the one that now stands at its line.
export function locate(blocks: Block[], picked: { line: number; source: string }): Block | undefined {
  const distance = (b: Block) => Math.abs(b.line - picked.line)
  const same = blocks.filter(b => b.source === picked.source).sort((a, b) => distance(a) - distance(b))[0]
  return same ?? blocks.filter(b => b.line <= picked.line).pop() ?? blocks[0]
}
