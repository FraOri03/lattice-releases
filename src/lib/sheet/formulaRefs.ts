/**
 * Reference rewriting over formula TEXT — the one scanner behind every edit
 * that moves cells under a formula: inserting or deleting a row or column,
 * and moving a block with cut/paste.
 *
 * It works on the source text rather than a parsed tree so spacing, casing
 * and argument separators survive untouched. String literals are stepped
 * over, a sheet qualifier ('Q1 data'!) is read as a name and never as a
 * reference, number literals are consumed whole (the E3 of 1E3 is not a
 * cell) and identifiers are consumed whole (MYVAL_A1 has no A1 in it).
 *
 * Self-contained on purpose: sheetModel and FormulaEngine both use it, and
 * FormulaEngine already imports sheetModel.
 */

/** An unquoted sheet name followed by `!` (Data!, Sheet2!, Café!). */
const SHEET_RE = /^([A-Za-z_À-￿][A-Za-z0-9_.À-￿]*)!/
const REF_AT_RE = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(])/
const IDENT_AT_RE = /^[A-Za-z_][A-Za-z0-9_.]*/
const NUM_AT_RE = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/

/**
 * A sheet qualifier at `i`: `'Second sheet'!` or `Data!`. Returns the name
 * and how many characters it spans, or null when there is none.
 */
export function readSheetPrefix(
  src: string,
  i: number,
): { name: string; length: number } | null {
  if (src[i] === "'") {
    let j = i + 1
    let name = ''
    while (j < src.length) {
      if (src[j] === "'") {
        if (src[j + 1] === "'") {
          name += "'"
          j += 2
          continue
        }
        break
      }
      name += src[j++]
    }
    if (j >= src.length || src[j + 1] !== '!' || !name) return null
    return { name, length: j + 2 - i }
  }
  const m = SHEET_RE.exec(src.slice(i))
  return m ? { name: m[1], length: m[0].length } : null
}

/** Write a sheet name the way a formula needs it: quoted when it must be. */
export function sheetPrefix(name: string): string {
  return /^[A-Za-z_À-￿][A-Za-z0-9_.À-￿]*$/.test(name) &&
    !/^[A-Za-z]{1,3}\d+$/.test(name)
    ? `${name}!`
    : `'${name.replace(/'/g, "''")}'!`
}

const colIndexOf = (name: string): number => {
  let n = 0
  for (const ch of name.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64)
  return n - 1
}

const colNameOf = (c: number): string => {
  let name = ''
  let n = c
  while (n >= 0) {
    name = String.fromCharCode(65 + (n % 26)) + name
    n = Math.floor(n / 26) - 1
  }
  return name
}

/** One end of a reference, with its `$` anchors. */
export interface RefEnd {
  r: number
  c: number
  colAbs: boolean
  rowAbs: boolean
}

/** A reference or range found in a formula. */
export interface FoundRef {
  /** the sheet it is qualified with, when it is */
  sheet?: string
  /** the qualifier exactly as written (`'Q1 data'!`), or '' */
  prefix: string
  a: RefEnd
  /** the second end, for a range */
  b?: RefEnd
}

/** Render one end back, keeping its anchors. */
export const renderEnd = (e: RefEnd): string =>
  `${e.colAbs ? '$' : ''}${colNameOf(e.c)}${e.rowAbs ? '$' : ''}${e.r + 1}`

const readEnd = (src: string, i: number): { end: RefEnd; length: number } | null => {
  const m = REF_AT_RE.exec(src.slice(i))
  if (!m) return null
  return {
    end: {
      colAbs: m[1] === '$',
      c: colIndexOf(m[2]),
      rowAbs: m[3] === '$',
      r: Number(m[4]) - 1,
    },
    length: m[0].length,
  }
}

/**
 * Rewrite every reference and range in `formula`. `fn` returns the text to
 * put in place of the reference (`'#REF!'` included), or undefined to keep
 * it exactly as written.
 */
export function rewriteRefs(
  formula: string,
  fn: (ref: FoundRef) => string | undefined,
): string {
  let out = ''
  let i = 0
  while (i < formula.length) {
    const ch = formula[i]

    if (ch === '"') {
      // a string literal verbatim, honouring the "" escape
      let j = i + 1
      while (j < formula.length) {
        if (formula[j] === '"') {
          if (formula[j + 1] === '"') {
            j += 2
            continue
          }
          j++
          break
        }
        j++
      }
      out += formula.slice(i, j)
      i = j
      continue
    }

    if (formula.startsWith('#REF!', i)) {
      out += '#REF!'
      i += 5
      continue
    }

    const prefix = readSheetPrefix(formula, i)
    const at = prefix ? i + prefix.length : i
    const first = readEnd(formula, at)
    if (first) {
      let end = at + first.length
      let second: RefEnd | undefined
      if (formula[end] === ':') {
        // A1:B2, or the redundant Data!A1:Data!B2
        const again = readSheetPrefix(formula, end + 1)
        const tail = readEnd(formula, end + 1 + (again?.length ?? 0))
        if (tail) {
          second = tail.end
          end = end + 1 + (again?.length ?? 0) + tail.length
        }
      }
      const found: FoundRef = {
        sheet: prefix?.name,
        prefix: prefix ? formula.slice(i, at) : '',
        a: first.end,
        b: second,
      }
      const replaced = fn(found)
      out += replaced ?? formula.slice(i, end)
      i = end
      continue
    }

    if (prefix) {
      // `Name!` followed by no reference: copy the qualifier as written
      out += formula.slice(i, at)
      i = at
      continue
    }

    const literal = NUM_AT_RE.exec(formula.slice(i))
    if (literal) {
      out += literal[0]
      i += literal[0].length
      continue
    }

    const ident = IDENT_AT_RE.exec(formula.slice(i))
    if (ident) {
      out += ident[0]
      i += ident[0].length
      continue
    }

    out += ch
    i++
  }
  return out
}

/**
 * Which references in a formula point at the sheet being edited.
 *
 * `local` says the formula lives on that sheet, so its unqualified
 * references are to it; `sheetName` catches the qualified ones written
 * from any sheet (Data!B2 from the summary tab).
 */
export interface RefScope {
  sheetName?: string
  local: boolean
}

const inScope = (ref: FoundRef, scope: RefScope): boolean =>
  ref.sheet === undefined
    ? scope.local
    : scope.sheetName !== undefined && ref.sheet.toLowerCase() === scope.sheetName.toLowerCase()

const render = (ref: FoundRef, a: RefEnd, b?: RefEnd): string =>
  `${ref.prefix}${renderEnd(a)}${b ? `:${renderEnd(b)}` : ''}`

/**
 * Rewrite references after a row/column insert (`delta` 1) or delete
 * (`delta` -1) at `at` on the sheet in `scope`.
 *
 * A single reference to a deleted line becomes #REF!. A range CONTRACTS
 * when one of its lines is deleted and is #REF! only when every line it
 * covered is gone — so deleting the first item under =SUM(D2:D4) leaves
 * =SUM(D2:D3), not =SUM(#REF!:D3) (#755). Inserting at or inside a range
 * widens it; inserting above it moves it.
 */
export function shiftRefs(
  formula: string,
  axis: 'row' | 'col',
  at: number,
  delta: 1 | -1,
  scope: RefScope,
): string {
  const posOf = (e: RefEnd) => (axis === 'row' ? e.r : e.c)
  const withPos = (e: RefEnd, p: number): RefEnd =>
    axis === 'row' ? { ...e, r: p } : { ...e, c: p }

  return rewriteRefs(formula, (ref) => {
    if (!inScope(ref, scope)) return undefined
    if (!ref.b) {
      const p = posOf(ref.a)
      if (p < at) return undefined
      if (delta === -1 && p === at) return '#REF!'
      return render(ref, withPos(ref.a, p + delta))
    }
    const pa = posOf(ref.a)
    const pb = posOf(ref.b)
    const lo = Math.min(pa, pb)
    const hi = Math.max(pa, pb)
    let nlo = lo
    let nhi = hi
    if (delta === 1) {
      if (lo >= at) nlo = lo + 1
      if (hi >= at) nhi = hi + 1
    } else {
      if (lo === at && hi === at) return '#REF!'
      if (lo > at) nlo = lo - 1
      if (hi >= at) nhi = hi - 1
    }
    if (nlo === lo && nhi === hi) return undefined
    const aIsLo = pa <= pb
    return render(
      ref,
      withPos(ref.a, aIsLo ? nlo : nhi),
      withPos(ref.b, aIsLo ? nhi : nlo),
    )
  })
}

/** A block of cells, inclusive. */
export interface CellRect {
  r1: number
  c1: number
  r2: number
  c2: number
}

/**
 * Rewrite references after the block `src` was MOVED by (dr, dc) — what a
 * cut and paste does. Every reference into the block follows the cells to
 * where they went, so =J10*J11 becomes =K14*J11 when J10 is cut to K14
 * (#761). A range follows each of its ends that was inside the block. A
 * reference pushed off the grid becomes #REF!.
 */
export function moveRefs(
  formula: string,
  src: CellRect,
  dr: number,
  dc: number,
  scope: RefScope,
  bounds?: { rows: number; cols: number },
): string {
  const inside = (e: RefEnd) => e.r >= src.r1 && e.r <= src.r2 && e.c >= src.c1 && e.c <= src.c2
  const moved = (e: RefEnd): RefEnd | null => {
    const r = e.r + dr
    const c = e.c + dc
    if (r < 0 || c < 0 || (bounds && (r >= bounds.rows || c >= bounds.cols))) return null
    return { ...e, r, c }
  }
  return rewriteRefs(formula, (ref) => {
    if (!inScope(ref, scope)) return undefined
    const aIn = inside(ref.a)
    const bIn = ref.b ? inside(ref.b) : false
    if (!aIn && !bIn) return undefined
    const a = aIn ? moved(ref.a) : ref.a
    const b = ref.b ? (bIn ? moved(ref.b) : ref.b) : undefined
    if (!a || (ref.b && !b)) return '#REF!'
    return render(ref, a, b ?? undefined)
  })
}
