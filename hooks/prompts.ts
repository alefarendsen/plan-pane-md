// The prompts Claude gets from the pane.
import type { Draft, Picked } from '../types'

// A comment quotes at most this many lines of its block.
const QUOTED_LINES = 20

export const DELETE = 'Delete this.'
export const EXPLAIN = "Explain this. Answer in the chat and don't change the file."
export const REPLY_TOOL = 'mcp__plan-pane-md__reply'

export const place = ({ line, endLine }: Pick<Picked, 'line' | 'endLine'>) =>
  line === endLine ? `line ${line}` : `lines ${line}-${endLine}`

function quote(source: string): string {
  const lines = source.split('\n')
  const quoted = lines.slice(0, QUOTED_LINES).map(l => `> ${l}`.trimEnd())
  if (lines.length > QUOTED_LINES) quoted.push(`> … (${lines.length - QUOTED_LINES} more lines)`)
  return quoted.join('\n')
}

// One comment reads as a comment; several are numbered, so that Claude can answer each by its number.
export function commentPrompt(path: string, drafts: Pick<Draft, 'about' | 'note'>[]): string {
  const [first] = drafts
  if (drafts.length === 1 && first) return `Comment on ${path}, ${place(first.about)}:\n${quote(first.about.source)}\n\n${first.note}`
  return [
    `${drafts.length} comments on ${path}:`,
    ...drafts.map(({ about, note }, i) => `${i + 1}. On ${place(about)}:\n${quote(about.source)}\n\n${note}`),
    `Handle them together: the line numbers are those of the file as it is now. If a comment asks something, answer it with the tool ${REPLY_TOOL}, giving the comment's number, so that the answer shows under its block.`,
  ].join('\n\n')
}

export const approvalPrompt = (path: string, label: string | null) =>
  label ? `On the plan ${path}: approved, with the button "${label}".` : `On the plan ${path}: approved.`
