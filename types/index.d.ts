export type PlanView = { path: string | null; mtimeMs: number; text: string }

// The block a comment is about, as it read when the person picked it.
export type Picked = { id: string; line: number; endLine: number; source: string }

// `at` is the key of the element that holds the pane's focus, `row` the id of the block
// picked last, `editing` the block whose comment box is open. `turn` goes up when rows
// shift: it is part of their keys.
export type Cursor = { turn: number; at: string | null; row: string | null; editing: Picked | null }

// A comment Claude is still on: the block it is about, the words, the prompt that carries it,
// and the turn that answers it, once that has begun.
export type Sent = { path: string; about: Picked; note: string; prompt: string; turnId: string | null }

declare module 'claude-code' {
  // The mod's own tool. Claude Code lists the tools of a session beside the mod, but not always this one.
  interface McpToolInputs {
    'mcp__plan-pane-md__open': { path: string }
  }
  interface PluginState {
    'plan-pane-md': { file: Shaped<string | null>; view: Shaped<PlanView>; cursor: Shaped<Cursor>; sent: Shaped<Sent[]>; beat: number }
  }
}
