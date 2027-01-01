/**
 * What changed between two texts, in words (29.14): for a person to read, so
 * a word is changed or not and never half of one, and a paragraph put in
 * between two others is that and not every line after it.
 */

export interface Piece {
  kind: 'same' | 'added' | 'removed'
  text: string
}

/** The most differences followed one by one; two texts further apart than this are one text and another. */
const MOST = 600

/** Myers' shortest edit, over the parts that differ. */
function edits(a: readonly string[], b: readonly string[]): Piece[] {
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const x = a.slice(head, a.length - tail)
  const y = b.slice(head, b.length - tail)
  const out: Piece[] = []
  if (head) out.push({ kind: 'same', text: a.slice(0, head).join('') })
  out.push(...(x.length && y.length ? shortest(x, y) : [...x.map((text): Piece => ({ kind: 'removed', text })), ...y.map((text): Piece => ({ kind: 'added', text }))]))
  if (tail) out.push({ kind: 'same', text: a.slice(a.length - tail).join('') })
  return out
}

function shortest(a: readonly string[], b: readonly string[]): Piece[] {
  const most = Math.min(MOST, a.length + b.length)
  const width = 2 * most + 3
  const mid = most + 1
  let v = new Int32Array(width)
  const steps: Int32Array[] = []
  let depth = -1
  search: for (let d = 0; d <= most; d++) {
    steps.push(v.slice())
    for (let k = -d; k <= d; k += 2) {
      let i = k === -d || (k !== d && v[mid + k - 1] < v[mid + k + 1]) ? v[mid + k + 1] : v[mid + k - 1] + 1
      while (i < a.length && i - k < b.length && a[i] === b[i - k]) i++
      v[mid + k] = i
      if (i >= a.length && i - k >= b.length) {
        depth = d
        break search
      }
    }
  }
  if (depth < 0) return [{ kind: 'removed', text: a.join('') }, { kind: 'added', text: b.join('') }]
  const back: Piece[] = []
  let i = a.length
  let j = b.length
  for (let d = depth; d > 0; d--) {
    v = steps[d]
    const k = i - j
    const down = k === -d || (k !== d && v[mid + k - 1] < v[mid + k + 1])
    const from = down ? k + 1 : k - 1
    const [pi, pj] = [v[mid + from], v[mid + from] - from]
    while (i > pi && j > pj && a[i - 1] === b[j - 1]) back.push({ kind: 'same', text: a[--i] }), j--
    if (down) back.push({ kind: 'added', text: b[--j] })
    else back.push({ kind: 'removed', text: a[--i] })
  }
  while (i > 0) back.push({ kind: 'same', text: a[--i] })
  return back.reverse()
}

function joined(pieces: readonly Piece[]): Piece[] {
  const out: Piece[] = []
  for (const p of pieces) {
    const last = out[out.length - 1]
    if (last?.kind === p.kind) last.text += p.text
    else if (p.text) out.push({ ...p })
  }
  return out
}

const paragraphs = (s: string) => s.match(/[^\n]*\n|[^\n]+$/g) ?? []
const words = (s: string) => s.match(/[\p{L}\p{N}\p{M}'’-]+|\s+|[^\p{L}\p{N}\p{M}\s]/gu) ?? []

export function diffWords(before: string, after: string): Piece[] {
  if (before === after) return before ? [{ kind: 'same', text: before }] : []
  const out: Piece[] = []
  const lines = joined(edits(paragraphs(before), paragraphs(after)))
  for (let i = 0; i < lines.length; i++) {
    const [p, q] = [lines[i], lines[i + 1]]
    if (p.kind !== 'same' && q && q.kind !== 'same') {
      // the same paragraphs, written otherwise
      const [a, b] = p.kind === 'removed' ? [p, q] : [q, p]
      out.push(...edits(words(a.text), words(b.text)))
      i++
    } else out.push(p)
  }
  return joined(out)
}

export const countWords = (s: string): number => (s.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’-]*/gu) ?? []).length
