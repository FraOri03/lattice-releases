import { isSpatial, SPATIAL_UNITS, toUnit, UNIT_RATIO, type SpatialUnit } from './rulers'

/**
 * What a person types into a numeric field (26.2) — shared by every
 * environment's inspector, because "10mm + 2" meaning one thing in Trace and
 * another in Folio is the same failure as two Selection tools.
 *
 * A field shows its value in the document's unit and accepts:
 *
 *  - a number, in the field's unit: `12.5`, and `12,5` — a decimal comma is
 *    what an Italian keyboard types, and refusing it is refusing half the
 *    catalogue's readers;
 *  - a number with any unit: `3mm`, `0.5 in`, `2pc`, `12pt`, `4"`;
 *  - a percentage of the current value: `50%`;
 *  - arithmetic over those: `10mm + 2`, `(100 - 4pt) / 3`, `-1in`.
 *
 * ## Exact, not nearly
 *
 * A typed decimal is converted to document units **from its digits**, not
 * through a float: `76.2mm` is 762 × 360 / (127 × 10), which is exactly 216 —
 * three inches. Going through `parseFloat('76.2') * (72 / 25.4)` gives
 * 216.00000000000003, and a field that shows a length the user did not type
 * is a field nobody trusts. One rounding happens — the final division — and the ratios in
 * `rulers.ts` are what make that possible.
 *
 * Conversion never passes through screen pixels: the document unit is a
 * length (the point), and the zoom or the device pixel ratio never enters.
 *
 * ## Lengths and scalars
 *
 * A bare number is a *length in the field's unit* when it is added to or
 * subtracted from something, and a *scalar* when it multiplies or divides.
 * `10mm * 2` is twenty millimetres, not ten millimetres times two points.
 * Multiplying two lengths is refused rather than guessed at.
 */

export type MeasureParse =
  | { ok: true; value: number }
  | { ok: false; reason: 'empty' | 'syntax' | 'unit' | 'dimension' | 'range' }

export interface MeasureOptions {
  /** The unit a bare number is in — the document's unit. */
  unit: SpatialUnit
  /** What `%` is a percentage of, in document units. Without it `%` is refused. */
  reference?: number
}

/** Unit spellings a person types, to the unit they mean. */
const UNIT_WORDS: Readonly<Record<string, SpatialUnit>> = {
  px: 'px',
  pt: 'pt',
  pc: 'pc',
  p: 'pc',
  mm: 'mm',
  cm: 'cm',
  in: 'in',
  inch: 'in',
  '"': 'in',
}

/** A parsed operand: its value in document units and whether it is a length. */
interface Operand {
  value: number
  /** `null` — a bare number whose kind the operator decides. */
  length: boolean | null
}

type Token =
  | { kind: 'num'; digits: string }
  | { kind: 'unit'; unit: SpatialUnit | '%' }
  | { kind: 'op'; op: '+' | '-' | '*' | '/' | '(' | ')' }

function tokenize(input: string): Token[] | null {
  const out: Token[] = []
  let i = 0
  const s = input.trim()
  while (i < s.length) {
    const ch = s[i]
    if (ch === ' ' || ch === '\t') {
      i++
      continue
    }
    if ((ch >= '0' && ch <= '9') || ch === '.' || ch === ',') {
      let j = i
      let seenPoint = false
      while (j < s.length) {
        const c = s[j]
        if (c >= '0' && c <= '9') j++
        else if ((c === '.' || c === ',') && !seenPoint) {
          seenPoint = true
          j++
        } else break
      }
      const digits = s.slice(i, j).replace(',', '.')
      if (digits === '.') return null
      out.push({ kind: 'num', digits })
      i = j
      continue
    }
    if ('+-*/()'.includes(ch)) {
      out.push({ kind: 'op', op: ch as '+' | '-' | '*' | '/' | '(' | ')' })
      i++
      continue
    }
    if (ch === '×') {
      out.push({ kind: 'op', op: '*' })
      i++
      continue
    }
    if (ch === '%') {
      out.push({ kind: 'unit', unit: '%' })
      i++
      continue
    }
    if (ch === '"') {
      out.push({ kind: 'unit', unit: 'in' })
      i++
      continue
    }
    if (/[a-z]/i.test(ch)) {
      let j = i
      while (j < s.length && /[a-z]/i.test(s[j])) j++
      const word = s.slice(i, j).toLowerCase()
      const unit = UNIT_WORDS[word]
      if (!unit) return null
      out.push({ kind: 'unit', unit })
      i = j
      continue
    }
    return null
  }
  return out
}

/**
 * A decimal string times `num / den`, with one rounding. `digits` is what the
 * tokenizer produced: digits with at most one point.
 */
export function exactDecimal(digits: string, num = 1, den = 1): number {
  const point = digits.indexOf('.')
  const whole = point < 0 ? digits : digits.slice(0, point) + digits.slice(point + 1)
  const scale = point < 0 ? 0 : digits.length - point - 1
  const mantissa = Number(whole || '0')
  // the mantissa and the powers of ten are integers a double holds exactly up
  // to 2^53, so everything before the last division is exact for any length a
  // person types; past that, it degrades to ordinary float arithmetic
  return (mantissa * num) / (den * 10 ** scale)
}

class Parser {
  private i = 0
  constructor(
    private readonly tokens: Token[],
    private readonly options: MeasureOptions,
  ) {}

  private peek(): Token | undefined {
    return this.tokens[this.i]
  }

  private isOp(op: string): boolean {
    const t = this.peek()
    return !!t && t.kind === 'op' && t.op === op
  }

  done(): boolean {
    return this.i >= this.tokens.length
  }

  expr(): Operand {
    let left = this.term()
    while (this.isOp('+') || this.isOp('-')) {
      const op = (this.tokens[this.i++] as { op: string }).op
      const right = this.term()
      const a = this.asLength(left)
      const b = this.asLength(right)
      left = { value: op === '+' ? a + b : a - b, length: true }
    }
    return left
  }

  private term(): Operand {
    let left = this.factor()
    while (this.isOp('*') || this.isOp('/')) {
      const op = (this.tokens[this.i++] as { op: string }).op
      const right = this.factor()
      if (left.length === true && right.length === true) throw new ParseError('dimension')
      if (op === '/' && right.value === 0) throw new ParseError('range')
      // whichever side is a length keeps the result a length
      const length = left.length === true || right.length === true ? true : null
      left = { value: op === '*' ? left.value * right.value : left.value / right.value, length }
    }
    return left
  }

  private factor(): Operand {
    if (this.isOp('-') || this.isOp('+')) {
      const negative = (this.tokens[this.i++] as { op: string }).op === '-'
      const inner = this.factor()
      return negative ? { value: -inner.value, length: inner.length } : inner
    }
    if (this.isOp('(')) {
      this.i++
      const inner = this.expr()
      if (!this.isOp(')')) throw new ParseError('syntax')
      this.i++
      return this.withUnit(inner, null)
    }
    const t = this.peek()
    if (!t || t.kind !== 'num') throw new ParseError('syntax')
    this.i++
    return this.withUnit({ value: 0, length: null }, t.digits)
  }

  /** A number or a parenthesis, and the unit written after it, if any. */
  private withUnit(inner: Operand, digits: string | null): Operand {
    const t = this.peek()
    if (t && t.kind === 'unit') {
      this.i++
      if (t.unit === '%') {
        if (this.options.reference === undefined) throw new ParseError('unit')
        const n = digits !== null ? exactDecimal(digits) : inner.value
        return { value: (this.options.reference * n) / 100, length: true }
      }
      if (inner.length === true) throw new ParseError('unit')
      const ratio = UNIT_RATIO[t.unit]
      if (digits !== null) return { value: exactDecimal(digits, ratio.num, ratio.den), length: true }
      return { value: (inner.value * ratio.num) / ratio.den, length: true }
    }
    if (digits !== null) return { value: exactDecimal(digits), length: null }
    return inner
  }

  /** A bare number becomes a length in the field's unit. */
  private asLength(o: Operand): number {
    if (o.length === true) return o.value
    const ratio = UNIT_RATIO[this.options.unit]
    return (o.value * ratio.num) / ratio.den
  }

  finish(o: Operand): number {
    return this.asLength(o)
  }
}

class ParseError extends Error {
  constructor(readonly reason: 'syntax' | 'unit' | 'dimension' | 'range') {
    super(reason)
  }
}

/**
 * Parse what was typed into a length field, to document units.
 *
 * A single bare decimal is converted from its digits in the field's unit, so
 * the common case — a number typed into a field — is exact too.
 */
export function parseMeasure(input: string, options: MeasureOptions): MeasureParse {
  if (!input.trim()) return { ok: false, reason: 'empty' }
  const tokens = tokenize(input)
  if (!tokens || !tokens.length) return { ok: false, reason: 'syntax' }
  // the everyday case, a lone number, without arithmetic in between
  if (tokens.length === 1 && tokens[0].kind === 'num') {
    const ratio = UNIT_RATIO[options.unit]
    return { ok: true, value: exactDecimal(tokens[0].digits, ratio.num, ratio.den) }
  }
  try {
    const parser = new Parser(tokens, options)
    const result = parser.expr()
    if (!parser.done()) return { ok: false, reason: 'syntax' }
    const value = parser.finish(result)
    if (!Number.isFinite(value)) return { ok: false, reason: 'range' }
    return { ok: true, value }
  } catch (error) {
    if (error instanceof ParseError) return { ok: false, reason: error.reason }
    throw error
  }
}

/**
 * Parse an angle field, to degrees. Accepts `°`/`deg`, `rad` and `turn`, and
 * the same arithmetic as a length field — `90 - 12.5`, `0.25turn`.
 */
export function parseAngle(input: string): MeasureParse {
  const cleaned = input
    .replace(/°|deg\b/gi, '')
    .replace(/(\d+(?:[.,]\d*)?|[.,]\d+)\s*rad\b/gi, (_, n: string) => `(${n}*57.29577951308232)`)
    .replace(/(\d+(?:[.,]\d*)?|[.,]\d+)\s*turns?\b/gi, (_, n: string) => `(${n}*360)`)
  // an angle has no unit of length; `pt` as the field unit makes a bare number
  // come through unscaled
  const parsed = parseMeasure(cleaned, { unit: 'pt' })
  return parsed
}

/**
 * A document-space length as the digits a field shows, in `unit`: at most
 * `decimals` places and no trailing zeros, so `72` in inches is `1`, not
 * `1.000`.
 */
export function formatInUnit(value: number, unit: SpatialUnit, decimals = 3): string {
  const converted = toUnit(value, unit)
  return trimNumber(converted, decimals)
}

/** A number with at most `decimals` places and no trailing zeros; `-0` is `0`. */
export function trimNumber(value: number, decimals = 3): string {
  if (!Number.isFinite(value)) return '—'
  const fixed = value.toFixed(decimals)
  const trimmed = fixed.includes('.') ? fixed.replace(/0+$/, '').replace(/\.$/, '') : fixed
  return trimmed === '-0' ? '0' : trimmed
}

export function isSpatialUnit(value: unknown): value is SpatialUnit {
  return typeof value === 'string' && isSpatial(value as SpatialUnit) && SPATIAL_UNITS.includes(value as SpatialUnit)
}
