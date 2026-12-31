import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const PLAN = '/home/user/.claude/plans/test-plan.md'
const TEXT = `---
tags: x
---
# Plan **one**

1. Do the thing
   - nested *item*
2. Then the other

| Column | Type |
|---|---|
| \`id\` | uuid |

\`\`\`ts
const a = 1
\`\`\``

const SURFACES = ['terminal', 'desktop', 'vscode', 'mobile'] as const

const pane = (isFocused = false) =>
  ({
    plugin: 'plan-pane-md',
    component: 'Pane',
    requestId: 'plan-md',
    props: {
      title: 'Plan (Markdown)',
      isFocused,
      bodyColumns: 60,
      placement: 'dock',
      scroll: { offset: 0, bodyRows: 30 },
      view: {},
    },
  }) as const

// Stands for the engine beneath the mod: files in memory, and a record of what the mod did.
async function start(
  $: Engine,
  on: On,
  files: Record<string, string> = { [PLAN]: TEXT },
  env: Record<string, string> = {},
  stored: Record<string, unknown> | null = {},
) {
  const disk = new Map(Object.entries(files).map(([path, text]) => [path, { text, mtimeMs: 1000 }]))
  const prompts: string[] = []
  const opened: string[] = []
  const closed: string[] = []
  const focused: string[] = []
  const toasts: string[] = []
  // What the engine says of the pane: null while it is closed.
  const seat: { pane: { isFocused: boolean } | null } = { pane: null }
  const clock = mock.clock(on)
  if (stored) mock.store(on, stored)
  mock.env(on, { HOME: '/home/user', ...env })
  on('session.root', () => ({ value: '/work/project' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', (_, e) => ({ value: { tool: `mcp__plan-pane-md__${e.name}` } }))
  on('command.register', (_, e) => ({ value: { command: e.name } }))
  on('fs.stat', (_, e) => {
    const file = disk.get(e.path)
    if (!file) return { deny: 'ENOENT' }
    return { value: { kind: 'file' as const, size: file.text.length, mtimeMs: file.mtimeMs, isLink: false } }
  })
  on('fs.read', (_, e) => ({ value: disk.get(e.path)?.text ?? '' }))
  on('fs.list', (_, e) => ({
    value: [...disk].flatMap(([path, { text, mtimeMs }]) =>
      path.startsWith(`${e.path}/`)
        ? [{ name: path.slice(e.path.length + 1), kind: 'file' as const, size: text.length, mtimeMs, isLink: false }]
        : [],
    ),
  }))
  on('ui.open', (_, e) => {
    opened.push(e.id)
    seat.pane ??= { isFocused: false }
    return { value: { isPlaced: true } }
  })
  on('ui.close', (_, e) => {
    closed.push(e.id)
    seat.pane = null
    return { value: undefined }
  })
  on('ui.focus', { plugin: '*' }, (_, e) => {
    focused.push(e.element ?? '')
    return {}
  })
  // The kit has no window to scroll, so each `$.ui.scroll` fails here, and the mod logs it.
  on('ui.log', () => ({ value: undefined }))
  on('ui.panes', () => ({
    value: seat.pane ? [{ id: 'plan-md', title: 'Plan (Markdown)', isShown: true, isPlaced: true, ...seat.pane }] : [],
  }))
  on('ui.toast', (_, e) => {
    toasts.push(e.text ?? '')
    return { value: undefined }
  })
  on('prompt.attachment', (_, e) => ({ text: e.text }))
  const refuse: { reason: string | null } = { reason: null }
  on('prompt.submit', (_, e) => {
    if (refuse.reason !== null) return { drop: refuse.reason }
    prompts.push(e.text)
    return { text: e.text }
  })
  on('tool.call', () => ({ result: {} }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('session.state', (_, e) => ({ status: e.status }))
  await $.session.start({ cwd: '/work/project', surface: 'terminal', isInteractive: true })
  let time = 1000
  const write = (path: string, text: string) => disk.set(path, { text, mtimeMs: (time += 1000) })
  return { clock, prompts, opened, closed, focused, toasts, seat, refuse, write }
}

const run = ($: Engine, args = '') =>
  $.command.run({
    command: 'plan-pane-md',
    args,
    origin: { kind: 'composer' },
    presentation: { isFullscreen: true, columns: 190 },
  })
const inPane = { component: 'Pane', requestId: 'plan-md', plugin: 'plan-pane-md' } as const
const pick = ($: Engine, element: string) => $.ui.focus({ ...inPane, element, origin: { kind: 'person' } })

type Drawing = { findAll: (query: { type: string }) => Promise<{ key: string | undefined; text: string }[]> }
const drawn = async (ui: Drawing) => (await ui.findAll({ type: 'Markdown' })).map(m => m.text)
const rows = async (ui: Drawing) =>
  (await ui.findAll({ type: 'Button' })).map(b => b.key ?? '').filter(key => key.startsWith('row:'))
const row = async (ui: Drawing, n: number) => (await rows(ui))[n] ?? ''
const boxKey = async (ui: Drawing) => (await ui.findAll({ type: 'Input' }))[0]?.key ?? ''

test('each block is drawn as Markdown with a button of its own, on every surface but the terminal', async ($, on) => {
  await start($, on)
  await run($)
  for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...pane(), surface })
    expect(await drawn(ui)).toEqual([
      '# Plan **one**',
      '1. Do the thing',
      '- nested *item*',
      '2. Then the other',
      '| Column | Type |\n|---|---|\n| `id` | uuid |',
      '```ts\nconst a = 1\n```',
    ])
    expect(await rows(ui)).toHaveLength(6)
    expect((await ui.findAll({ type: 'Button' })).pop()?.text).toBe('Approve')
    await ui.unmount()
  }
})

test('with nothing loaded, and with an empty file, the pane says so and offers no approval', async ($, on) => {
  const { write } = await start($, on, {})
  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Nothing to review yet/ })).toBeDefined()
  write('/work/project/empty.md', '')
  await run($, 'empty.md')
  expect(await ui.find({ type: 'Text', text: /empty so far/ })).toBeDefined()
  expect(await ui.find({ type: 'Button' })).toBe(undefined)
  await ui.unmount()
})

test('a comment names the file and the line, and quotes the text', async ($, on) => {
  const { prompts } = await start($, on)
  await run($)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...pane(true), surface })
    expect(await ui.find({ type: 'Input' })).toBe(undefined)
    await ui.press({ key: await row(ui, 1) })
    expect((await ui.find({ type: 'Input' }))?.props.placeholder).toBe('Comment on line 6')
    await ui.input({ key: await boxKey(ui), text: '  why first? ' })
    await ui.press({ key: 'send' })
    expect(prompts.pop()).toBe(`Comment on ${PLAN}, line 6:\n> 1. Do the thing\n\nwhy first?`)
    expect(await ui.find({ type: 'Input' })).toBe(undefined)
    await ui.unmount()
  }
})

test('a comment on a table quotes all its lines', async ($, on) => {
  const { prompts } = await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await ui.press({ key: await row(ui, 4) })
  await ui.input({ key: await boxKey(ui), text: 'add a column' })
  await ui.press({ key: 'send' })
  expect(prompts).toEqual([
    `Comment on ${PLAN}, lines 10-12:\n> | Column | Type |\n> |---|---|\n> | \`id\` | uuid |\n\nadd a column`,
  ])
  await ui.unmount()
})

test('a long block is quoted in part', async ($, on) => {
  const code = Array.from({ length: 30 }, (_, i) => `line ${i}`)
  const { prompts } = await start($, on, { '/work/project/a.md': ['```', ...code, '```'].join('\n') })
  await run($, 'a.md')
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await ui.press({ key: await row(ui, 0) })
  await ui.input({ key: await boxKey(ui), text: 'shorter' })
  await ui.press({ key: 'send' })
  expect(prompts[0]).toContain('lines 1-32:\n> ```\n> line 0\n')
  expect(prompts[0]).toContain('> line 18\n> … (12 more lines)\n\nshorter')
  await ui.unmount()
})

test('an empty comment closes the box and sends nothing', async ($, on) => {
  const { prompts } = await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await ui.press({ key: await row(ui, 0) })
  await ui.input({ key: await boxKey(ui), text: ' ' })
  expect(await ui.find({ type: 'Input' })).toBe(undefined)
  expect(prompts).toEqual([])
  await ui.unmount()
})

test('Approve names the file', async ($, on) => {
  const { prompts } = await start($, on)
  await run($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...pane(true), surface })
    await ui.press({ key: 'approve' })
    await ui.unmount()
  }
  expect(prompts).toEqual(SURFACES.map(() => `On the plan ${PLAN}: approved.`))
})

test('an approval that was sent closes the pane, and the command brings the file back', async ($, on) => {
  const { closed, toasts, seat } = await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await ui.press({ key: 'approve' })
  await ui.unmount()
  expect(closed).toEqual(['plan-md'])
  expect(toasts).toEqual(['Approval sent to Claude'])
  await run($)
  expect(seat.pane === null).toBe(false)
  const again = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  expect((await rows(again)).length > 0).toBe(true)
  await again.unmount()
})

test('an approval that was not sent leaves the pane open', async ($, on) => {
  const { closed, toasts, refuse } = await start($, on)
  await run($)
  refuse.reason = 'busy'
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await ui.press({ key: 'approve' })
  await ui.unmount()
  expect(closed).toEqual([])
  expect(toasts).toEqual(['Not approved: busy'])
})

test('the block with the focus is drawn picked, while the pane has the keyboard', async ($, on) => {
  await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  const picked = async () => (await ui.findAll({ type: 'Box' })).filter(b => b.props.backgroundColor && b.text.startsWith('›')).map(b => b.text)
  await pick($, await row(ui, 2))
  expect(await picked()).toEqual(['› •nested *item*'])
  await ui.redraw(pane(false).props)
  expect(await picked()).toEqual([])
  await ui.unmount()
})

test('a change to the file shows by itself', async ($, on) => {
  const { clock, write } = await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  write(PLAN, 'New')
  await clock.advance(2000)
  expect(await drawn(ui)).toEqual(['New'])
  await ui.unmount()
})

test('an open comment box follows its block when lines are added above it', async ($, on) => {
  const { clock, prompts, write } = await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await ui.press({ key: await row(ui, 3) })
  const key = await boxKey(ui)
  write(PLAN, TEXT.replace('1. Do', 'Intro.\n\n1. Do'))
  await clock.advance(2000)
  expect(await boxKey(ui)).toBe(key)
  expect((await ui.find({ type: 'Input' }))?.props.placeholder).toBe('Comment on line 10')
  await ui.input({ key, text: 'ok' })
  await ui.press({ key: 'send' })
  expect(prompts).toEqual([`Comment on ${PLAN}, line 10:\n> 2. Then the other\n\nok`])
  await ui.unmount()
})

test('a comment on a block that was rewritten quotes what the person picked', async ($, on) => {
  const { clock, prompts, write } = await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await ui.press({ key: await row(ui, 3) })
  write(PLAN, TEXT.replace('Then the other', 'Something else'))
  await clock.advance(2000)
  await ui.input({ key: await boxKey(ui), text: 'ok' })
  await ui.press({ key: 'send' })
  expect(prompts).toEqual([`Comment on ${PLAN}, line 8:\n> 2. Then the other\n\nok`])
  await ui.unmount()
})

test('plan mode opens the pane on its plan file, also before the file is there', async ($, on) => {
  const { clock, opened, write } = await start($, on, {})
  const detail = { reminder: 'full', planFilePath: PLAN, hasPlan: false } as const
  await $.prompt.attachment({ type: 'plan_mode', text: 'plan mode is on', origin: { kind: 'engine' }, detail })
  expect(opened).toEqual(['plan-md'])
  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /empty so far/ })).toBeDefined()
  write(PLAN, 'first')
  await clock.advance(2000)
  expect(await drawn(ui)).toEqual(['first'])
  await ui.unmount()
})

test('a review Claude writes opens the pane; a file elsewhere does not', async ($, on) => {
  const { opened, write } = await start($, on, {})
  const save = async (path: string) => {
    write(path, 'x')
    await $.tool.call({ tool: 'Write', file_path: path, content: 'x' })
  }
  await save('/work/project/notes.md')
  expect(opened).toEqual([])
  await save('/work/project/reviews/draft.md')
  expect(opened).toEqual(['plan-md'])
})

test('the command and the tool open any path, under either config folder', async ($, on) => {
  const other = '/home/user/.claude-other'
  const files = {
    [`${other}/plans/p.md`]: 'plan',
    '/home/user/a b.md': 'home',
    '/work/project/docs/c.md': 'project',
    '/etc/d.md': 'absolute',
  }
  await start($, on, files, { CLAUDE_CONFIG_DIR: other })
  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  const open = (path: string) => $.tool.run({ tool: 'mcp__plan-pane-md__open', tool_use_id: 't1', path })

  await run($)
  expect(await drawn(ui)).toEqual(['plan'])
  expect(await run($, '~/a b.md')).toMatchObject({ text: 'Showing /home/user/a b.md.' })
  expect(await drawn(ui)).toEqual(['home'])
  expect(await run($, '"docs/c.md"')).toMatchObject({ text: 'Showing /work/project/docs/c.md.' })
  expect(await drawn(ui)).toEqual(['project'])
  expect(await open('/etc/d.md')).toMatchObject({ result: 'Opened /etc/d.md in the Plan (Markdown) pane.' })
  expect(await drawn(ui)).toEqual(['absolute'])
  expect(await open('/etc/none.md')).toMatchObject({ result: 'Could not read /etc/none.md.' })
  expect(await open(' ')).toMatchObject({ result: 'No path given.' })
  expect(await drawn(ui)).toEqual(['absolute'])
  await ui.unmount()
})

test('a file that is no Markdown shows its lines as they are', async ($, on) => {
  await start($, on, { '/work/project/a.ts': '# not a heading\n\n  **x**' })
  await run($, 'a.ts')
  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  expect(await drawn(ui)).toEqual([])
  expect(await ui.find({ type: 'Text', text: '  **x**' })).toBeDefined()
  expect(await rows(ui)).toHaveLength(2)
  await ui.unmount()
})

test('Windows line ends, a byte order mark and control characters do not break the drawing', async ($, on) => {
  await start($, on, { '/work/project/a.md': '\uFEFF# a\r\n\r\nb \u001B[31mred\u0007\r\n' })
  await run($, 'a.md')
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...pane(), surface })
    expect(await drawn(ui)).toEqual(surface === 'terminal' ? ['b [31mred'] : ['# a', 'b [31mred'])
    await ui.unmount()
  }
})

test('a file past what the engine draws says where it stops, and Approve stays', async ($, on) => {
  await start($, on, { '/work/project/a.md': Array.from({ length: 50 }, () => 'x'.repeat(4000)).join('\n\n') })
  await run($, 'a.md')
  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  expect(await rows(ui)).toHaveLength(22)
  expect(await ui.find({ type: 'Text', text: /goes on from line 45\./ })).toBeDefined()
  expect(await ui.find({ key: 'approve' })).toBeDefined()
  await ui.unmount()
})

test('the pane of another mod is left alone', async ($, on) => {
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)
    return <Text>engine</Text>
  })
  const ui = await $.ui.mount({ ...pane(), requestId: 'plan', surface: 'terminal' })
  expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
  await ui.unmount()
})

test('the comment box stands right under its block, on every surface', async ($, on) => {
  await start($, on)
  await run($)
  for (const surface of SURFACES) {
    const ui = await $.ui.mount({ ...pane(true), surface })
    await ui.press({ key: await row(ui, 1) })
    const box = (await ui.findAll({ type: 'Box' })).filter(b => b.key?.startsWith('block:') && b.text.includes('✻'))
    expect(box).toHaveLength(1)
    expect(box[0]?.text).toContain('Do the thing')
    await ui.input({ key: await boxKey(ui), text: '' })
    await ui.unmount()
  }
})

test('the pane stands still while the person types, and the comment has the new line number', async ($, on) => {
  const { clock, prompts, seat, write } = await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await ui.press({ key: await row(ui, 3) })
  const key = await boxKey(ui)
  await pick($, key)
  seat.pane = { isFocused: true }
  const before = await drawn(ui)
  write(PLAN, TEXT.replace('1. Do', 'Intro.\n\n1. Do'))
  await clock.advance(2000)
  expect(await drawn(ui)).toEqual(before)
  await ui.input({ key, text: 'ok' })
  await ui.press({ key: 'send' })
  expect(prompts).toEqual([`Comment on ${PLAN}, line 10:\n> 2. Then the other\n\nok`])
  expect(await drawn(ui)).toContain('Intro.')
  await ui.unmount()
})

test('a box the person left does not hold the pane back', async ($, on) => {
  const { clock, seat, write } = await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await ui.press({ key: await row(ui, 3) })
  await pick($, await boxKey(ui))
  seat.pane = { isFocused: false }
  write(PLAN, 'New')
  await clock.advance(2000)
  expect(await drawn(ui)).toEqual(['New'])
  await ui.unmount()
})

test('a plan of another session never shows by itself; the command brings it', async ($, on) => {
  const { clock } = await start($, on)
  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  await clock.advance(10_000)
  expect(await ui.find({ type: 'Text', text: /Nothing to review yet/ })).toBeDefined()
  await run($)
  expect((await drawn(ui))[0]).toBe('Do the thing')
  await ui.unmount()
})

test('the command without a path keeps the open file, whatever plan is newer', async ($, on) => {
  const { clock, write } = await start($, on, { '/work/project/a.md': 'mine' })
  await run($, 'a.md')
  write(PLAN, 'newer')
  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  await clock.advance(2000)
  await run($)
  expect(await drawn(ui)).toEqual(['mine'])
  await ui.unmount()
})

test('the open file is kept with the conversation', async ($, on) => {
  const kept: unknown[] = []
  on('state.set', (_, e, next) => {
    if (e.plugin === 'plan-pane-md' && e.key === 'file') kept.push([e.value, e.lasts])
    return next(e)
  })
  await start($, on, { '/work/project/a.md': 'mine' })
  await run($, 'a.md')
  expect(kept).toEqual([[{ shape: 'file-2', value: { path: '/work/project/a.md', title: null, approve: null } }, 'transcript']])
})

test('a session that comes back with a kept file shows it, not the newest plan', async ($, on) => {
  on('state.get', (_, e, next) =>
    e.plugin === 'plan-pane-md' && e.key === 'file'
      ? { value: { value: { shape: 'file-2', value: { path: '/work/project/a.md', title: null, approve: null } }, version: 0 } }
      : next(e),
  )
  const { clock } = await start($, on, { [PLAN]: TEXT, '/work/project/a.md': 'mine' })
  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  await clock.advance(2000)
  expect(await drawn(ui)).toEqual(['mine'])
  await ui.unmount()
})

test('a write to another plan leaves the open file alone and says so, until the pane is closed', async ($, on) => {
  const { opened, seat, toasts, write } = await start($, on, { '/work/project/a.md': 'mine' })
  await run($, 'a.md')
  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  const review = '/work/project/reviews/draft.md'
  const save = async () => {
    write(review, 'draft')
    await $.tool.call({ tool: 'Write', file_path: review, content: 'draft' })
  }
  await save()
  expect(await drawn(ui)).toEqual(['mine'])
  expect(opened).toHaveLength(1)
  expect(toasts).toEqual([`Claude wrote ${review}. To show it: /plan-pane-md ${review}`])
  seat.pane = null
  await save()
  expect(await drawn(ui)).toEqual(['draft'])
  expect(opened).toHaveLength(2)
  expect(toasts).toHaveLength(1)
  await ui.unmount()
})

const complete = ($: Engine, turnId: string, answer = 'done') =>
  $.turn.complete({ turnId, answer, durationMs: 1, isAborted: false, reason: 'answer' })
const PULSING = /^[·✢✳✶✻✽]$/

// Sends a comment on row `n`, as the person does.
async function comment($: Engine, n: number, text: string) {
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await ui.press({ key: await row(ui, n) })
  await ui.input({ key: await boxKey(ui), text })
  await ui.press({ key: 'send' })
  const shows = async (words: string) => (await ui.find({ type: 'Text', text: words })) !== undefined
  return { ui, shows }
}

test('a sent comment stays under its block with a pulsing mark, and no toast, until the turn ends', async ($, on) => {
  const { clock, prompts, toasts } = await start($, on)
  await run($)
  const { ui, shows } = await comment($, 1, 'why first?')
  const mark = async () => (await ui.find({ type: 'Text', text: PULSING }))?.text
  expect(toasts).toEqual([])
  const under = (await ui.findAll({ type: 'Box' })).filter(b => b.key?.startsWith('block:') && b.text.includes('why first?'))
  expect(under).toHaveLength(1)
  expect(under[0]?.text).toContain('Do the thing')
  const seen = new Set<string | undefined>()
  for (let i = 0; i < 10; i++) {
    seen.add(await mark())
    await clock.advance(150)
  }
  expect(seen.size).toBe(6)
  await $.turn.start({ text: prompts[0]!, turnId: 't1' })
  await complete($, 'another')
  expect(await shows('why first?')).toBe(true)
  await complete($, 't1', '')
  expect(await shows('why first?')).toBe(false)
  expect(await mark()).toBe(undefined)
  await ui.unmount()
})

test('a sent comment goes once its block is changed, not when another one is', async ($, on) => {
  const { clock, prompts, write } = await start($, on)
  await run($)
  const { ui, shows } = await comment($, 3, 'reword')
  await $.turn.start({ text: prompts[0]!, turnId: 't1' })
  const other = TEXT.replace('Do the thing', 'Do it')
  write(PLAN, other)
  await clock.advance(2000)
  expect(await shows('reword')).toBe(true)
  write(PLAN, other.replace('Then the other', 'Next'))
  await clock.advance(2000)
  expect(await shows('reword')).toBe(false)
  await ui.unmount()
})

test('a comment that waits its turn stays when an earlier one changes the same block', async ($, on) => {
  const { clock, prompts, write } = await start($, on)
  await run($)
  const first = await comment($, 3, 'reword')
  await first.ui.unmount()
  const { ui, shows } = await comment($, 3, 'and shorten')
  await $.turn.start({ text: prompts[0]!, turnId: 't1' })
  write(PLAN, TEXT.replace('Then the other', 'Next'))
  await clock.advance(2000)
  expect([await shows('reword'), await shows('and shorten')]).toEqual([false, true])
  await ui.unmount()
})

test('a comment no turn takes up goes once the session stays idle', async ($, on) => {
  const { clock } = await start($, on)
  await run($)
  const { ui, shows } = await comment($, 1, 'never mind')
  await $.session.state({ status: 'busy' })
  await $.session.state({ status: 'idle' })
  await $.session.state({ status: 'busy' })
  await clock.advance(3000)
  expect(await shows('never mind')).toBe(true)
  await $.session.state({ status: 'idle' })
  await clock.advance(3000)
  expect(await shows('never mind')).toBe(false)
  await ui.unmount()
})

test('the terminal draws headings, items and tables by hand, and marks only the picked block', async ($, on) => {
  await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  expect((await ui.find({ type: 'Text', text: 'Plan one' }))?.props.color).toBe('claude')
  expect(await ui.find({ type: 'Text', text: '•' })).toBeDefined()
  expect(await drawn(ui)).toEqual([
    'Do the thing', 'nested *item*', 'Then the other', '**Column**', '**Type**', '`id`', 'uuid', '```ts\nconst a = 1\n```',
  ])
  await pick($, await row(ui, 2))
  const marks = (await ui.findAll({ type: 'Button' })).map(b => b.text)
  expect(marks).toEqual([' ', ' ', '›', ' ', ' ', ' ', 'Approve'])
  await ui.unmount()
})

test('a table too wide for the pane is left to Markdown', async ($, on) => {
  const wide = `|${' a long name |'.repeat(9)}\n|${'---|'.repeat(9)}`
  await start($, on, { '/work/project/a.md': wide })
  await run($, 'a.md')
  const ui = await $.ui.mount({ ...pane(), surface: 'terminal' })
  expect(await drawn(ui)).toEqual([wide])
  await ui.unmount()
})

const reply = ($: Engine, comment: number, text: string) =>
  $.tool.run({ tool: 'mcp__plan-pane-md__reply', tool_use_id: 'r1', comment, text })

// Puts a comment on row `n` without sending it.
type Pressed = Drawing & {
  press: (at: { key: string }) => Promise<unknown>
  input: (at: { key: string; text: string }) => Promise<unknown>
}
async function keep(ui: Pressed, n: number, text: string) {
  await ui.press({ key: await row(ui, n) })
  await ui.input({ key: await boxKey(ui), text })
}
const says = async (ui: Drawing, words: string) => (await ui.findAll({ type: 'Text' })).some(t => t.text === words)

test('comments wait until they are sent, and go as one prompt in the order of the file', async ($, on) => {
  const { prompts } = await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await keep(ui, 3, 'second')
  await keep(ui, 1, 'first')
  expect(prompts).toEqual([])
  expect(await says(ui, 'first (not sent)')).toBe(true)
  expect((await ui.find({ key: 'send' }))?.text).toBe('Send 2 comments (s)')
  await ui.press({ key: 'send' })
  expect(prompts).toHaveLength(1)
  expect(prompts[0]).toMatch(/^2 comments on .*test-plan\.md:\n\n1\. On line 6:\n> 1\. Do the thing\n\nfirst\n\n2\. On line 8:\n> 2\. Then the other\n\nsecond\n\n/)
  expect(prompts[0]).toContain('mcp__plan-pane-md__reply')
  expect(await ui.find({ key: 'send' })).toBe(undefined)
  expect(await says(ui, 'first')).toBe(true)
  await ui.unmount()
})

test('a second comment on a block takes the place of the first, and an empty one takes it off', async ($, on) => {
  await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await keep(ui, 1, 'one')
  await ui.press({ key: await row(ui, 1) })
  expect((await ui.find({ type: 'Input' }))?.props.value).toBe('one')
  await ui.input({ key: await boxKey(ui), text: 'two' })
  expect([await says(ui, 'one (not sent)'), await says(ui, 'two (not sent)')]).toEqual([false, true])
  await keep(ui, 1, '')
  expect(await ui.find({ key: 'send' })).toBe(undefined)
  await ui.unmount()
})

test('Approve refuses while comments wait', async ($, on) => {
  const { prompts, toasts } = await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await keep(ui, 1, 'wait')
  await ui.press({ key: 'approve' })
  expect(prompts).toEqual([])
  expect(toasts).toEqual(['Not approved: you have 1 comment to send or take off first'])
  await ui.unmount()
})

test('comments that did not go in are kept', async ($, on) => {
  const { refuse, toasts } = await start($, on)
  refuse.reason = 'busy'
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await keep(ui, 1, 'precious')
  await ui.press({ key: 'send' })
  expect(await says(ui, 'precious (not sent)')).toBe(true)
  expect(toasts).toEqual(['Not sent: busy'])
  await ui.unmount()
})

test('the answer to a single comment shows under its block, until the next one is sent', async ($, on) => {
  const { prompts } = await start($, on)
  await run($)
  const { ui, shows } = await comment($, 1, 'why first?')
  await $.turn.start({ text: prompts[0]!, turnId: 't1' })
  await complete($, 't1', 'Because **so**.')
  expect(await drawn(ui)).toContain('Because **so**.')
  expect(await shows('why first?')).toBe(true)
  await keep(ui, 3, 'other')
  await ui.press({ key: 'send' })
  expect(await drawn(ui)).not.toContain('Because **so**.')
  await ui.unmount()
})

test('a changed block gets no answer under it', async ($, on) => {
  const { prompts, write } = await start($, on)
  await run($)
  const { ui, shows } = await comment($, 3, 'reword')
  await $.turn.start({ text: prompts[0]!, turnId: 't1' })
  write(PLAN, TEXT.replace('Then the other', 'Next'))
  await complete($, 't1', 'Reworded it.')
  expect(await shows('reword')).toBe(false)
  expect(await drawn(ui)).not.toContain('Reworded it.')
  await ui.unmount()
})

test('Claude answers one of several comments by its number', async ($, on) => {
  const { prompts } = await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await keep(ui, 1, 'why?')
  await keep(ui, 3, 'reword')
  await ui.press({ key: 'send' })
  expect(await reply($, 1, 'too early')).toMatchObject({ result: expect.stringContaining('no comment 1') })
  await $.turn.start({ text: prompts[0]!, turnId: 't1' })
  expect(await reply($, 1, 'Because.')).toMatchObject({ result: 'The answer shows under the comment.' })
  expect(await reply($, 3, 'x')).toMatchObject({ result: expect.stringContaining('no comment 3') })
  await complete($, 't1', 'All done.')
  expect(await drawn(ui)).toContain('Because.')
  expect(await drawn(ui)).not.toContain('All done.')
  expect([await says(ui, 'why?'), await says(ui, 'reword')]).toEqual([true, false])
  await ui.unmount()
})

test('what changed since the last prompt is marked, and a picked block shows how it read', async ($, on) => {
  const { clock, write } = await start($, on)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  const next = TEXT.replace('Then the other', 'Then another').replace('   - nested *item*\n', '').replace('# Plan **one**', '# Plan **one**\n\nIntro.')
  await $.turn.start({ text: 'please change it', turnId: 't1' })
  expect(await says(ui, '~')).toBe(false)
  write(PLAN, next)
  await clock.advance(2000)
  expect([await says(ui, '+'), await says(ui, '~'), await says(ui, ' − • nested item')]).toEqual([true, true, true])
  expect(await says(ui, '− 2. Then the other')).toBe(false)
  await pick($, await row(ui, 3))
  expect(await says(ui, '− 2. Then the other')).toBe(true)
  await $.turn.start({ text: 'thanks', turnId: 't2' })
  expect([await says(ui, '+'), await says(ui, '~')]).toEqual([false, false])
  await ui.unmount()
})

test('whoever opens a file may name it and its Approve button', async ($, on) => {
  const { prompts } = await start($, on)
  await $.tool.run({ tool: 'mcp__plan-pane-md__open', tool_use_id: 'o1', path: PLAN, title: 'Design\nbrief', approve: 'Save the brief' })
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /^Design brief · / })).toBeDefined()
  expect((await ui.find({ key: 'approve' }))?.text).toBe('Save the brief')
  await run($)
  await ui.press({ key: 'approve' })
  expect(prompts).toEqual([`On the plan ${PLAN}: approved, with the button "Save the brief".`])
  await $.tool.run({ tool: 'mcp__plan-pane-md__open', tool_use_id: 'o2', path: PLAN })
  expect((await ui.find({ key: 'approve' }))?.text).toBe('Approve')
  await ui.unmount()
})

const DRAFTS = `drafts:${PLAN}`

test('a comment is on disk as it is typed, and gone from it once sent or taken off', async ($, on) => {
  const saved = new Map<string, unknown>()
  on('store.get', (_, e) => ({ value: saved.get(e.key) }))
  on('store.set', (_, e) => {
    saved.set(e.key, e.value)
    return { value: undefined }
  })
  on('store.delete', (_, e) => {
    saved.delete(e.key)
    return { value: undefined }
  })
  const notes = () => (saved.get(DRAFTS) as { note: string }[] | undefined)?.map(d => d.note)
  await start($, on, undefined, undefined, null)
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  await ui.press({ key: await row(ui, 1) })
  for (const text of ['h', 'ha', 'half']) await ui.input({ key: await boxKey(ui), text, kind: 'change' })
  expect(notes()).toEqual(['half'])
  expect(await says(ui, 'half (not sent)')).toBe(false)
  await ui.input({ key: await boxKey(ui), text: 'half a comment' })
  await keep(ui, 2, 'another')
  expect(notes()).toEqual(['half a comment', 'another'])
  await keep(ui, 2, '')
  expect(notes()).toEqual(['half a comment'])
  await ui.press({ key: 'send' })
  expect(saved.size).toBe(0)
  await ui.unmount()
})

test('a session that opens the file finds the comments left on it', async ($, on) => {
  const about = { id: 'x', line: 6, endLine: 6, source: '1. Do the thing' }
  const { prompts } = await start($, on, undefined, undefined, { [DRAFTS]: [{ path: PLAN, about, note: 'left here' }] })
  await run($)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  expect(await says(ui, 'left here (not sent)')).toBe(true)
  await ui.press({ key: 'send' })
  expect(prompts[0]).toContain('left here')
  await ui.unmount()
})

test('a reminder of a plan that was shown before leaves the pane on the file opened since', async ($, on) => {
  const other = '/work/project/brief.md'
  await start($, on, { [PLAN]: TEXT, [other]: '# Brief' })
  const remind = (planFilePath: string) =>
    $.prompt.attachment({ type: 'plan_mode', text: 'x', detail: { planFilePath } } as Parameters<typeof $.prompt.attachment>[0])
  const shows = async (ui: Drawing, name: string) => (await ui.findAll({ type: 'Text' })).some(t => t.text.startsWith(`${name} · `))
  await remind(PLAN)
  const ui = await $.ui.mount({ ...pane(true), surface: 'terminal' })
  expect(await shows(ui, 'test-plan.md')).toBe(true)
  await run($, other)
  await remind(PLAN)
  expect(await shows(ui, 'brief.md')).toBe(true)
  await ui.unmount()
})
