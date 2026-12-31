# plan-pane-md

A Claude Code mod that shows Claude's current plan, or any file you name, as formatted Markdown in a pane beside the chat. You can comment on any block of it.

It is a changed copy of [plan-pane](https://github.com/jasonfen/claude-plan-pane) 0.2.0 by **jasonfen**, under the same MIT license (see `LICENSE`). The original draws each line as plain text. This one splits the file into headings, paragraphs, list items, tables, quotes and code fences, and draws each of them as Markdown. In the terminal it draws headings, list items, tables and code itself, to read like a document.

| Comment on several blocks | See what Claude changed and answered |
|---|---|
| ![The pane with three comments that are not sent yet](docs/before.png) | ![The same plan after Claude's changes, with its answer under the question](docs/after.png) |

## What it does

- When Claude enters plan mode, the pane opens with the plan file and keeps up with every change to it.
- A `.md` file that Claude writes to `reviews/` in your project opens in the pane too. When the pane already shows another file, that file stays and a toast names the new one.
- `/plan-pane-md` opens the pane on the file it had, or else on the newest plan or review. `/plan-pane-md <path>` shows any file: absolute, `~/...`, or relative to the project root.
- Claude can open a file there with the tool `mcp__plan-pane-md__open`.

## Keys

| Key | What it does |
|---|---|
| → at the end of the prompt | Moves the keyboard into the pane |
| ↑ ↓ | Picks the block above or below |
| → or Enter | Opens a comment box right under that block, marked `✻` |
| Enter in the box | Keeps the comment, to send with the others. An empty one takes it off |
| d | Asks to delete the block. Again takes that back |
| ? | Asks Claude to explain the block, at once |
| s | Sends all comments as one prompt, as the Send button does |
| Enter on Approve, the last button | Sends the prompt `On the plan <path>: approved.` and closes the pane; `/plan-pane-md` opens it again. Not while comments wait to be sent |
| Esc | Takes the keyboard back to the prompt |

Comments reach Claude as one prompt with the file, the line numbers and the quoted blocks. Each quotes at most 20 lines of a longer block.

## Good to know

- Since your last message, `+` marks a new block, `~` an edited one, and a grey line with `−` one that is gone. Pick an edited block to see how it read before.
- Claude's answer to a comment shows under its block until you send the next ones. Among several comments Claude answers one with the tool `mcp__plan-pane-md__reply`.
- Whoever opens a file with `mcp__plan-pane-md__open` can give it a `title` and the words on the Approve button (`approve`). The approval then names those words.
- A comment you sent stays under its block, its mark growing and shrinking, until Claude has changed that block or finished the turn.
- The pane stays on the file you opened, also when the session is resumed or moved to the background. A new plan in plan mode still takes it over, `/clear` forgets the file, and a rewind brings back the one that was open then.
- Comments you have not sent are kept with the file as you type them, on disk, so they are still there when you leave the session and come back. Text you left in the box comes back as a comment that is not sent.
- While you type a comment the pane doesn't redraw. Changes to the file show once you send it or leave the box.
- Files that aren't Markdown (`.ts`, `.txt`, `.json`) show line by line as they are, each line with its own button.
- Horizontal rules and the frontmatter are left out, as in the original.
- Claude Code draws at most 100,000 characters in a pane. The pane of a longer file says at which line it stops.
- Plans are read from `$CLAUDE_CONFIG_DIR/plans`, or `~/.claude/plans` without that variable.
- In plan mode you see the plan twice: in the pane, and in Claude Code's own approval dialog. Approve in the pane sends Claude a message. It does not press Claude Code's own approval, so answer that dialog too.
- Turn the original plan-pane off when you use this one: both open on a new plan, and both answer → at the prompt.

## Tested on

The terminal on macOS, with Claude Code 2.1.358. The desktop app and VS Code are covered by the tests but not tried by hand; `d`, `?` and `s` may not work there. Reports are welcome.

## Install

In Claude Code:

```
/plugin install plan-pane-md --marketplace alefarendsen/plan-pane-md
```

## Work on it

Clone the repository and install the mod from that folder. Claude Code then reads it from there, so keep the folder where it is.

```
claude plugin install plan-pane-md --marketplace /path/to/plan-pane-md
claude plugin validate .
claude plugin test .
```

After an edit, run `/reload-plugins` in a session that has it installed.
