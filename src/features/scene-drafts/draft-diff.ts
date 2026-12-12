import { proseText } from '../editor/document-projection.ts'

export type DraftChange = { kind: 'same' | 'removed' | 'added'; text: string }

function words(text: string) {
  if (typeof Intl.Segmenter === 'function') {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })
    return Array.from(segmenter.segment(text), item => item.segment)
  }
  return text.match(/[\p{L}\p{M}\p{N}]+|\s+|[^\s]/gu) ?? []
}

// Myers' shortest edit path on word boundaries. Limit both the saved diagonals
// and the scan work. For a wholesale rewrite, highlight the changed middle as
// one replacement instead of allocating a matrix the size of both scenes.
function edits(a: string[], b: string[]): DraftChange[] {
  const limit = Math.min(384, a.length + b.length)
  const offset = limit + 1
  const furthest = new Int32Array(2 * limit + 3)
  const trace: Int32Array[] = []
  let budget = 2_000_000
  const replacement = (): DraftChange[] => [
    { kind: 'removed', text: a.join('') },
    { kind: 'added', text: b.join('') },
  ]
  if (!a.length || !b.length || Math.abs(a.length - b.length) > limit) return replacement()
  for (let d = 0; d <= limit; d++) {
    trace.push(furthest.slice())
    for (let k = -d; k <= d; k += 2) {
      const i = offset + k
      let x = k === -d || (k !== d && furthest[i - 1] < furthest[i + 1])
        ? furthest[i + 1] : furthest[i - 1] + 1
      let y = x - k
      while (x < a.length && y < b.length && a[x] === b[y]) {
        if (--budget === 0) return replacement()
        x++
        y++
      }
      furthest[i] = x
      if (x !== a.length || y !== b.length) continue

      const result: DraftChange[] = []
      for (let step = d; step > 0; step--) {
        const previous = trace[step]
        const diagonal = x - y
        const at = offset + diagonal
        const add = diagonal === -step || (diagonal !== step && previous[at - 1] < previous[at + 1])
        const from = previous[at + (add ? 1 : -1)]
        const to = from - (diagonal + (add ? 1 : -1))
        const same = a.slice(from + (add ? 0 : 1), x).join('')
        if (same) result.push({ kind: 'same', text: same })
        result.push(add ? { kind: 'added', text: b[to] } : { kind: 'removed', text: a[from] })
        x = from
        y = to
      }
      // The leading common run was already stripped by compareDrafts.
      return result.reverse()
    }
  }
  return replacement()
}

export function compareDrafts(left: string, right: string): DraftChange[] {
  const before = proseText(left), after = proseText(right)
  if (before === after) return before ? [{ kind: 'same', text: before }] : []
  const a = words(before), b = words(after)
  let start = 0, endA = a.length, endB = b.length
  while (start < endA && start < endB && a[start] === b[start]) start++
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB-- }
  const changes: DraftChange[] = []
  if (start) changes.push({ kind: 'same', text: a.slice(0, start).join('') })
  for (const change of edits(a.slice(start, endA), b.slice(start, endB))) {
    if (!change.text) continue
    const previous = changes.at(-1)
    if (previous?.kind === change.kind) previous.text += change.text
    else changes.push(change)
  }
  if (endA < a.length) changes.push({ kind: 'same', text: a.slice(endA).join('') })
  return changes
}
