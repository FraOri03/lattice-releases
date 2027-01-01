/**
 * FormulaEngine: a small, dependency-free spreadsheet formula evaluator.
 *
 * Supports Excel-style expressions over the current sheet:
 *   - literals: numbers, "strings" ("" escapes a quote), TRUE/FALSE
 *   - references: A1, $A$1, A$1, $A1. Anchors do not change what a
 *     reference EVALUATES to — A1 and $A$1 read the same cell — they
 *     decide what happens when the formula is copied, which is what
 *     translateFormula() implements
 *   - ranges: A1:B10 (as function arguments)
 *   - other sheets of the same workbook: Data!B2, 'Second sheet'!A1:B3
 *     (a quote inside a quoted name is doubled, as in Excel)
 *   - operators: + - * / ^ (right-assoc) · unary ± · % postfix · & concat
 *     · comparisons = <> < > <= >=
 *   - functions (registry, extensible): math, statistical, logical, text
 *     and date/time families — see FUNCTIONS below
 *
 * Errors surface as Excel-style codes (#DIV/0!, #CYCLE!, #NAME?, #VALUE!,
 * #REF!, #ERROR!). Evaluation is recursive over cell dependencies — across
 * the sheets of the workbook it is given — with memoization and cycle
 * detection. A sheet name that is not in the workbook is #REF!.
 */

import type { CellData, SheetData } from './sheetModel'
import { cellKey, colIndex, colName } from './sheetModel'
import { readSheetPrefix } from './formulaRefs'

export { readSheetPrefix, sheetPrefix } from './formulaRefs'

export type Scalar = number | string | boolean | null

export class FormulaError extends Error {
  constructor(public code: string) {
    super(code)
  }
}

const err = (code: string): never => {
  throw new FormulaError(code)
}

/* ---------------- tokenizer ---------------- */

type Token =
  | { t: 'num'; v: number }
  | { t: 'str'; v: string }
  | { t: 'ident'; v: string }
  | { t: 'ref'; r: number; c: number; sheet?: string }
  | { t: 'op'; v: string }
  | { t: 'lparen' }
  | { t: 'rparen' }
  | { t: 'comma' }
  | { t: 'colon' }
  | { t: 'referr' }

const REF_RE = /^\$?([A-Za-z]{1,3})\$?(\d+)(?![A-Za-z0-9_(])/
const IDENT_RE = /^[A-Za-z_][A-Za-z0-9_.]*/
const NUM_RE = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/
function tokenize(src: string): Token[] {
  const out: Token[] = []
  let i = 0
  while (i < src.length) {
    const ch = src[i]
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i++
      continue
    }
    if (src.startsWith('#REF!', i)) {
      out.push({ t: 'referr' })
      i += 5
      continue
    }
    // a reference into another sheet of the workbook
    const prefix = readSheetPrefix(src, i)
    if (prefix) {
      const at = i + prefix.length
      if (src.startsWith('#REF!', at)) {
        out.push({ t: 'referr' })
        i = at + 5
        continue
      }
      const qualified = REF_RE.exec(src.slice(at))
      if (qualified) {
        out.push({
          t: 'ref',
          r: Number(qualified[2]) - 1,
          c: colIndex(qualified[1]),
          sheet: prefix.name,
        })
        i = at + qualified[0].length
        continue
      }
      if (src[i] === "'") err('#REF!')
      // `Name!` not followed by a reference: fall through, it is an error
      // the identifier branch below reports
    }
    if (ch === '"') {
      let j = i + 1
      let s = ''
      while (j < src.length) {
        if (src[j] === '"') {
          if (src[j + 1] === '"') {
            s += '"'
            j += 2
            continue
          }
          break
        }
        s += src[j++]
      }
      if (j >= src.length) err('#ERROR!')
      out.push({ t: 'str', v: s })
      i = j + 1
      continue
    }
    const num = NUM_RE.exec(src.slice(i))
    if (num) {
      out.push({ t: 'num', v: Number(num[0]) })
      i += num[0].length
      continue
    }
    const ref = REF_RE.exec(src.slice(i))
    if (ref) {
      out.push({ t: 'ref', r: Number(ref[2]) - 1, c: colIndex(ref[1]) })
      i += ref[0].length
      continue
    }
    const ident = IDENT_RE.exec(src.slice(i))
    if (ident) {
      out.push({ t: 'ident', v: ident[0].toUpperCase() })
      i += ident[0].length
      continue
    }
    if (ch === '(') {
      out.push({ t: 'lparen' })
      i++
      continue
    }
    if (ch === ')') {
      out.push({ t: 'rparen' })
      i++
      continue
    }
    if (ch === ',' || ch === ';') {
      out.push({ t: 'comma' })
      i++
      continue
    }
    if (ch === ':') {
      out.push({ t: 'colon' })
      i++
      continue
    }
    if (ch === '<') {
      if (src[i + 1] === '>') {
        out.push({ t: 'op', v: '<>' })
        i += 2
      } else if (src[i + 1] === '=') {
        out.push({ t: 'op', v: '<=' })
        i += 2
      } else {
        out.push({ t: 'op', v: '<' })
        i++
      }
      continue
    }
    if (ch === '>') {
      if (src[i + 1] === '=') {
        out.push({ t: 'op', v: '>=' })
        i += 2
      } else {
        out.push({ t: 'op', v: '>' })
        i++
      }
      continue
    }
    if ('+-*/^%&='.includes(ch)) {
      out.push({ t: 'op', v: ch })
      i++
      continue
    }
    err('#ERROR!')
  }
  return out
}

/* ---------------- parser (recursive descent) ---------------- */

type Node =
  | { k: 'num'; v: number }
  | { k: 'str'; v: string }
  | { k: 'bool'; v: boolean }
  | { k: 'ref'; r: number; c: number; sheet?: string }
  | { k: 'range'; r1: number; c1: number; r2: number; c2: number; sheet?: string }
  | { k: 'referr' }
  | { k: 'un'; op: string; x: Node }
  | { k: 'pct'; x: Node }
  | { k: 'bin'; op: string; a: Node; b: Node }
  | { k: 'call'; name: string; args: Node[] }

class Parser {
  private pos = 0
  constructor(private tokens: Token[]) {}

  private peek(): Token | undefined {
    return this.tokens[this.pos]
  }
  private next(): Token | undefined {
    return this.tokens[this.pos++]
  }
  private expect(t: Token['t']): Token {
    const tok = this.next()
    if (!tok || tok.t !== t) err('#ERROR!')
    return tok!
  }

  parse(): Node {
    const node = this.comparison()
    if (this.pos < this.tokens.length) err('#ERROR!')
    return node
  }

  private comparison(): Node {
    let a = this.concat()
    for (;;) {
      const tok = this.peek()
      if (
        tok?.t === 'op' &&
        ['=', '<>', '<', '>', '<=', '>='].includes(tok.v)
      ) {
        this.next()
        a = { k: 'bin', op: tok.v, a, b: this.concat() }
      } else return a
    }
  }

  private concat(): Node {
    let a = this.additive()
    while (this.peek()?.t === 'op' && (this.peek() as { v: string }).v === '&') {
      this.next()
      a = { k: 'bin', op: '&', a, b: this.additive() }
    }
    return a
  }

  private additive(): Node {
    let a = this.multiplicative()
    for (;;) {
      const tok = this.peek()
      if (tok?.t === 'op' && (tok.v === '+' || tok.v === '-')) {
        this.next()
        a = { k: 'bin', op: tok.v, a, b: this.multiplicative() }
      } else return a
    }
  }

  private multiplicative(): Node {
    let a = this.exponent()
    for (;;) {
      const tok = this.peek()
      if (tok?.t === 'op' && (tok.v === '*' || tok.v === '/')) {
        this.next()
        a = { k: 'bin', op: tok.v, a, b: this.exponent() }
      } else return a
    }
  }

  private exponent(): Node {
    const a = this.unary()
    const tok = this.peek()
    if (tok?.t === 'op' && tok.v === '^') {
      this.next()
      return { k: 'bin', op: '^', a, b: this.exponent() } // right-assoc
    }
    return a
  }

  private unary(): Node {
    const tok = this.peek()
    if (tok?.t === 'op' && (tok.v === '-' || tok.v === '+')) {
      this.next()
      return { k: 'un', op: tok.v, x: this.unary() }
    }
    return this.postfix()
  }

  private postfix(): Node {
    let node = this.primary()
    while (this.peek()?.t === 'op' && (this.peek() as { v: string }).v === '%') {
      this.next()
      node = { k: 'pct', x: node }
    }
    return node
  }

  private primary(): Node {
    const tok = this.next()
    if (!tok) return err('#ERROR!') as never
    switch (tok.t) {
      case 'num':
        return { k: 'num', v: tok.v }
      case 'str':
        return { k: 'str', v: tok.v }
      case 'referr':
        return { k: 'referr' }
      case 'ref': {
        if (this.peek()?.t === 'colon') {
          this.next()
          const end = this.next()
          if (end?.t !== 'ref') err('#ERROR!')
          const e = end as Extract<Token, { t: 'ref' }>
          // Data!A1:B2, or the redundant Data!A1:Data!B2 — never two sheets
          if (
            tok.sheet !== undefined &&
            e.sheet !== undefined &&
            tok.sheet.toLowerCase() !== e.sheet.toLowerCase()
          )
            err('#REF!')
          return {
            k: 'range',
            r1: Math.min(tok.r, e.r),
            c1: Math.min(tok.c, e.c),
            r2: Math.max(tok.r, e.r),
            c2: Math.max(tok.c, e.c),
            sheet: tok.sheet ?? e.sheet,
          }
        }
        return { k: 'ref', r: tok.r, c: tok.c, sheet: tok.sheet }
      }
      case 'ident': {
        if (tok.v === 'TRUE') return { k: 'bool', v: true }
        if (tok.v === 'FALSE') return { k: 'bool', v: false }
        if (this.peek()?.t !== 'lparen') err('#NAME?')
        this.next()
        const args: Node[] = []
        if (this.peek()?.t !== 'rparen') {
          args.push(this.comparison())
          while (this.peek()?.t === 'comma') {
            this.next()
            args.push(this.comparison())
          }
        }
        this.expect('rparen')
        return { k: 'call', name: tok.v, args }
      }
      case 'lparen': {
        const inner = this.comparison()
        this.expect('rparen')
        return inner
      }
      default:
        return err('#ERROR!') as never
    }
  }
}

/* ---------------- evaluation ---------------- */

/** Read a cell of the formula's own sheet, or of the named one. */
export type GetCellValue = (r: number, c: number, sheet?: string) => Scalar

function toNumber(v: Scalar): number {
  if (v === null) return 0
  if (typeof v === 'number') return v
  if (typeof v === 'boolean') return v ? 1 : 0
  const n = Number(v.trim() === '' ? 0 : v)
  if (Number.isNaN(n)) err('#VALUE!')
  return n
}

function toText(v: Scalar): string {
  if (v === null) return ''
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE'
  return String(v)
}

/** Flatten arguments for aggregate functions: ranges spread into scalars. */
type Arg = Scalar | Scalar[]

function* scalars(args: Arg[]): Generator<Scalar> {
  for (const a of args) {
    if (Array.isArray(a)) yield* a
    else yield a
  }
}

function* numbers(args: Arg[]): Generator<number> {
  for (const v of scalars(args)) {
    // aggregates skip text and blanks (Excel semantics), keep numbers
    if (typeof v === 'number') yield v
    else if (typeof v === 'boolean') yield v ? 1 : 0
  }
}

type SheetFunction = (args: Arg[]) => Scalar

/** Function registry — the extension point for future functions/plugins. */
export const FUNCTIONS: Record<string, SheetFunction> = {
  SUM: (args) => {
    let sum = 0
    for (const n of numbers(args)) sum += n
    return sum
  },
  AVERAGE: (args) => {
    let sum = 0
    let count = 0
    for (const n of numbers(args)) {
      sum += n
      count++
    }
    if (!count) err('#DIV/0!')
    return sum / count
  },
  MIN: (args) => {
    let min: number | null = null
    for (const n of numbers(args)) min = min === null ? n : Math.min(min, n)
    return min ?? 0
  },
  MAX: (args) => {
    let max: number | null = null
    for (const n of numbers(args)) max = max === null ? n : Math.max(max, n)
    return max ?? 0
  },
  COUNT: (args) => {
    let count = 0
    for (const v of scalars(args)) if (typeof v === 'number') count++
    return count
  },
  COUNTA: (args) => {
    let count = 0
    for (const v of scalars(args)) if (v !== null && v !== '') count++
    return count
  },
  IF: (args) => {
    if (args.length < 2 || args.length > 3) err('#VALUE!')
    const cond = args[0]
    if (Array.isArray(cond)) err('#VALUE!')
    const truthy =
      typeof cond === 'boolean'
        ? cond
        : typeof cond === 'number'
          ? cond !== 0
          : cond !== null && cond !== ''
    const branch = truthy ? args[1] : (args[2] ?? false)
    if (Array.isArray(branch)) err('#VALUE!')
    return branch as Scalar
  },
  ROUND: (args) => {
    if (args.length < 1 || args.length > 2 || Array.isArray(args[0])) err('#VALUE!')
    const digits = args.length > 1 && !Array.isArray(args[1]) ? toNumber(args[1] as Scalar) : 0
    return roundHalfAway(toNumber(args[0] as Scalar), digits)
  },
  ABS: (args) => {
    if (args.length !== 1 || Array.isArray(args[0])) err('#VALUE!')
    return Math.abs(toNumber(args[0] as Scalar))
  },
  SQRT: (args) => {
    if (args.length !== 1 || Array.isArray(args[0])) err('#VALUE!')
    const n = toNumber(args[0] as Scalar)
    if (n < 0) err('#NUM!')
    return Math.sqrt(n)
  },

  /* -------- math -------- */
  POWER: (a) => (arity(a, 2), num(a, 0) ** num(a, 1)),
  MOD: (a) => {
    arity(a, 2)
    const d = num(a, 1)
    if (d === 0) err('#DIV/0!')
    // Excel's MOD follows the sign of the divisor, unlike JS %
    return num(a, 0) - d * Math.floor(num(a, 0) / d)
  },
  INT: (a) => (arity(a, 1), Math.floor(num(a, 0))),
  TRUNC: (a) => (arity(a, 1, 2), truncate(num(a, 0), a.length > 1 ? num(a, 1) : 0)),
  SIGN: (a) => (arity(a, 1), Math.sign(num(a, 0))),
  EXP: (a) => (arity(a, 1), Math.exp(num(a, 0))),
  LN: (a) => {
    arity(a, 1)
    const n = num(a, 0)
    if (n <= 0) err('#NUM!')
    return Math.log(n)
  },
  LOG10: (a) => {
    arity(a, 1)
    const n = num(a, 0)
    if (n <= 0) err('#NUM!')
    return Math.log10(n)
  },
  PI: (a) => (arity(a, 0), Math.PI),
  ROUNDUP: (a) => (arity(a, 1, 2), roundAway(num(a, 0), a.length > 1 ? num(a, 1) : 0, 'up')),
  ROUNDDOWN: (a) =>
    (arity(a, 1, 2), roundAway(num(a, 0), a.length > 1 ? num(a, 1) : 0, 'down')),
  PRODUCT: (a) => {
    let p = 1
    let seen = false
    for (const n of numbers(a)) {
      p *= n
      seen = true
    }
    return seen ? p : 0
  },

  /* -------- statistical -------- */
  MEDIAN: (a) => {
    const xs = [...numbers(a)].sort((x, y) => x - y)
    if (!xs.length) err('#NUM!')
    const mid = xs.length >> 1
    return xs.length % 2 ? xs[mid] : (xs[mid - 1] + xs[mid]) / 2
  },
  STDEV: (a) => Math.sqrt(variance(a, 'sample')),
  STDEVP: (a) => Math.sqrt(variance(a, 'population')),
  VAR: (a) => variance(a, 'sample'),
  VARP: (a) => variance(a, 'population'),
  COUNTBLANK: (a) => {
    let n = 0
    for (const v of scalars(a)) if (v === null || v === '') n++
    return n
  },
  COUNTIF: (a) => {
    arity(a, 2)
    const criteria = one(a, 1)
    let n = 0
    for (const v of scalars([a[0]])) if (matchesCriteria(v, criteria)) n++
    return n
  },
  SUMIF: (a) => {
    arity(a, 2, 3)
    const criteria = one(a, 1)
    const tested = Array.isArray(a[0]) ? a[0] : [a[0] as Scalar]
    // the optional third range is summed in place of the tested one
    const summed = a.length > 2 ? (Array.isArray(a[2]) ? a[2] : [a[2] as Scalar]) : tested
    let sum = 0
    for (let i = 0; i < tested.length; i++) {
      if (!matchesCriteria(tested[i], criteria)) continue
      const v = summed[i]
      if (typeof v === 'number') sum += v
      else if (typeof v === 'boolean') sum += v ? 1 : 0
    }
    return sum
  },

  /* -------- logical -------- */
  AND: (a) => {
    let seen = false
    for (const v of scalars(a)) {
      seen = true
      if (!truthy(v)) return false
    }
    if (!seen) err('#VALUE!')
    return true
  },
  OR: (a) => {
    let seen = false
    for (const v of scalars(a)) {
      seen = true
      if (truthy(v)) return true
    }
    if (!seen) err('#VALUE!')
    return false
  },
  NOT: (a) => (arity(a, 1), !truthy(one(a, 0))),
  XOR: (a) => {
    let odd = false
    for (const v of scalars(a)) if (truthy(v)) odd = !odd
    return odd
  },
  // IFERROR is evaluated lazily in evalNode — it must be able to catch an
  // error raised while computing its first argument, which eager
  // evaluation would have already propagated.
  IFERROR: (a) => (arity(a, 2), one(a, 0)),

  /* -------- text -------- */
  CONCAT: (a) => {
    let s = ''
    for (const v of scalars(a)) s += toText(v)
    return s
  },
  CONCATENATE: (a) => {
    let s = ''
    for (const v of scalars(a)) s += toText(v)
    return s
  },
  LEN: (a) => (arity(a, 1), text(a, 0).length),
  UPPER: (a) => (arity(a, 1), text(a, 0).toUpperCase()),
  LOWER: (a) => (arity(a, 1), text(a, 0).toLowerCase()),
  TRIM: (a) => (arity(a, 1), text(a, 0).trim().replace(/\s+/g, ' ')),
  LEFT: (a) => (arity(a, 1, 2), text(a, 0).slice(0, countArg(a, 1))),
  RIGHT: (a) => {
    arity(a, 1, 2)
    const n = countArg(a, 1)
    return n === 0 ? '' : text(a, 0).slice(-n)
  },
  MID: (a) => {
    arity(a, 3)
    const start = Math.trunc(num(a, 1))
    if (start < 1) err('#VALUE!')
    const len = Math.trunc(num(a, 2))
    if (len < 0) err('#VALUE!')
    return text(a, 0).slice(start - 1, start - 1 + len)
  },
  SUBSTITUTE: (a) => {
    arity(a, 3)
    const find = text(a, 1)
    if (find === '') return text(a, 0)
    return text(a, 0).split(find).join(text(a, 2))
  },
  TEXT: (a) => {
    arity(a, 1, 2)
    if (a.length < 2) return text(a, 0)
    const code = text(a, 1)
    if (code === '') return text(a, 0)
    const formatted = applyTextFormat(one(a, 0), code)
    if (formatted === null) err('#VALUE!')
    return formatted
  },

  /* -------- date / time -------- */
  // Serial numbers follow the spreadsheet convention (1 = 1900-01-01), so
  // arithmetic on dates works; a date NUMBER FORMAT is a separate concern.
  TODAY: (a) => {
    arity(a, 0)
    const now = new Date()
    return dateToSerial(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
  },
  NOW: (a) => {
    arity(a, 0)
    const now = new Date()
    return (
      dateToSerial(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) +
      (now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()) / 86_400
    )
  },
  DATE: (a) => (arity(a, 3), dateToSerial(Date.UTC(num(a, 0), num(a, 1) - 1, num(a, 2)))),
  YEAR: (a) => (arity(a, 1), serialToDate(num(a, 0)).getUTCFullYear()),
  MONTH: (a) => (arity(a, 1), serialToDate(num(a, 0)).getUTCMonth() + 1),
  DAY: (a) => (arity(a, 1), serialToDate(num(a, 0)).getUTCDate()),
}

/* ---------------- function helpers ---------------- */

function arity(args: Arg[], min: number, max = min): void {
  if (args.length < min || args.length > max) err('#VALUE!')
}

/** A single scalar argument; ranges are rejected. */
function one(args: Arg[], i: number): Scalar {
  const v = args[i]
  if (Array.isArray(v)) err('#VALUE!')
  return (v ?? null) as Scalar
}

const num = (args: Arg[], i: number): number => toNumber(one(args, i))
const text = (args: Arg[], i: number): string => toText(one(args, i))

/** Optional character count for LEFT/RIGHT: defaults to 1, never negative. */
function countArg(args: Arg[], i: number): number {
  const n = args.length > i ? Math.trunc(num(args, i)) : 1
  if (n < 0) err('#VALUE!')
  return n
}

function truthy(v: Scalar): boolean {
  if (typeof v === 'boolean') return v
  if (typeof v === 'number') return v !== 0
  if (v === null || v === '') return false
  const upper = v.toUpperCase()
  if (upper === 'TRUE') return true
  if (upper === 'FALSE') return false
  return true
}

/**
 * Snap a binary float to the 15 significant digits a spreadsheet works in.
 *
 * `19.955` is stored as 19.954999999999998…, so `19.955 * 100` is
 * 1995.4999999999998 and every rounding built on that product rounded the
 * midpoint DOWN (#775). Excel reasons in 15 significant decimal digits;
 * snapping the scaled value there first restores the decimal the user
 * typed, and the rounding then sees an exact half.
 */
const decimal15 = (x: number): number =>
  Number.isFinite(x) ? Number(x.toPrecision(15)) : x

/** `n` shifted by `digits` decimal places, decimal-snapped. */
function shiftDecimal(n: number, digits: number): number {
  const d = Math.trunc(digits)
  return decimal15(d >= 0 ? n * 10 ** d : n / 10 ** -d)
}

/** Undo {@link shiftDecimal} on an integer result. */
function unshiftDecimal(n: number, digits: number): number {
  const d = Math.trunc(digits)
  return decimal15(d >= 0 ? n / 10 ** d : n * 10 ** -d)
}

function truncate(n: number, digits: number): number {
  return unshiftDecimal(Math.trunc(shiftDecimal(n, digits)), digits)
}

/**
 * Round a half **away from zero**, which is what every spreadsheet does.
 * `Math.round` rounds a half towards +∞, so the two agree on positive
 * numbers and disagree on every negative half: `Math.round(-2.5)` is `-2`,
 * and a sheet has to say `-3`. The scaling is decimal-snapped, so
 * `ROUND(19.955, 2)` is 19.96 and `ROUND(1.005, 2)` is 1.01 (#775).
 */
function roundHalfAway(n: number, digits: number): number {
  const scaled = shiftDecimal(n, digits)
  return unshiftDecimal(Math.sign(scaled) * Math.round(Math.abs(scaled)), digits)
}

function roundAway(n: number, digits: number, dir: 'up' | 'down'): number {
  const scaled = shiftDecimal(n, digits)
  const rounded = dir === 'up' ? Math.ceil(Math.abs(scaled)) : Math.floor(Math.abs(scaled))
  return unshiftDecimal(Math.sign(scaled) * rounded, digits)
}

function variance(args: Arg[], kind: 'sample' | 'population'): number {
  const xs = [...numbers(args)]
  const n = xs.length
  if (n === 0 || (kind === 'sample' && n < 2)) err('#DIV/0!')
  const mean = xs.reduce((s, x) => s + x, 0) / n
  const ss = xs.reduce((s, x) => s + (x - mean) ** 2, 0)
  return ss / (kind === 'sample' ? n - 1 : n)
}

/** Excel-style criteria: ">5", "<=3", "<>x", or a plain value to match. */
function matchesCriteria(v: Scalar, criteria: Scalar): boolean {
  if (typeof criteria === 'string') {
    const m = /^(<=|>=|<>|<|>|=)\s*(.*)$/.exec(criteria.trim())
    if (m) {
      const raw = m[2].trim()
      const rhs: Scalar =
        raw === '' ? null : raw !== '' && !Number.isNaN(Number(raw)) ? Number(raw) : raw
      const cmp = compare(v, rhs)
      switch (m[1]) {
        case '=':
          return cmp === 0
        case '<>':
          return cmp !== 0
        case '<':
          return cmp < 0
        case '>':
          return cmp > 0
        case '<=':
          return cmp <= 0
        case '>=':
          return cmp >= 0
      }
    }
  }
  return compare(v, criteria) === 0
}

/** 1 = 1900-01-01, matching the spreadsheet serial-date convention. */
const SERIAL_EPOCH_UTC = Date.UTC(1899, 11, 30)
const DAY_MS = 86_400_000
const dateToSerial = (utcMs: number): number => (utcMs - SERIAL_EPOCH_UTC) / DAY_MS
const serialToDate = (serial: number): Date =>
  new Date(SERIAL_EPOCH_UTC + Math.round(serial * DAY_MS))

/* ---------------- TEXT number formats ----------------
   The subset TEXT understands is the image of NumFmt -- the same Excel codes
   `NUMFMT_TO_Z` (SpreadsheetExportService) writes into an exported workbook --
   so a TEXT() call and a cell format can never disagree about what a code
   means. Anything outside the subset returns #VALUE!: a refusal a user can see
   beats a format argument that is accepted and discarded.

   Output is invariant -- `,` groups, `.` decimals, UTC dates -- rather than
   locale-dependent, because the codes spell their own separators out and a
   formula whose result changes with the machine is not a formula. */

const pad2 = (n: number): string => String(n).padStart(2, '0')

const ymd = (d: Date): string =>
  `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
const hms = (d: Date): string =>
  `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}:${pad2(d.getUTCSeconds())}`

const DATE_CODES: Record<string, (d: Date) => string> = {
  'yyyy-mm-dd': ymd,
  'hh:mm:ss': hms,
  'yyyy-mm-dd hh:mm:ss': (d) => `${ymd(d)} ${hms(d)}`,
}

/** `["prefix" ]#,##0[.00][%][ "suffix"]` -- the shape every NumFmt code takes. */
const NUMBER_CODE = /^(?:"([^"]*)" ?)?(#,##)?0(?:\.(0+))?(%)?(?: ?"([^"]*)")?$/

/**
 * Render `v` under Excel format code `code`, or `null` when the code is
 * outside the supported subset. `null` is the caller's cue to raise #VALUE!.
 */
function applyTextFormat(v: Scalar, code: string): string | null {
  const date = DATE_CODES[code.toLowerCase()]
  if (date) return date(serialToDate(toNumber(v)))

  const m = NUMBER_CODE.exec(code)
  if (!m) return null
  const [, prefix, grouped, decimals, percent, suffix] = m
  const places = decimals ? decimals.length : 0
  const rounded = roundHalfAway(toNumber(v) * (percent ? 100 : 1), places)
  const digits = Math.abs(rounded).toFixed(places)
  const [whole, fraction] = digits.split('.')
  const body =
    (rounded < 0 ? '-' : '') +
    (grouped ? whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',') : whole) +
    (fraction ? `.${fraction}` : '')
  return `${prefix ?? ''}${body}${percent ?? ''}${suffix ? ` ${suffix}` : ''}`
}

function evalNode(node: Node, getCell: GetCellValue): Arg {
  switch (node.k) {
    case 'num':
      return node.v
    case 'str':
      return node.v
    case 'bool':
      return node.v
    case 'referr':
      return err('#REF!') as never
    case 'ref':
      return node.sheet === undefined
        ? getCell(node.r, node.c)
        : getCell(node.r, node.c, node.sheet)
    case 'range': {
      const out: Scalar[] = []
      // hard cap so a mistyped huge range can't freeze the tab
      if ((node.r2 - node.r1 + 1) * (node.c2 - node.c1 + 1) > 100_000) err('#VALUE!')
      for (let r = node.r1; r <= node.r2; r++) {
        for (let c = node.c1; c <= node.c2; c++)
          out.push(node.sheet === undefined ? getCell(r, c) : getCell(r, c, node.sheet))
      }
      return out
    }
    case 'un': {
      const v = evalNode(node.x, getCell)
      if (Array.isArray(v)) err('#VALUE!')
      const n = toNumber(v as Scalar)
      return node.op === '-' ? -n : n
    }
    case 'pct': {
      const v = evalNode(node.x, getCell)
      if (Array.isArray(v)) err('#VALUE!')
      return toNumber(v as Scalar) / 100
    }
    case 'bin': {
      const a = evalNode(node.a, getCell)
      const b = evalNode(node.b, getCell)
      if (Array.isArray(a) || Array.isArray(b)) err('#VALUE!')
      const x = a as Scalar
      const y = b as Scalar
      switch (node.op) {
        case '+':
          return toNumber(x) + toNumber(y)
        case '-':
          return toNumber(x) - toNumber(y)
        case '*':
          return toNumber(x) * toNumber(y)
        case '/': {
          const d = toNumber(y)
          if (d === 0) err('#DIV/0!')
          return toNumber(x) / d
        }
        case '^':
          return toNumber(x) ** toNumber(y)
        case '&':
          return toText(x) + toText(y)
        case '=':
          return compare(x, y) === 0
        case '<>':
          return compare(x, y) !== 0
        case '<':
          return compare(x, y) < 0
        case '>':
          return compare(x, y) > 0
        case '<=':
          return compare(x, y) <= 0
        case '>=':
          return compare(x, y) >= 0
        default:
          return err('#ERROR!') as never
      }
    }
    case 'call': {
      // IFERROR must run before its argument's error escapes, so it is the
      // one function evaluated lazily. #CYCLE! is deliberately NOT caught:
      // masking a circular reference would hide a broken sheet.
      if (node.name === 'IFERROR') {
        if (node.args.length !== 2) err('#VALUE!')
        try {
          const v = evalNode(node.args[0], getCell)
          if (Array.isArray(v)) err('#VALUE!')
          return v
        } catch (e) {
          if (e instanceof FormulaError && e.code === '#CYCLE!') throw e
          if (!(e instanceof FormulaError)) throw e
          const fallback = evalNode(node.args[1], getCell)
          if (Array.isArray(fallback)) err('#VALUE!')
          return fallback
        }
      }
      const fn = FUNCTIONS[node.name]
      if (!fn) err('#NAME?')
      return fn(node.args.map((a) => evalNode(a, getCell)))
    }
  }
}

function compare(a: Scalar, b: Scalar): number {
  if (typeof a === 'string' || typeof b === 'string') {
    const sa = toText(a).toLowerCase()
    const sb = toText(b).toLowerCase()
    return sa < sb ? -1 : sa > sb ? 1 : 0
  }
  const na = toNumber(a)
  const nb = toNumber(b)
  return na < nb ? -1 : na > nb ? 1 : 0
}

/** Parse + evaluate a single formula against a cell getter. */
export function evaluateFormula(formula: string, getCell: GetCellValue): Scalar {
  const node = new Parser(tokenize(formula)).parse()
  const v = evalNode(node, getCell)
  if (Array.isArray(v)) err('#VALUE!')
  return v as Scalar
}

/* ---------------- reference translation (copy / fill) ---------------- */

/** A reference at the current scan position, with its $ anchors captured. */
const REF_AT_RE = /^(\$?)([A-Za-z]{1,3})(\$?)(\d+)(?![A-Za-z0-9_(])/
/** An identifier (function name, TRUE/FALSE) — copied through untouched. */
const IDENT_AT_RE = /^[A-Za-z_][A-Za-z0-9_.]*/

export interface TranslateBounds {
  rows: number
  cols: number
}

/**
 * Rewrite a formula as if it had been copied by (dr, dc) cells.
 *
 * This is where $ earns its keep: a relative reference follows the copy,
 * an anchored one stays put, and a mixed one moves on a single axis. So
 * copying `=A1*$B$1` one column right yields `=B1*$B$1`, which is the
 * behaviour that makes a rate or total column usable.
 *
 * Works on the source TEXT rather than the parsed tree so that spacing,
 * casing and argument separators survive a copy untouched. String
 * literals are stepped over so "A1" inside text is never rewritten, and
 * identifiers are consumed whole so a name like MYVAL_A1 cannot have its
 * tail mistaken for a reference. A reference pushed off the grid becomes
 * #REF!, exactly as it would in Excel.
 */
export function translateFormula(
  formula: string,
  dr: number,
  dc: number,
  bounds?: TranslateBounds,
): string {
  if (!dr && !dc) return formula
  let out = ''
  let i = 0
  while (i < formula.length) {
    const ch = formula[i]

    if (ch === '"') {
      // copy the literal verbatim, honouring the "" escape
      out += ch
      let j = i + 1
      while (j < formula.length) {
        out += formula[j]
        if (formula[j] === '"') {
          if (formula[j + 1] === '"') {
            out += formula[j + 1]
            j += 2
            continue
          }
          j++
          break
        }
        j++
      }
      i = j
      continue
    }

    // a sheet qualifier is a name, never a reference: 'Q1 data'! keeps its Q1
    const prefix = readSheetPrefix(formula, i)
    if (prefix) {
      out += formula.slice(i, i + prefix.length)
      i += prefix.length
      continue
    }

    // a number literal whole, so the E3 of 1E3 is not read as a reference
    const literal = NUM_RE.exec(formula.slice(i))
    if (literal) {
      out += literal[0]
      i += literal[0].length
      continue
    }

    const ref = REF_AT_RE.exec(formula.slice(i))
    if (ref) {
      const [whole, colAnchor, colLetters, rowAnchor, rowDigits] = ref
      const c = colIndex(colLetters) + (colAnchor ? 0 : dc)
      const r = Number(rowDigits) - 1 + (rowAnchor ? 0 : dr)
      const offGrid =
        r < 0 || c < 0 || (bounds ? r >= bounds.rows || c >= bounds.cols : false)
      out += offGrid ? '#REF!' : `${colAnchor}${colName(c)}${rowAnchor}${r + 1}`
      i += whole.length
      continue
    }

    // not a reference: take any identifier whole so its tail can't be
    // re-read as one on the next pass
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

export interface ComputedCell {
  value: Scalar
  error?: string
}

/**
 * One evaluation pass over a workbook: a memo per sheet shared by every
 * formula, so a cross-sheet reference is computed once and a cycle that
 * runs through two sheets is still caught.
 */
function workbookEvaluator(workbook: readonly SheetData[]) {
  const memos = new Map<SheetData, Map<string, ComputedCell>>()
  const ids = new Map<SheetData, number>()
  const visiting = new Set<string>()

  const memoOf = (s: SheetData): Map<string, ComputedCell> => {
    let m = memos.get(s)
    if (!m) memos.set(s, (m = new Map()))
    return m
  }
  const idOf = (s: SheetData): number => {
    let id = ids.get(s)
    if (id === undefined) ids.set(s, (id = ids.size))
    return id
  }
  const sheetNamed = (name: string): SheetData | undefined => {
    const wanted = name.toLowerCase()
    return workbook.find((s) => s.name.toLowerCase() === wanted)
  }

  const valueOf = (s: SheetData, key: string): Scalar => {
    const cell: CellData | undefined = s.cells[key]
    if (!cell) return null
    if (cell.f === undefined) return cell.v ?? null
    const memo = memoOf(s)
    const cached = memo.get(key)
    if (cached) {
      if (cached.error) throw new FormulaError(cached.error)
      return cached.value
    }
    const vkey = `${idOf(s)}|${key}`
    if (visiting.has(vkey)) {
      const cycle: ComputedCell = { value: '#CYCLE!', error: '#CYCLE!' }
      memo.set(key, cycle)
      throw new FormulaError('#CYCLE!')
    }
    visiting.add(vkey)
    try {
      const value = evaluateFormula(cell.f, getterFor(s))
      memo.set(key, { value })
      return value
    } catch (e) {
      const code = e instanceof FormulaError ? e.code : '#ERROR!'
      if (!memo.has(key)) memo.set(key, { value: code, error: code })
      throw e instanceof FormulaError ? e : new FormulaError(code)
    } finally {
      visiting.delete(vkey)
    }
  }

  const getterFor =
    (own: SheetData): GetCellValue =>
    (r, c, sheetName) => {
      const target = sheetName === undefined ? own : sheetNamed(sheetName)
      if (!target) return err('#REF!') as never
      if (r < 0 || c < 0 || r >= target.rows || c >= target.cols) err('#REF!')
      return valueOf(target, cellKey(r, c))
    }

  return {
    evaluate(s: SheetData): Map<string, ComputedCell> {
      const memo = memoOf(s)
      for (const [key, cell] of Object.entries(s.cells)) {
        if (cell.f === undefined || memo.has(key)) continue
        try {
          valueOf(s, key)
        } catch {
          // error already recorded in memo by valueOf
        }
      }
      return memo
    },
  }
}

/**
 * Evaluate every formula cell of a sheet. Returns a map keyed "row:col"
 * containing entries ONLY for formula cells; literal cells display their
 * raw value directly. Dependencies resolve recursively with memoization;
 * cycles yield #CYCLE! instead of hanging.
 *
 * `workbook` is every sheet a qualified reference (Data!B2) may name —
 * the document's sheets. Without it only the sheet itself is known, and a
 * reference to any other sheet is #REF!.
 */
export function evaluateSheet(
  sheet: SheetData,
  workbook: readonly SheetData[] = [sheet],
): Map<string, ComputedCell> {
  return workbookEvaluator(workbook.includes(sheet) ? workbook : [sheet, ...workbook]).evaluate(
    sheet,
  )
}

function cacheInto(sheet: SheetData, computed: Map<string, ComputedCell>): SheetData {
  if (!computed.size) return sheet
  const cells = { ...sheet.cells }
  for (const [key, entry] of computed) {
    const cell = cells[key]
    if (!cell) continue
    const c = entry.error ?? entry.value
    if (cell.c !== c) cells[key] = { ...cell, c }
  }
  return { ...sheet, cells }
}

/**
 * Write the freshly computed values into the cells' `c` cache so digests,
 * previews and exports read results without running the engine.
 */
export function withComputedCache(
  sheet: SheetData,
  workbook: readonly SheetData[] = [sheet],
): SheetData {
  return cacheInto(sheet, evaluateSheet(sheet, workbook))
}

/** {@link withComputedCache} for every sheet of a workbook, in one pass. */
export function withComputedCaches(sheets: readonly SheetData[]): SheetData[] {
  const evaluator = workbookEvaluator(sheets)
  return sheets.map((s) => {
    try {
      return cacheInto(s, evaluator.evaluate(s))
    } catch {
      return s
    }
  })
}
