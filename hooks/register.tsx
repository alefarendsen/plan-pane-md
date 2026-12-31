// Based on plan-pane 0.2.0 by jasonfen (MIT, see LICENSE):
// https://github.com/jasonfen/claude-plan-pane
import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import { locate, split } from './blocks'
import type { Block } from './blocks'
import { APPROVE, commentKey, focusedBlock, idOf, isCommentKey, neighbour, rowKey } from './pick'
import type { Cursor, Picked, PlanView } from '../types'

const PLUGIN = 'plan-pane-md'
const PANE = 'plan-md'
const TITLE = 'Plan (Markdown)'
const APPROVAL = 'On the plan: approved.'

// A comment quotes at most this many lines of its block.
const QUOTED_LINES = 20
// The engine draws the first 100,000 characters of a pane and drops the buttons after them.
const DRAWN_CHARACTERS = 90_000

// Worked out at session start: the home folder, the project root, and the folders
// whose Markdown files the pane follows (plan mode's own, and reviews/ in the project).
let HOME = ''
let ROOT = ''
let DIRS: string[] = []

const EMPTY: PlanView = { path: null, mtimeMs: 0, text: '' }
const view = atom({ plugin: 'plan-pane-md', key: 'view' } as const, EMPTY, { shape: 'view-1' })
const NO_CURSOR: Cursor = { turn: 0, at: null, row: null, editing: null }
const cursor = atom({ plugin: 'plan-pane-md', key: 'cursor' } as const, NO_CURSOR, { shape: 'cursor-3' })

const watched = (path: string) => path.endsWith('.md') && DIRS.some(dir => path.startsWith(`${dir}/`))
const boxKey = (block: Block) => `block:${block.id}`
const place = ({ line, endLine }: Picked | Block) => (line === endLine ? `line ${line}` : `lines ${line}-${endLine}`)

async function findDirs($: Engine) {
  HOME = (await $.env.get('HOME')) ?? ''
  ROOT = await $.session.root().catch(() => '')
  const config = (await $.env.get('CLAUDE_CONFIG_DIR')) || (HOME && `${HOME}/.claude`)
  DIRS = [ROOT && `${ROOT}/reviews`, config && `${config}/plans`].filter(dir => dir !== '')
}

// A path the person or Claude named: absolute, ~/..., or relative to the project root.
function resolvePath(raw: string): string {
  const path = raw.trim().replace(/^(["'])(.*)\1$/, '$2')
  if (path.startsWith('/')) return path
  if (path.startsWith('~/') && HOME) return `${HOME}/${path.slice(2)}`
  return ROOT ? `${ROOT}/${path}` : path
}

// The engine refuses a tree with a control character in it, so none gets into the view.
const clean = (text: string) =>
  text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, '')

type Parsed = { path: string; text: string; blocks: Block[]; undrawn: Block | undefined }
let parsed: Parsed | null = null

// The blocks to draw, and the first one there is no room for.
function parse({ path, text }: PlanView): Pick<Parsed, 'blocks' | 'undrawn'> {
  if (!path) return { blocks: [], undrawn: undefined }
  if (parsed?.path !== path || parsed.text !== text) {
    const all = split(path, text)
    let used = 0
    const end = all.findIndex(b => (used += b.text.length) > DRAWN_CHARACTERS)
    parsed = { path, text, blocks: end < 0 ? all : all.slice(0, end), undrawn: end < 0 ? undefined : all[end] }
  }
  return parsed
}

const open = ($: Engine) => $.ui.open({ id: PANE, title: TITLE })

const mark = ($: Engine, at: string | null) => update($, cursor, c => ({ ...c, at, row: idOf(at) ?? c.row }))

// Move the pane's focus, where the pane holds the keyboard: elsewhere the engine refuses, and
// nothing has to move. The `ui.focus` hook below doesn't hear every move made here, so note it.
async function focus($: Engine, key: string) {
  const { deny } = await $.ui.focus({ requestId: PANE, key })
  if (deny === undefined) await mark($, key)
}

// Put the file's new text in the view, with the pick and the focus on the block they were on,
// or on the one that took its place. An open comment box keeps the focus by itself: it is
// the first element, so nothing shifts it.
async function keepPlace($: Engine, old: PlanView, next: PlanView) {
  const { at, row } = await read($, cursor)
  const picked = parse(old).blocks.find(b => b.id === row)
  const now = picked && locate(parse(next).blocks, picked)
  await update($, view, () => next)
  const { turn } = await update($, cursor, c => ({ ...c, turn: c.turn + 1, row: now?.id ?? null }))
  if (now && idOf(at) !== null) await focus($, rowKey(turn, now))
}

// Put another file in the view, with nothing picked in it.
async function replace($: Engine, next: PlanView) {
  await update($, view, () => next)
  await update($, cursor, c => ({ ...NO_CURSOR, turn: c.turn + 1 }))
}

// Load the file at `path` into the view when it changed since the last look. False when it
// can't be read (not there yet, or no text): the pane then keeps what it shows.
async function refresh($: Engine, path: string): Promise<boolean> {
  const stat = await $.fs.stat(path).catch(() => null)
  if (!stat) return false
  const cur = await read($, view)
  if (cur.path === path && cur.mtimeMs === stat.mtimeMs) return true
  const raw = await $.fs.read(path).catch(() => null)
  if (raw === null) return false
  const next = { path, mtimeMs: stat.mtimeMs, text: clean(raw) }
  if (cur.path === path) await keepPlace($, cur, next)
  else await replace($, next)
  return true
}

// The newest .md across the watched folders, for when no plan-mode event named one.
async function newest($: Engine): Promise<string | null> {
  const found: { path: string; mtimeMs: number }[] = []
  for (const dir of DIRS) {
    // A folder that isn't there holds no plans.
    for (const f of await $.fs.list(dir).catch(() => [])) {
      if (f.kind === 'file' && f.name.endsWith('.md')) found.push({ path: `${dir}/${f.name}`, mtimeMs: f.mtimeMs })
    }
  }
  found.sort((a, b) => b.mtimeMs - a.mtimeMs)
  return found[0]?.path ?? null
}

// Follow the file on show, or the newest plan while there is none.
async function follow($: Engine) {
  const path = (await read($, view)).path ?? (await newest($))
  if (path) await refresh($, path)
}

// Show any file in the pane, and follow it from now on.
async function show($: Engine, raw: string): Promise<{ path: string; isShown: boolean }> {
  const path = resolvePath(raw)
  const isShown = await refresh($, path)
  if (isShown) await open($)
  return { path, isShown }
}

// Scroll the pane as little as shows the whole block, or the top of one taller than the pane.
const reveal = ($: Engine, block: Block) => $.ui.scroll({ to: { key: boxKey(block) }, in: PANE })

// Open a block's comment box and move the keyboard into it.
async function startComment($: Engine, { id, line, endLine, source }: Block) {
  await update($, cursor, c => ({ ...c, row: id, editing: { id, line, endLine, source } }))
  await focus($, commentKey(id))
}

// Hand the comment to Claude as a prompt, quoting the block it is about.
async function sendComment($: Engine, value: string) {
  const { editing } = await read($, cursor)
  const cur = await read($, view)
  const { turn } = await update($, cursor, c => ({ ...c, turn: c.turn + 1, editing: null }))
  if (!editing || !cur.path) return
  const now = locate(parse(cur).blocks, editing)
  if (now) await focus($, rowKey(turn, now))
  const note = value.trim()
  if (!note) return

  // The file may have changed while the person typed: name the lines the block stands at now.
  const about = now?.source === editing.source ? now : editing
  const lines = about.source.split('\n')
  const quoted = lines.slice(0, QUOTED_LINES).map(l => `> ${l}`.trimEnd())
  if (lines.length > QUOTED_LINES) quoted.push(`> … (${lines.length - QUOTED_LINES} more lines)`)
  await $.prompt.submit({ text: `Comment on ${cur.path}, ${place(about)}:\n${quoted.join('\n')}\n\n${note}` })
  await $.ui.toast('Comment sent to Claude')
}

async function approve($: Engine) {
  await $.prompt.submit({ text: APPROVAL })
  await $.ui.toast('Approval sent to Claude')
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await findDirs($)
    await $.tool.register({
      name: 'open',
      description:
        'Open a file (Markdown or text) in the Plan (Markdown) pane beside the chat, where the user can read it formatted and comment on single blocks. Use it when the user asks to see a file in the plan pane, or to put something in front of them for review.',
      inputSchema: {
        type: 'object',
        properties: { path: { type: 'string', description: 'The file: absolute, ~/..., or relative to the project root' } },
        required: ['path'],
      },
      isReadOnly: true,
    })
    await $.command.register({
      name: PLUGIN,
      description: "Show Claude's current plan, or the file you name, as formatted Markdown in a pane beside the chat",
      argumentHint: '[path]',
    })
    $.clock.every(2000, () => follow($))

    return next(e)
  })

  on('tool.run', { tool: 'mcp__plan-pane-md__open' }, async ($, e) => {
    // The model writes the input, so `path` may be missing whatever its type says.
    if (!e.path?.trim()) return { result: 'No path given.' }
    const { path, isShown } = await show($, e.path)
    return { result: isShown ? `Opened ${path} in the Plan (Markdown) pane.` : `Could not read ${path}.` }
  })

  on('command.run', { command: 'plan-pane-md' }, async ($, e) => {
    if (e.args.trim()) {
      const { path, isShown } = await show($, e.args)
      return { text: isShown ? `Showing ${path}.` : `Could not read ${path}.` }
    }
    await follow($)
    await open($)

    return { text: 'Plan (Markdown) pane opened.' }
  })

  // Plan mode names the plan file on its reminders: follow it and show the pane.
  on('prompt.attachment', { type: ['plan_mode', 'plan_mode_reentry', 'plan_mode_exit'] }, async ($, e, next) => {
    const path = e.detail?.planFilePath
    if (path) {
      if (!(await refresh($, path))) await replace($, { path, mtimeMs: 0, text: '' })
      void open($)
    }

    return next(e)
  })

  // A write to the file on show updates the pane at once; one to a watched folder opens it too.
  on('tool.call', { tool: ['Write', 'Edit'] }, async ($, e, next) => {
    const ran = await next(e)
    const path = 'file_path' in e && typeof e.file_path === 'string' ? e.file_path : ''
    if (path && (watched(path) || path === (await read($, view)).path)) {
      await refresh($, path)
      if (watched(path)) void open($)
    }

    return ran
  })

  // Remember which element has the focus, so → knows what to comment on.
  on('ui.focus', { requestId: PANE }, async ($, e, next) => {
    await mark($, e.element ?? null)
    return next(e)
  })

  // → at the prompt, with the cursor at the end of the draft, moves the keyboard into the
  // pane, onto the block picked last or the first one. Esc brings it back.
  on('ui.key', { component: 'Prompt', plugin: '*', key: 'right' }, async ($, e, next) => {
    if (e.ctrl || e.meta || e.shift) return next(e)
    const { blocks } = parse(await read($, view))
    if (blocks.length === 0) return next(e)
    const box = await $.prompt.read()
    if (box.cursor < box.text.length) return next(e)
    const { row, turn } = await read($, cursor)
    const block = blocks.find(b => b.id === row) ?? blocks[0]!
    await $.ui.open({ id: PANE, title: TITLE, focus: true })
    await focus($, rowKey(turn, block))
    return {}
  })

  // ↑ and ↓ pick the block before or after, and bring it into view whole. Left to the engine
  // they scroll the pane by a row whenever the file is longer than the pane.
  on('ui.key', { component: 'Pane', requestId: PANE, key: ['up', 'down'] }, async ($, e, next) => {
    if (e.ctrl || e.meta || e.shift) return next(e)
    const c = await read($, cursor)
    if (isCommentKey(c.at)) return next(e)
    const to = neighbour(parse(await read($, view)).blocks, c, e.key)
    if (!to) return next(e)
    await focus($, to.key)
    if (to.block) await reveal($, to.block)
    return {}
  })

  // → on a block opens its comment box, as Enter does through the button's press.
  on('ui.key', { component: 'Pane', requestId: PANE, key: 'right' }, async ($, e, next) => {
    if (e.ctrl || e.meta || e.shift) return next(e)
    const block = focusedBlock(parse(await read($, view)).blocks, await read($, cursor))
    if (!block) return next(e)
    await startComment($, block)
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Markdown } = $.ui.resolve(e)
    const cur = await read($, view)
    const c = await read($, cursor)
    if (!cur.path) {
      return <Text dimColor>Nothing to review yet. Plans and anything Claude wants your feedback on show here.</Text>
    }

    const name = cur.path.split('/').pop()
    const { blocks, undrawn } = parse(cur)
    if (blocks.length === 0 && !undrawn) {
      return (
        <Box flexDirection="column" gap={1}>
          <Text dimColor>{name}</Text>
          <Text dimColor>The file is empty so far.</Text>
        </Box>
      )
    }

    const editing = c.editing ? locate(blocks, c.editing) : undefined
    const box =
      c.editing && editing ? (
        <Input
          key={commentKey(c.editing.id)}
          autoFocus
          label={`Comment on ${place(editing)}`}
          submitLabel="send"
          onSubmit={value => sendComment($, value)}
        />
      ) : null
    // The terminal scrolls the blocks alone, so there the box stays put above them, in sight
    // whatever the block's height. Elsewhere the whole tree scrolls, and it stands under its block.
    const isPinned = e.surface === 'terminal'
    const maxIndent = Math.floor(e.props.bodyColumns / 3)

    return (
      <Box flexDirection="column">
        <Text dimColor>{`${name} · ↑↓ pick a block · → or Enter to comment · Esc back to the prompt`}</Text>
        {isPinned ? box : null}
        <Box flexDirection="column" overflowY="scroll">
          {blocks.map(b => {
            const isPicked = b === editing || (e.props.isFocused && c.at === rowKey(c.turn, b))
            return (
              <Box key={boxKey(b)} flexDirection="column" marginTop={b.gap || b.kind === 'heading' ? 1 : 0}>
                <Box backgroundColor={isPicked ? 'userMessageBackground' : undefined}>
                  <Box width={2} flexShrink={0}>
                    <Button key={rowKey(c.turn, b)} plain dimColor label="›" onPress={() => startComment($, b)} />
                  </Box>
                  <Box flexDirection="column" flexGrow={1} flexShrink={1} marginLeft={Math.min(b.indent, maxIndent)}>
                    {b.kind === 'line' ? <Text>{b.text}</Text> : <Markdown text={b.text} />}
                  </Box>
                </Box>
                {b === editing && !isPinned ? box : null}
              </Box>
            )
          })}
          {undrawn ? (
            <Text dimColor>{`The file goes on from line ${undrawn.line}. Open it in an editor to read the rest.`}</Text>
          ) : null}
          <Box marginTop={1}>
            <Button key={APPROVE} variant="primary" onPress={() => approve($)}>
              Approve
            </Button>
          </Box>
        </Box>
      </Box>
    )
  })
}
