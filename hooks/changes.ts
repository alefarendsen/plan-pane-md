// Compares the file with how it read when the round began: what is new, edited or gone.
import type { Block } from './blocks'

export type Change = { kind: 'new' } | { kind: 'edited'; old: string }
// `changed` by block id. `gone` holds removed blocks by the id of the block they stood before,
// with '' for the end of the file.
export type Changes = { changed: Map<string, Change>; gone: Map<string, Block[]> }

const words = (text: string) => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])

// Whether `b` reads as an edit of `a`: at least a third of the words of the longer one are shared.
function isEditOf(a: Block, b: Block): boolean {
  if (a.kind !== b.kind) return false
  const [x, y] = [words(a.source), words(b.source)]
  const shared = [...x].filter(w => y.has(w)).length
  return shared * 3 >= Math.max(x.size, y.size, 1)
}

// A list item that only got another number, as when one above it went, reads the same.
const same = (a: Block, b: Block) => text(a) === text(b)
const text = (b: Block) => (b.kind === 'item' ? b.source.replace(/^(\s*)\d+([.)]\s)/, '$10$2') : b.source)

export function compare(old: Block[], now: Block[]): Changes {
  const changes: Changes = { changed: new Map(), gone: new Map() }

  // What stands between two blocks that stayed the same.
  const gap = (removed: Block[], added: Block[], before: string) => {
    const isSwap = removed.length === 1 && added.length === 1 && removed[0]!.kind === added[0]!.kind
    let from = 0
    for (const block of added) {
      const at = removed.findIndex((r, i) => i >= from && (isSwap || isEditOf(r, block)))
      if (at < 0) {
        changes.changed.set(block.id, { kind: 'new' })
        continue
      }
      if (at > from) changes.gone.set(block.id, removed.slice(from, at))
      changes.changed.set(block.id, { kind: 'edited', old: removed[at]!.source })
      from = at + 1
    }
    if (from < removed.length) changes.gone.set(before, removed.slice(from))
  }

  let start = 0
  while (start < old.length && start < now.length && same(old[start]!, now[start]!)) start++
  let [oldEnd, nowEnd] = [old.length, now.length]
  while (oldEnd > start && nowEnd > start && same(old[oldEnd - 1]!, now[nowEnd - 1]!)) oldEnd--, nowEnd--

  // The longest run of blocks both have, in order, over what is left in the middle.
  const [a, b] = [old.slice(start, oldEnd), now.slice(start, nowEnd)]
  const best = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      best[i]![j] = same(a[i]!, b[j]!) ? best[i + 1]![j + 1]! + 1 : Math.max(best[i + 1]![j]!, best[i]![j + 1]!)
    }
  }
  let [i, j, fromOld, fromNow] = [0, 0, 0, 0]
  while (i < a.length && j < b.length) {
    if (same(a[i]!, b[j]!)) {
      gap(a.slice(fromOld, i), b.slice(fromNow, j), b[j]!.id)
      i++, j++
      fromOld = i
      fromNow = j
    } else if (best[i + 1]![j]! >= best[i]![j + 1]!) i++
    else j++
  }
  gap(a.slice(fromOld), b.slice(fromNow), now[nowEnd]?.id ?? '')
  return changes
}
