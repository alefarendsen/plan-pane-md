export type PlanView = { path: string | null; mtimeMs: number; text: string }

// The file the pane is on, with the title and the words on the Approve button that whoever
// opened it asked for.
export type Shown = { path: string; title: string | null; approve: string | null }

// The block a comment is about, as it read when the person picked it.
export type Picked = { id: string; line: number; endLine: number; source: string }

// `at` is the key of the element that holds the pane's focus, `row` the id of the block
// picked last, `editing` the block whose comment box is open. `turn` goes up when rows
// shift: it is part of their keys.
export type Cursor = { turn: number; at: string | null; row: string | null; editing: Picked | null }

// A comment the person has not sent yet: at most one a block.
export type Draft = { path: string; about: Picked; note: string }

// A comment sent to Claude: its number in the prompt that carries it, the turn that handles it,
// once that has begun, and Claude's answer, once there is one.
export type Sent = Draft & { number: number; prompt: string; turnId: string | null; answer: string | null }

declare module 'claude-code' {
  // The mod's own tools. Claude Code lists the tools of a session beside the mod, but not always these.
  interface McpToolInputs {
    'mcp__plan-pane-md__open': { path: string; title?: string; approve?: string }
    'mcp__plan-pane-md__reply': { comment: number; text: string }
  }
  interface PluginState {
    'plan-pane-md': {
      file: Shaped<Shown | null>
      view: Shaped<PlanView>
      base: Shaped<PlanView>
      cursor: Shaped<Cursor>
      named: Shaped<string | null>
      drafts: Shaped<Draft[]>
      sent: Shaped<Sent[]>
      beat: number
    }
  }
}
