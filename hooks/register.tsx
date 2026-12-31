// Based on plan-pane 0.2.0 by jasonfen (MIT, see LICENSE):
// https://github.com/jasonfen/claude-plan-pane
import { atom, read, update } from 'claude-code'
import type { EngineInterface as Engine, Register } from 'claude-code'

import { locate, split } from './blocks'
import type { Block } from './blocks'
import { compare } from './changes'
import type { Changes } from './changes'
import { COLUMN_GAP, heading, item, plain, table } from './layout'
import { APPROVE, SEND, commentKey, focusedBlock, idOf, isCommentKey, neighbour, rowKey } from './pick'
import { DELETE, EXPLAIN, approvalPrompt, commentPrompt, place } from './prompts'
import type { Cursor, Draft, Picked, PlanView, Sent, Shown } from '../types'

const PLUGIN = 'plan-pane-md'
const PANE = 'plan-md'
const TITLE = 'Plan (Markdown)'

// How many lines tall the comment box is.
const BOX_ROWS = 3
// Under a picked block that was edited, at most this many lines of how it read before.
const OLD_LINES = 8
// An answer under a block is cut here: the chat has all of it.
const ANSWER_CHARACTERS = 3000
// The engine draws the first 100,000 characters of a pane and drops the buttons after them.
const DRAWN_CHARACTERS = 90_000

// The mark beside a comment Claude is on grows and shrinks through these.
const PULSE = ['·', '✢', '✳', '✶', '✻', '✽', '✻', '✶', '✳', '✢']
const PULSE_MS = 150
// How long the session is idle before a comment no turn took up is dropped, such as one taken
// out of the queue. Between two queued prompts the session may be idle for a moment.
const IDLE_MS = 2000

// Worked out at session start: the home folder, the project root, and the folders
// whose Markdown files the pane follows (plan mode's own, and reviews/ in the project).
let HOME = ''
let ROOT = ''
let DIRS: string[] = []

// The file the pane follows. Kept with the conversation, so that a session that is resumed or
// moved to the background still shows it; `view` holds the text it had at the last look.
const file = atom({ plugin: 'plan-pane-md', key: 'file' } as const, null, { shape: 'file-2' })
const EMPTY: PlanView = { path: null, mtimeMs: 0, text: '' }
const view = atom({ plugin: 'plan-pane-md', key: 'view' } as const, EMPTY, { shape: 'view-1' })
// The file as it read when the person's last prompt began its turn: what changed is measured from it.
const base = atom({ plugin: 'plan-pane-md', key: 'base' } as const, EMPTY, { shape: 'view-1' })
const NO_CURSOR: Cursor = { turn: 0, at: null, row: null, editing: null }
const cursor = atom({ plugin: 'plan-pane-md', key: 'cursor' } as const, NO_CURSOR, { shape: 'cursor-3' })
// The comments not sent yet, kept with the conversation as the file is.
const NO_DRAFTS: Draft[] = []
// The file plan mode named last.
const named = atom({ plugin: 'plan-pane-md', key: 'named' } as const, null, { shape: 'named-1' })
const drafts = atom({ plugin: 'plan-pane-md', key: 'drafts' } as const, NO_DRAFTS, { shape: 'drafts-1' })
// The comments Claude is on or has answered, and the step the mark of the first is at.
const NONE: Sent[] = []
const sent = atom({ plugin: 'plan-pane-md', key: 'sent' } as const, NONE, { shape: 'sent-2' })
const beat = atom({ plugin: 'plan-pane-md', key: 'beat' } as const, 0)

const watched = (path: string) => path.endsWith('.md') && DIRS.some(dir => path.startsWith(`${dir}/`))
const boxKey = (block: Block) => `block:${block.id}`
const noteKey = (id: string) => `note:${id}`
const picked = ({ id, line, endLine, source }: Picked): Picked => ({ id, line, endLine, source })
const isOpen = (s: Sent) => s.answer === null
const count = (n: number) => (n === 1 ? '1 comment' : `${n} comments`)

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

// Words from the model for a title or a button: one short line, or none.
function label(words: unknown, length: number): string | null {
  const line = typeof words === 'string' ? clean(words).replace(/\s+/g, ' ').trim() : ''
  return line === '' ? null : line.length > length ? `${line.slice(0, length - 1)}…` : line
}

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

let compared: { from: string; to: string; changes: Changes } | null = null

// What changed in the file since the person's last prompt, if anything.
function changesSince(from: PlanView, to: PlanView): Changes | null {
  if (!to.path || from.path !== to.path || from.text === to.text || from.text.trim() === '') return null
  if (compared?.from !== from.text || compared.to !== to.text) {
    compared = { from: from.text, to: to.text, changes: compare(split(to.path, from.text), parse(to).blocks) }
  }
  return compared.changes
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
// or on the one that took its place.
async function keepPlace($: Engine, old: PlanView, next: PlanView) {
  const { at, row } = await read($, cursor)
  const was = parse(old).blocks.find(b => b.id === row)
  const now = was && locate(parse(next).blocks, was)
  await update($, view, () => next)
  const { turn } = await update($, cursor, c => ({ ...c, turn: c.turn + 1, row: now?.id ?? null }))
  if (now && idOf(at) !== null) await focus($, rowKey(turn, now))
}

// Put another file in the view, with nothing picked in it, and follow it from now on.
async function replace($: Engine, next: PlanView & { path: string }) {
  const { path } = next
  await update($, file, f => (f?.path === path ? f : { path, title: null, approve: null }), { lasts: 'transcript' })
  await update($, view, () => next)
  await update($, cursor, c => ({ ...NO_CURSOR, turn: c.turn + 1 }))
}

// The file the pane is on, if any.
const current = async ($: Engine) => (await read($, file))?.path ?? (await read($, view)).path

const pane = async ($: Engine) => (await $.ui.panes()).find(p => p.id === PANE)

// Whether the person has the keyboard in a comment box.
async function isTyping($: Engine): Promise<boolean> {
  const { at, editing } = await read($, cursor)
  return editing !== null && isCommentKey(at) && ((await pane($))?.isFocused ?? false)
}

// Take the comments off that `isDone` picks.
async function settle($: Engine, isDone: (s: Sent) => boolean) {
  if ((await read($, sent)).some(isDone)) await update($, sent, all => all.filter(s => !isDone(s)))
}

// Move the mark of the open comments on, until there are none.
let stopPulse: (() => void) | null = null
function pulse($: Engine) {
  stopPulse ??= $.clock.every(PULSE_MS, async () => {
    if ((await read($, sent)).some(isOpen)) {
      await update($, beat, n => (n + 1) % PULSE.length)
    } else {
      stopPulse?.()
      stopPulse = null
    }
  }).cancel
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
  if (cur.path !== path) {
    await replace($, next)
    await loadDrafts($, path)
    return true
  }
  await keepPlace($, cur, next)
  // The block a running turn was asked about reads differently now: that comment is dealt with.
  const sources = new Set(parse(next).blocks.map(b => b.source))
  await settle($, s => s.path === path && s.turnId !== null && !sources.has(s.about.source))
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

// Catch up with the file the pane is on, and with no other: a plan of another session never
// shows by itself. It waits while the person types a comment. The terminal keeps the focus on
// the nth element, so rows that shift above the box would take the keyboard out of it.
async function follow($: Engine) {
  const path = await current($)
  if (path && !(await isTyping($))) await refresh($, path)
}

// Show any file in the pane, and follow it from now on. Without `labels` it keeps those it has.
async function show($: Engine, raw: string, labels?: Omit<Shown, 'path'>): Promise<{ path: string; isShown: boolean }> {
  const path = resolvePath(raw)
  const isShown = await refresh($, path)
  if (isShown) {
    if (labels) await update($, file, () => ({ path, ...labels }), { lasts: 'transcript' })
    await open($)
  }
  return { path, isShown }
}

// Scroll the pane as little as shows the whole element, or the top of one taller than the pane.
// A scroll that fails is logged: the block is picked, and its comment box open, all the same.
async function reveal($: Engine, key: string) {
  try {
    const { deny } = await $.ui.scroll({ to: { key }, in: PANE })
    if (deny !== undefined) $.ui.log(`no scroll to ${key}: ${deny}`, { to: 'debug' })
  } catch (error) {
    $.ui.log(`scroll to ${key} failed: ${String(error)}`, { to: 'debug' })
  }
}

// Open the comment box under a block, move the keyboard into it and bring it into view.
async function startComment($: Engine, { id, line, endLine, source }: Block) {
  await update($, cursor, c => ({ ...c, row: id, editing: { id, line, endLine, source } }))
  await focus($, commentKey(id))
  await reveal($, noteKey(id))
}

// The comments not sent yet, by file, on disk: also the text still in the box, which is in no
// value of the session, since writing one draws the pane again.
const storeKey = (path: string) => `drafts:${path}`
let saving: Promise<void> = Promise.resolve()
function save($: Engine, path: string, mine: () => Draft[] | null): Promise<void> {
  saving = saving.then(async () => {
    const all = mine()
    if (all === null) return
    try {
      await (all.length ? $.store.set(storeKey(path), all) : $.store.delete(storeKey(path)))
    } catch (error) {
      await $.ui.toast(`Comments are not saved for when you leave this session: ${String(error)}`)
    }
  })
  return saving
}

// Change the comments on a file that wait to be sent, here and on disk.
async function changeDrafts($: Engine, path: string, change: (mine: Draft[]) => Draft[]) {
  const all = await update($, drafts, all => [...all.filter(d => d.path !== path), ...change(all.filter(d => d.path === path))])
  await save($, path, () => all.filter(d => d.path === path))
}

// Bring back the comments on a file from disk. Those made before they were kept there stay.
async function loadDrafts($: Engine, path: string) {
  await saving
  const kept = (await $.store.get(storeKey(path)).catch(() => undefined)) as Draft[] | undefined
  if (Array.isArray(kept)) await update($, drafts, all => [...all.filter(d => d.path !== path), ...kept])
  else {
    const mine = (await read($, drafts)).filter(d => d.path === path)
    if (mine.length) await save($, path, () => mine)
  }
}

const withNote = (mine: Draft[], blocks: Block[], block: Block, draft: Draft) => [
  ...mine.filter(d => locate(blocks, d.about) !== block),
  ...(draft.note ? [draft] : []),
]

// Save what stands in the open box, on disk only: drawing it again would disturb the typing.
// While one save runs, only the last text waits.
let typed: Draft[] | null = null
async function keepTyped($: Engine, value: string) {
  const { editing } = await read($, cursor)
  const { path, ...rest } = await read($, view)
  const { blocks } = parse({ path, ...rest })
  const block = editing && locate(blocks, editing)
  if (!path || !block) return
  const mine = (await read($, drafts)).filter(d => d.path === path)
  const isWaiting = typed !== null
  typed = withNote(mine, blocks, block, { path, about: editing, note: value.trim() })
  if (isWaiting) return
  await save($, path, () => {
    const last = typed
    typed = null
    return last
  })
}

// Put the comment on a block among those to send, in place of the one it had. An empty one takes it off.
async function setDraft($: Engine, path: string, blocks: Block[], block: Block, note: string, about = picked(block)) {
  typed = null
  await changeDrafts($, path, mine => withNote(mine, blocks, block, { path, about, note }))
  if (note) await settle($, s => !isOpen(s) && s.path === path && locate(blocks, s.about) === block)
}

// Close the comment box and keep what is in it.
async function keepComment($: Engine, value: string) {
  const { editing } = await read($, cursor)
  await update($, cursor, c => ({ ...c, turn: c.turn + 1, editing: null }))
  const { path } = await read($, view)
  if (!editing || !path) return
  // The pane stood still while the person typed: catch up first.
  await refresh($, path)
  const { blocks } = parse(await read($, view))
  const block = locate(blocks, editing)
  if (!block) return
  // A block that was rewritten meanwhile is quoted as the person picked it.
  await setDraft($, path, blocks, block, value.trim(), block.source === editing.source ? picked(block) : editing)
  await focus($, rowKey((await read($, cursor)).turn, block))
}

// Hand comments to Claude as one prompt. False when it did not go in.
async function submit($: Engine, path: string, comments: Pick<Draft, 'about' | 'note'>[]): Promise<boolean> {
  const prompt = commentPrompt(path, comments)
  const items = comments.map((c, i) => ({ ...c, path, number: i + 1, prompt, turnId: null, answer: null }))
  // Answers stay until the person sends something new.
  await update($, sent, all => [...all.filter(isOpen), ...items])
  pulse($)
  // The comments stay under their blocks while Claude is on them, so nothing else says they were sent.
  const { drop } = await $.prompt.submit({ text: prompt })
  if (drop === undefined) return true
  await settle($, s => s.prompt === prompt)
  await $.ui.toast(`Not sent: ${drop}`)
  return false
}

// Let a prompt go in without the key that sent it: the engine waits a moment for a key's hook,
// then types the key in the prompt box.
function detach($: Engine, work: Promise<unknown>) {
  work.catch(error => $.ui.toast(`Not sent: ${String(error)}`))
}

// Send every comment on the file at once, in the order of the file.
async function sendDrafts($: Engine) {
  const { path } = await read($, view)
  if (!path) return
  await refresh($, path)
  const { blocks } = parse(await read($, view))
  const mine = (await read($, drafts)).filter(d => d.path === path)
  if (mine.length === 0) return
  const comments = mine
    .map(({ about, note }) => {
      // Name the lines the block stands at now.
      const now = locate(blocks, about)
      return { about: now?.source === about.source ? picked(now) : about, note }
    })
    .sort((a, b) => a.about.line - b.about.line)
  await changeDrafts($, path, () => [])
  // The Send button goes, so the focus can't stay on it.
  const { at, row, turn } = await update($, cursor, c => ({ ...c, turn: c.turn + 1 }))
  const block = blocks.find(b => b.id === row) ?? blocks[0]
  if (at !== null && block) await focus($, rowKey(turn, block))
  if (!(await submit($, path, comments))) await changeDrafts($, path, all => [...mine, ...all])
}

async function approve($: Engine) {
  const { path } = await read($, view)
  if (!path) return
  const unsent = (await read($, drafts)).filter(d => d.path === path).length
  if (unsent > 0) {
    await $.ui.toast(`Not approved: you have ${count(unsent)} to send or take off first`)
    return
  }
  const shown = await read($, file)
  const { drop } = await $.prompt.submit({ text: approvalPrompt(path, shown?.path === path ? shown.approve : null) })
  if (drop !== undefined) {
    await $.ui.toast(`Not approved: ${drop}`)
    return
  }
  await $.ui.toast('Approval sent to Claude')
  await $.ui.close({ id: PANE })
}

const buttons = async ($: Engine, path: string | null) =>
  (await read($, drafts)).some(d => d.path === path) ? [SEND, APPROVE] : [APPROVE]

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await findDirs($)
    await $.tool.register({
      name: 'open',
      description:
        'Open a file (Markdown or text) in the Plan (Markdown) pane beside the chat, where the user can read it formatted and comment on single blocks. Use it when the user asks to see a file in the plan pane, or to put something in front of them for review.',
      inputSchema: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'The file: absolute, ~/..., or relative to the project root' },
          title: { type: 'string', description: 'What to call it at the top of the pane, in place of the file name' },
          approve: {
            type: 'string',
            description: 'The words on the Approve button, saying what an approval sets off, such as "Save the brief". Default: Approve',
          },
        },
        required: ['path'],
      },
      isReadOnly: true,
    })
    await $.tool.register({
      name: 'reply',
      description:
        "Answer one of the user's numbered comments from the Plan (Markdown) pane. The answer shows under the block the comment is on. Use it only for a comment that asks something.",
      inputSchema: {
        type: 'object',
        properties: {
          comment: { type: 'integer', description: "The comment's number in the user's message" },
          text: { type: 'string', description: 'The answer, in short Markdown' },
        },
        required: ['comment', 'text'],
      },
      isReadOnly: true,
    })
    await $.command.register({
      name: PLUGIN,
      description: "Show Claude's current plan, or the file you name, as formatted Markdown in a pane beside the chat",
      argumentHint: '[path]',
    })
    $.clock.every(2000, () => follow($))
    const { path } = await read($, view)
    if (path) await loadDrafts($, path)
    // A reload of the mod may have missed the end of a turn.
    await settle($, isOpen)

    return next(e)
  })

  on('tool.run', { tool: 'mcp__plan-pane-md__open' }, async ($, e) => {
    // The model writes the input, so `path` may be missing whatever its type says.
    if (!e.path?.trim()) return { result: 'No path given.' }
    const { path, isShown } = await show($, e.path, { title: label(e.title, 80), approve: label(e.approve, 40) })
    return { result: isShown ? `Opened ${path} in the Plan (Markdown) pane.` : `Could not read ${path}.` }
  })

  on('tool.run', { tool: 'mcp__plan-pane-md__reply' }, async ($, e) => {
    const answer = typeof e.text === 'string' ? clean(e.text).trim() : ''
    if (!answer) return { result: 'No text given.' }
    const isMeant = (s: Sent) => s.turnId !== null && s.number === Number(e.comment)
    const meant = (await read($, sent)).findLast(isMeant)
    if (!meant) return { result: `There is no comment ${e.comment} to answer in the pane: answer in the chat.` }
    await update($, sent, all => all.map(s => (isMeant(s) && s.prompt === meant.prompt ? { ...s, answer } : s)))
    return { result: 'The answer shows under the comment.' }
  })

  on('command.run', { command: 'plan-pane-md' }, async ($, e) => {
    if (e.args.trim()) {
      const { path, isShown } = await show($, e.args)
      return { text: isShown ? `Showing ${path}.` : `Could not read ${path}.` }
    }
    const path = (await current($)) ?? (await newest($))
    if (path) await refresh($, path)
    await open($)

    return { text: 'Plan (Markdown) pane opened.' }
  })

  // Plan mode names its plan file on a reminder that comes back every few steps. The first one shows
  // the plan. The later ones leave the pane on what the person opened since.
  on('prompt.attachment', { type: ['plan_mode', 'plan_mode_reentry', 'plan_mode_exit'] }, async ($, e, next) => {
    const path = e.detail?.planFilePath
    if (path && path !== (await read($, named))) {
      await update($, named, () => path, { lasts: 'transcript' })
      if (!(await refresh($, path))) await replace($, { path, mtimeMs: 0, text: '' })
      void open($)
    }

    return next(e)
  })

  // A write to the file on show updates the pane at once. One to another file in a watched
  // folder opens that file, unless the pane is up with a file in it: then a toast names it.
  on('tool.call', { tool: ['Write', 'Edit'] }, async ($, e, next) => {
    const ran = await next(e)
    const path = 'file_path' in e && typeof e.file_path === 'string' ? e.file_path : ''
    if (!path) return ran
    const shown = await current($)
    if (path === shown) {
      await follow($)
      if (watched(path)) void open($)
    } else if (watched(path)) {
      if (shown && (await pane($))) $.ui.toast(`Claude wrote ${path}. To show it: /${PLUGIN} ${path}`, { timeoutMs: 10_000 })
      else await show($, path)
    }

    return ran
  })

  // A comment stays under its block until the turn that handles it ends, or changes the block.
  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined || e.text === '') return next(e)
    const mine = (await read($, sent)).filter(s => e.text.includes(s.prompt))
    if (mine.length > 0) {
      await update($, sent, all => all.map(s => (e.text.includes(s.prompt) ? { ...s, turnId: e.turnId } : s)))
    }
    // From here on count the changes, but let those of the round before stand for an explanation.
    if (mine.length === 0 || mine.some(s => s.note !== EXPLAIN)) {
      await follow($)
      const now = await read($, view)
      await update($, base, () => now)
    }
    return next(e)
  })
  on('turn.complete', async ($, e, next) => {
    const mine = (await read($, sent)).filter(s => s.turnId === e.turnId)
    if (mine.length > 0) {
      // See a last change to the block first: then there is nothing left to answer.
      await follow($)
      const answer = e.reason === 'answer' ? clean(e.answer).trim() : ''
      if (mine.length === 1 && answer) {
        await update($, sent, all => all.map(s => (s.turnId === e.turnId && isOpen(s) ? { ...s, answer } : s)))
      }
      await settle($, s => s.turnId === e.turnId && isOpen(s))
    }
    return next(e)
  })
  let isIdle = true
  on('session.state', ($, e, next) => {
    isIdle = e.status === 'idle'
    if (isIdle) $.clock.after(IDLE_MS, () => (isIdle ? settle($, isOpen) : undefined))
    return next(e)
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
    const cur = await read($, view)
    const to = neighbour(parse(cur).blocks, await buttons($, cur.path), c, e.key)
    if (!to) return next(e)
    await focus($, to.key)
    if (to.block) await reveal($, boxKey(to.block))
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

  // d asks to delete the block, and takes that back. ? asks about it at once. s sends the comments.
  on('ui.key', { component: 'Pane', requestId: PANE, key: ['d', '?', 's'] }, async ($, e, next) => {
    const c = await read($, cursor)
    if (e.ctrl || e.meta || isCommentKey(c.at)) return next(e)
    if (e.key === 's') {
      detach($, sendDrafts($))
      return {}
    }
    const cur = await read($, view)
    const { blocks } = parse(cur)
    const block = focusedBlock(blocks, c)
    if (!cur.path || !block) return next(e)
    if (e.key === '?') {
      detach($, submit($, cur.path, [{ about: picked(block), note: EXPLAIN }]))
      return {}
    }
    const had = (await read($, drafts)).find(d => d.path === cur.path && locate(blocks, d.about) === block)
    await setDraft($, cur.path, blocks, block, had?.note === DELETE ? '' : DELETE)
    return {}
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Input, Markdown } = $.ui.resolve(e)
    const cur = await read($, view)
    const c = await read($, cursor)
    if (cur.path === null) {
      return <Text dimColor>Nothing to review yet. Plans and anything Claude wants your feedback on show here.</Text>
    }

    const { path } = cur
    const shown = await read($, file)
    const labels = shown?.path === path ? shown : null
    const name = labels?.title ?? path.split('/').pop()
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
    // Without a width of its own the terminal cuts pasted text at the edge instead of wrapping it.
    const boxWidth = e.surface === 'terminal' ? { width: Math.max(20, e.props.bodyColumns - 9) } : { flexGrow: 1, flexShrink: 1 }
    const unsent = (await read($, drafts)).filter(d => d.path === path).map(d => ({ ...d, block: locate(blocks, d.about) }))
    const had = editing && unsent.find(d => d.block === editing)?.note
    const box =
      c.editing && editing ? (
        <Box key={noteKey(c.editing.id)} marginLeft={3}>
          <Box width={2} flexShrink={0}>
            <Text color="claude">✻</Text>
          </Box>
          <Box flexDirection="column" {...boxWidth}>
            <Input
              key={commentKey(c.editing.id)}
              autoFocus
              rows={BOX_ROWS}
              placeholder={`Comment on ${place(editing)}`}
              value={had && had !== DELETE ? had : undefined}
              submitLabel="keep"
              onInput={value => void keepTyped($, value)}
              onSubmit={value => keepComment($, value)}
            />
          </Box>
        </Box>
      ) : null
    const open = (await read($, sent)).filter(s => s.path === path).map(s => ({ ...s, block: locate(blocks, s.about) }))
    const mark = open.some(isOpen) ? PULSE[await read($, beat)] : undefined
    const maxIndent = Math.floor(e.props.bodyColumns / 3)

    // The terminal draws Markdown as in a reply. A plan reads better with headings that stand out,
    // code on a ground of its own and tables without a grid, so there those are drawn by hand.
    const isTerminal = e.surface === 'terminal'
    const changes = changesSince(await read($, base), cur)
    const underBlock = (sign: string | undefined, isSaid: boolean, note: string, rest?: string) => (
      <Box marginLeft={3}>
        <Box width={2} flexShrink={0}>
          <Text color="claude">{sign}</Text>
        </Box>
        <Box flexDirection="column" {...boxWidth}>
          <Text dimColor={isSaid}>{note}</Text>
          {rest === undefined ? null : <Markdown text={rest} />}
        </Box>
      </Box>
    )
    const answerOf = ({ answer }: Sent) =>
      answer === null ? undefined : answer.length > ANSWER_CHARACTERS ? `${answer.slice(0, ANSWER_CHARACTERS)}… (the chat has the rest)` : answer
    const oldLine = (l: string) => plain(l.replace(/^(\s*)[-*+]\s/, '$1• '))
    // What was taken out before the block `id`, a line for each block.
    const goneBefore = (id: string) =>
      (changes?.gone.get(id) ?? []).map(b => (
        <Text color="error" dimColor wrap="truncate-end">{` − ${oldLine(b.source.split('\n')[0] ?? '')}`}</Text>
      ))
    // How an edited block read before, while it is picked.
    const before = (old: string) => {
      const lines = old.split('\n')
      return (
        <Box flexDirection="column" marginLeft={3}>
          {lines.slice(0, OLD_LINES).map(l => (
            <Text color="error" dimColor>{`− ${oldLine(l)}`}</Text>
          ))}
          {lines.length > OLD_LINES ? <Text dimColor>{`… ${lines.length - OLD_LINES} more lines`}</Text> : null}
        </Box>
      )
    }
    const draw = (b: Block) => {
      if (b.kind === 'line') return <Text>{b.text}</Text>
      if (!isTerminal) return <Markdown text={b.text} />
      const room = e.props.bodyColumns - 4 - Math.min(b.indent, maxIndent)
      if (b.kind === 'heading') {
        const { level, words } = heading(b)
        return (
          <Box flexDirection="column">
            <Text bold color={level <= 2 ? 'claude' : undefined}>
              {words}
            </Text>
            {level === 1 ? <Text dimColor>{'─'.repeat(Math.max(1, room))}</Text> : null}
          </Box>
        )
      }
      if (b.kind === 'code') {
        return (
          <Box flexDirection="column" backgroundColor="userMessageBackground" paddingX={1}>
            <Markdown text={b.text} />
          </Box>
        )
      }
      const listed = b.kind === 'item' ? item(b) : null
      if (listed) {
        return (
          <Box>
            <Box width={listed.mark.length + 1} flexShrink={0}>
              <Text dimColor={!listed.isDone} color={listed.isDone ? 'success' : undefined}>
                {listed.mark}
              </Text>
            </Box>
            <Box flexDirection="column" flexGrow={1} flexShrink={1}>
              {listed.body.trim() ? <Markdown text={listed.body} dimColor={listed.isDone} /> : null}
            </Box>
          </Box>
        )
      }
      const grid = b.kind === 'table' ? table(b, room) : null
      if (grid) {
        const line = (row: string[], isHead: boolean) => (
          <Box columnGap={COLUMN_GAP}>
            {row.map((text, i) => (
              <Box width={grid.widths[i]} flexShrink={0} justifyContent={grid.isRight[i] ? 'flex-end' : 'flex-start'}>
                {text === '' ? <Text> </Text> : <Markdown text={isHead ? `**${text.replace(/\*\*/g, '')}**` : text} />}
              </Box>
            ))}
          </Box>
        )
        return (
          <Box flexDirection="column">
            {line(grid.head, true)}
            <Text dimColor>{grid.widths.map(w => '─'.repeat(w)).join('─'.repeat(COLUMN_GAP))}</Text>
            <Box flexDirection="column" rowGap={grid.wraps ? 1 : 0}>
              {grid.rows.map(row => line(row, false))}
            </Box>
          </Box>
        )
      }
      return <Markdown text={b.text} />
    }

    return (
      <Box flexDirection="column">
        <Text dimColor>{`${name} · ↑↓ pick · → comment · d delete · ? explain · Esc to the prompt`}</Text>
        <Box flexDirection="column" overflowY="scroll">
          {blocks.map(b => {
            const isPicked = b === editing || (e.props.isFocused && c.at === rowKey(c.turn, b))
            const change = changes?.changed.get(b.id)
            return (
              <Box key={boxKey(b)} flexDirection="column" marginTop={b.gap || b.kind === 'heading' ? 1 : 0}>
                {goneBefore(b.id)}
                <Box backgroundColor={isPicked ? 'userMessageBackground' : undefined}>
                  <Box width={3} flexShrink={0}>
                    <Button key={rowKey(c.turn, b)} plain dimColor label={isTerminal && !isPicked ? ' ' : '›'} onPress={() => startComment($, b)} />
                    <Text color={change?.kind === 'new' ? 'success' : 'warning'}>{change ? (change.kind === 'new' ? '+' : '~') : ' '}</Text>
                  </Box>
                  <Box flexDirection="column" flexGrow={1} flexShrink={1} marginLeft={Math.min(b.indent, maxIndent)}>
                    {draw(b)}
                  </Box>
                </Box>
                {isPicked && change?.kind === 'edited' ? before(change.old) : null}
                {open
                  .filter(s => s.block === b)
                  .map(s => underBlock(isOpen(s) ? mark : '✻', true, s.note === EXPLAIN ? 'Explain this.' : s.note, answerOf(s)))}
                {b === editing ? null : unsent.filter(d => d.block === b).map(d => underBlock('✻', false, `${d.note} (not sent)`))}
                {b === editing ? box : null}
              </Box>
            )
          })}
          {undrawn ? (
            <Text dimColor>{`The file goes on from line ${undrawn.line}. Open it in an editor to read the rest.`}</Text>
          ) : null}
          {goneBefore('')}
        </Box>
        <Box marginTop={1} columnGap={2}>
          {unsent.length > 0 ? (
            <Button key={SEND} variant="primary" onPress={() => sendDrafts($)}>
              {`Send ${count(unsent.length)}${isTerminal ? ' (s)' : ''}`}
            </Button>
          ) : null}
          <Button key={APPROVE} variant={unsent.length > 0 ? 'secondary' : 'primary'} onPress={() => approve($)}>
            {labels?.approve ?? 'Approve'}
          </Button>
        </Box>
      </Box>
    )
  })
}
