import { inflate } from './pdfWriter'

/**
 * Reading PDF (26.12) — enough of it to check what Lattice writes (preflight)
 * and to bring artwork in (import): the file's objects, its pages, and their
 * content streams as operators.
 *
 * It reads the classic cross-reference table and the cross-reference stream,
 * object streams, the chain of incremental updates, and — when the
 * cross-reference is damaged — rebuilds it by scanning for objects. Filters:
 * Flate (with PNG and TIFF predictors), ASCIIHex, ASCII85 and RunLength;
 * image codecs (DCT, JPX, JBIG2, CCITT) are left encoded, as data. Encrypted
 * files are refused, by name.
 */

export class PName {
  constructor(readonly name: string) {}
}

export class PRef {
  constructor(
    readonly num: number,
    readonly gen: number,
  ) {}
}

export class PStream {
  constructor(
    readonly dict: PDict,
    /** The raw, still-encoded bytes. */
    readonly raw: Uint8Array,
  ) {}
}

export type PDict = Map<string, PObj>
export type PObj = number | boolean | null | Uint8Array | PName | PRef | PObj[] | PDict | PStream

export class PdfReadError extends Error {
  constructor(readonly reason: 'not-pdf' | 'encrypted' | 'damaged' | 'unsupported', message?: string) {
    super(message ?? reason)
    this.name = 'PdfReadError'
  }
}

/* ------------------------------------------------------------------ */
/* Lexing                                                              */
/* ------------------------------------------------------------------ */

const WS = new Set([0, 9, 10, 12, 13, 32])
const DELIM = new Set([40, 41, 60, 62, 91, 93, 123, 125, 47, 37])

const isWs = (b: number) => WS.has(b)
const isDelim = (b: number) => DELIM.has(b)

export class Lexer {
  pos = 0
  constructor(readonly data: Uint8Array) {}

  skipWs(): void {
    const d = this.data
    while (this.pos < d.length) {
      const b = d[this.pos]
      if (isWs(b)) this.pos++
      else if (b === 37) {
        // a comment, to the end of the line
        while (this.pos < d.length && d[this.pos] !== 10 && d[this.pos] !== 13) this.pos++
      } else break
    }
  }

  /** The next token: an object, or an operator / keyword as `{ op }`. */
  next(): PObj | { op: string } | undefined {
    this.skipWs()
    const d = this.data
    if (this.pos >= d.length) return undefined
    const b = d[this.pos]
    if (b === 47) return this.readName()
    if (b === 40) return this.readLiteral()
    if (b === 60) {
      if (d[this.pos + 1] === 60) {
        this.pos += 2
        return this.readDict()
      }
      return this.readHex()
    }
    if (b === 91) {
      this.pos++
      return this.readArray()
    }
    if (b === 93 || b === 62) {
      // a stray close: consume it, as an operator nobody knows
      this.pos++
      return { op: String.fromCharCode(b) }
    }
    if ((b >= 48 && b <= 57) || b === 43 || b === 45 || b === 46) return this.readNumber()
    // a keyword or an operator
    const start = this.pos
    while (this.pos < d.length && !isWs(d[this.pos]) && !isDelim(d[this.pos])) this.pos++
    if (this.pos === start) {
      this.pos++
      return { op: String.fromCharCode(b) }
    }
    const word = latin1(d.subarray(start, this.pos))
    if (word === 'true') return true
    if (word === 'false') return false
    if (word === 'null') return null
    return { op: word }
  }

  private readName(): PName {
    const d = this.data
    this.pos++
    let s = ''
    while (this.pos < d.length && !isWs(d[this.pos]) && !isDelim(d[this.pos])) {
      if (d[this.pos] === 35 && this.pos + 2 < d.length) {
        s += String.fromCharCode(parseInt(latin1(d.subarray(this.pos + 1, this.pos + 3)), 16))
        this.pos += 3
      } else s += String.fromCharCode(d[this.pos++])
    }
    return new PName(s)
  }

  private readNumber(): number {
    const d = this.data
    const start = this.pos
    this.pos++
    while (this.pos < d.length && ((d[this.pos] >= 48 && d[this.pos] <= 57) || d[this.pos] === 46 || d[this.pos] === 45)) this.pos++
    const v = Number(latin1(d.subarray(start, this.pos)).replace(/^\+/, '').replace(/(.)-.*/, '$1'))
    return Number.isFinite(v) ? v : 0
  }

  private readLiteral(): Uint8Array {
    const d = this.data
    this.pos++
    const out: number[] = []
    let depth = 1
    while (this.pos < d.length) {
      const b = d[this.pos++]
      if (b === 92) {
        const n = d[this.pos++]
        if (n === 110) out.push(10)
        else if (n === 114) out.push(13)
        else if (n === 116) out.push(9)
        else if (n === 98) out.push(8)
        else if (n === 102) out.push(12)
        else if (n === 10) {
          // a line continuation
        } else if (n === 13) {
          if (d[this.pos] === 10) this.pos++
        } else if (n >= 48 && n <= 55) {
          let v = n - 48
          for (let k = 0; k < 2 && d[this.pos] >= 48 && d[this.pos] <= 55; k++) v = v * 8 + (d[this.pos++] - 48)
          out.push(v & 0xff)
        } else out.push(n)
      } else if (b === 40) {
        depth++
        out.push(b)
      } else if (b === 41) {
        if (--depth === 0) break
        out.push(b)
      } else out.push(b)
    }
    return new Uint8Array(out)
  }

  private readHex(): Uint8Array {
    const d = this.data
    this.pos++
    let digits = ''
    while (this.pos < d.length && d[this.pos] !== 62) {
      const b = d[this.pos++]
      if (!isWs(b)) digits += String.fromCharCode(b)
    }
    this.pos++
    if (digits.length % 2) digits += '0'
    const out = new Uint8Array(digits.length / 2)
    for (let i = 0; i < out.length; i++) out[i] = parseInt(digits.substr(i * 2, 2), 16) || 0
    return out
  }

  private readArray(): PObj[] {
    const out: PObj[] = []
    for (;;) {
      this.skipWs()
      if (this.pos >= this.data.length) return out
      if (this.data[this.pos] === 93) {
        this.pos++
        return out
      }
      const t = this.next()
      if (t === undefined) return out
      if (isOp(t)) {
        if (t.op === 'R' && out.length >= 2) {
          const gen = out.pop() as number
          const num = out.pop() as number
          out.push(new PRef(num, gen))
        }
        continue
      }
      out.push(t)
    }
  }

  private readDict(): PDict {
    const out: PDict = new Map()
    const items: PObj[] = []
    for (;;) {
      this.skipWs()
      if (this.pos >= this.data.length) break
      if (this.data[this.pos] === 62 && this.data[this.pos + 1] === 62) {
        this.pos += 2
        break
      }
      const t = this.next()
      if (t === undefined) break
      if (isOp(t)) {
        if (t.op === 'R' && items.length >= 2) {
          const gen = items.pop() as number
          const num = items.pop() as number
          items.push(new PRef(num, gen))
        }
        continue
      }
      items.push(t)
    }
    for (let i = 0; i + 1 < items.length; i += 2) {
      const k = items[i]
      if (k instanceof PName) out.set(k.name, items[i + 1])
    }
    return out
  }
}

export function isOp(t: unknown): t is { op: string } {
  return !!t && typeof t === 'object' && !(t instanceof Map) && !(t instanceof Uint8Array) && !Array.isArray(t) && 'op' in (t as object)
}

export function latin1(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i])
  return s
}

/** A PDF text string: UTF-16BE with its mark, or PDFDocEncoding (Latin-1 near enough). */
export function textOf(v: PObj | undefined): string {
  if (!(v instanceof Uint8Array)) return ''
  if (v.length >= 2 && v[0] === 0xfe && v[1] === 0xff) {
    let s = ''
    for (let i = 2; i + 1 < v.length; i += 2) s += String.fromCharCode((v[i] << 8) | v[i + 1])
    return s
  }
  return latin1(v)
}

export const nameOf = (v: PObj | undefined): string | null => (v instanceof PName ? v.name : null)

/* ------------------------------------------------------------------ */
/* Filters                                                             */
/* ------------------------------------------------------------------ */

function unpredict(data: Uint8Array, params: PDict | null): Uint8Array {
  const predictor = params ? Number(params.get('Predictor') ?? 1) : 1
  if (predictor < 2) return data
  const colors = Number(params?.get('Colors') ?? 1)
  const bpc = Number(params?.get('BitsPerComponent') ?? 8)
  const columns = Number(params?.get('Columns') ?? 1)
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8))
  const rowLen = Math.ceil((colors * bpc * columns) / 8)
  if (predictor === 2) {
    // TIFF: each byte plus the one a pixel before
    const out = new Uint8Array(data)
    for (let r = 0; r * rowLen < out.length; r++) for (let i = bpp; i < rowLen; i++) out[r * rowLen + i] = (out[r * rowLen + i] + out[r * rowLen + i - bpp]) & 0xff
    return out
  }
  // PNG: a filter byte per row
  const rows = Math.floor(data.length / (rowLen + 1))
  const out = new Uint8Array(rows * rowLen)
  const prev = new Uint8Array(rowLen)
  for (let r = 0; r < rows; r++) {
    const type = data[r * (rowLen + 1)]
    const row = data.subarray(r * (rowLen + 1) + 1, (r + 1) * (rowLen + 1))
    const cur = out.subarray(r * rowLen, (r + 1) * rowLen)
    for (let i = 0; i < rowLen; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0
      const b = prev[i]
      const c = i >= bpp ? prev[i - bpp] : 0
      let v = row[i]
      if (type === 1) v += a
      else if (type === 2) v += b
      else if (type === 3) v += (a + b) >> 1
      else if (type === 4) {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      cur[i] = v & 0xff
    }
    prev.set(cur)
  }
  return out
}

function asciiHex(data: Uint8Array): Uint8Array {
  const s = latin1(data).replace(/[^0-9a-fA-F]/g, '')
  const even = s.length % 2 ? `${s}0` : s
  const out = new Uint8Array(even.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(even.substr(i * 2, 2), 16)
  return out
}

function ascii85(data: Uint8Array): Uint8Array {
  const s = latin1(data).replace(/\s/g, '').replace(/^<~/, '')
  const end = s.indexOf('~>')
  const body = end >= 0 ? s.slice(0, end) : s
  const out: number[] = []
  let group: number[] = []
  for (const ch of body) {
    if (ch === 'z' && group.length === 0) {
      out.push(0, 0, 0, 0)
      continue
    }
    group.push(ch.charCodeAt(0) - 33)
    if (group.length === 5) {
      let v = 0
      for (const g of group) v = v * 85 + g
      out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255)
      group = []
    }
  }
  if (group.length) {
    const n = group.length
    while (group.length < 5) group.push(84)
    let v = 0
    for (const g of group) v = v * 85 + g
    const bytes = [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255]
    out.push(...bytes.slice(0, n - 1))
  }
  return new Uint8Array(out)
}

function runLength(data: Uint8Array): Uint8Array {
  const out: number[] = []
  let i = 0
  while (i < data.length) {
    const n = data[i++]
    if (n === 128) break
    if (n < 128) {
      for (let k = 0; k <= n && i < data.length; k++) out.push(data[i++])
    } else {
      const b = data[i++]
      for (let k = 0; k < 257 - n; k++) out.push(b)
    }
  }
  return new Uint8Array(out)
}

const IMAGE_CODECS = new Set(['DCTDecode', 'JPXDecode', 'JBIG2Decode', 'CCITTFaxDecode'])

/* ------------------------------------------------------------------ */
/* The document                                                        */
/* ------------------------------------------------------------------ */

interface XrefEntry {
  offset?: number
  /** In an object stream: its number, and the index inside it. */
  stream?: number
  index?: number
}

export interface PdfPage {
  dict: PDict
  /** Resources, inherited where the page has none of its own. */
  resources: PDict
  mediaBox: number[]
  cropBox: number[]
  trimBox: number[] | null
  bleedBox: number[] | null
  rotate: number
}

export class PdfDocument {
  readonly version: string
  private readonly xref = new Map<number, XrefEntry>()
  private readonly cache = new Map<number, PObj>()
  private readonly objectStreams = new Map<number, Promise<Map<number, PObj>>>()
  trailer: PDict = new Map()

  private constructor(readonly data: Uint8Array) {
    const head = latin1(data.subarray(0, Math.min(1024, data.length)))
    const m = /%PDF-(\d\.\d)/.exec(head)
    if (!m) throw new PdfReadError('not-pdf')
    this.version = m[1]
  }

  static async open(bytes: Uint8Array | ArrayBuffer): Promise<PdfDocument> {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
    const doc = new PdfDocument(data)
    try {
      await doc.readXref()
    } catch {
      doc.rebuild()
    }
    if (!doc.trailer.get('Root')) doc.rebuild()
    if (doc.trailer.get('Encrypt')) throw new PdfReadError('encrypted')
    if (!doc.trailer.get('Root')) throw new PdfReadError('damaged')
    return doc
  }

  private async readXref(): Promise<void> {
    const tail = latin1(this.data.subarray(Math.max(0, this.data.length - 2048)))
    const at = tail.lastIndexOf('startxref')
    if (at < 0) throw new Error('no startxref')
    let offset = Number(/startxref\s+(\d+)/.exec(tail.slice(at))?.[1])
    const seen = new Set<number>()
    let first = true
    while (Number.isFinite(offset) && !seen.has(offset)) {
      seen.add(offset)
      const trailer = await this.readXrefAt(offset)
      if (first) {
        this.trailer = trailer
        first = false
      }
      const prev = trailer.get('Prev')
      offset = typeof prev === 'number' ? prev : NaN
    }
  }

  /** One section: a table and its trailer, or a cross-reference stream. Earlier sections never override later ones. */
  private async readXrefAt(offset: number): Promise<PDict> {
    const lx = new Lexer(this.data)
    lx.pos = offset
    lx.skipWs()
    if (latin1(this.data.subarray(lx.pos, lx.pos + 4)) === 'xref') {
      lx.pos += 4
      for (;;) {
        lx.skipWs()
        if (latin1(this.data.subarray(lx.pos, lx.pos + 7)) === 'trailer') {
          lx.pos += 7
          const t = lx.next()
          if (!(t instanceof Map)) throw new Error('trailer')
          // a hybrid file's stream section
          const xs = t.get('XRefStm')
          if (typeof xs === 'number') await this.readXrefAt(xs)
          return t
        }
        const start = lx.next()
        const count = lx.next()
        if (typeof start !== 'number' || typeof count !== 'number') throw new Error('xref section')
        for (let i = 0; i < count; i++) {
          const off = lx.next()
          const gen = lx.next()
          const kind = lx.next()
          void gen
          const num = start + i
          if (this.xref.has(num)) continue
          if (isOp(kind) && kind.op === 'n' && typeof off === 'number') this.xref.set(num, { offset: off })
          else this.xref.set(num, {})
        }
      }
    }
    // a cross-reference stream
    const obj = this.parseObjectAt(offset)
    if (!(obj instanceof PStream) || nameOf(obj.dict.get('Type')) !== 'XRef') throw new Error('not an xref stream')
    const data = await this.decode(obj)
    const w = (obj.dict.get('W') as number[]).map(Number)
    const size = Number(obj.dict.get('Size') ?? 0)
    const index = (obj.dict.get('Index') as number[] | undefined)?.map(Number) ?? [0, size]
    const rowLen = w[0] + w[1] + w[2]
    let p = 0
    const field = (len: number, fallback: number) => {
      if (len === 0) return fallback
      let v = 0
      for (let k = 0; k < len; k++) v = v * 256 + data[p++]
      return v
    }
    for (let s = 0; s + 1 < index.length; s += 2) {
      for (let i = 0; i < index[s + 1]; i++) {
        if (p + rowLen > data.length) break
        const type = field(w[0], 1)
        const a = field(w[1], 0)
        const b = field(w[2], 0)
        const num = index[s] + i
        if (this.xref.has(num)) continue
        if (type === 1) this.xref.set(num, { offset: a })
        else if (type === 2) this.xref.set(num, { stream: a, index: b })
        else this.xref.set(num, {})
      }
    }
    return obj.dict
  }

  /** A damaged cross-reference: find every object by scanning, and the trailer by its keyword. */
  private rebuild(): void {
    const text = latin1(this.data)
    const re = /(\d+)\s+(\d+)\s+obj\b/g
    let m: RegExpExecArray | null
    while ((m = re.exec(text))) this.xref.set(Number(m[1]), { offset: m.index })
    const t = text.lastIndexOf('trailer')
    if (t >= 0) {
      const lx = new Lexer(this.data)
      lx.pos = t + 7
      const d = lx.next()
      if (d instanceof Map) this.trailer = d
    }
    if (!this.trailer.get('Root')) {
      // find a catalog
      for (const [num] of this.xref) {
        const o = this.objectNow(num)
        if (o instanceof Map && nameOf(o.get('Type')) === 'Catalog') {
          this.trailer.set('Root', new PRef(num, 0))
          break
        }
      }
    }
  }

  private parseObjectAt(offset: number): PObj {
    const lx = new Lexer(this.data)
    lx.pos = offset
    const num = lx.next()
    const gen = lx.next()
    const kw = lx.next()
    if (typeof num !== 'number' || typeof gen !== 'number' || !isOp(kw) || kw.op !== 'obj') throw new Error(`no object at ${offset}`)
    const value = lx.next()
    lx.skipWs()
    if (value instanceof Map && latin1(this.data.subarray(lx.pos, lx.pos + 6)) === 'stream') {
      lx.pos += 6
      if (this.data[lx.pos] === 13) lx.pos++
      if (this.data[lx.pos] === 10) lx.pos++
      const len = value.get('Length')
      let length = typeof len === 'number' ? len : len instanceof PRef ? Number(this.objectNow(len.num)) : NaN
      const endAt = this.indexOf('endstream', lx.pos)
      if (!Number.isFinite(length) || lx.pos + length > this.data.length || (endAt >= 0 && lx.pos + length > endAt)) length = Math.max(0, endAt - lx.pos)
      return new PStream(value, this.data.subarray(lx.pos, lx.pos + length))
    }
    return (isOp(value) ? null : value) ?? null
  }

  private indexOf(word: string, from: number): number {
    const w = [...word].map((c) => c.charCodeAt(0))
    outer: for (let i = from; i <= this.data.length - w.length; i++) {
      for (let k = 0; k < w.length; k++) if (this.data[i + k] !== w[k]) continue outer
      return i
    }
    return -1
  }

  /** An object without reading object streams (for repair and lengths). */
  private objectNow(num: number): PObj {
    const e = this.xref.get(num)
    if (e?.offset === undefined) return null
    try {
      return this.parseObjectAt(e.offset)
    } catch {
      return null
    }
  }

  /** Resolve a reference — or return the value itself. */
  async get(v: PObj | undefined): Promise<PObj> {
    if (!(v instanceof PRef)) return v ?? null
    if (this.cache.has(v.num)) return this.cache.get(v.num)!
    const e = this.xref.get(v.num)
    let out: PObj = null
    if (e?.offset !== undefined) {
      try {
        out = this.parseObjectAt(e.offset)
      } catch {
        out = null
      }
    } else if (e?.stream !== undefined) {
      const objects = await this.objectStream(e.stream)
      out = objects.get(v.num) ?? null
    }
    this.cache.set(v.num, out)
    return out
  }

  /** A dictionary, resolved; an empty one when it is not one. */
  async dict(v: PObj | undefined): Promise<PDict> {
    const r = await this.get(v)
    if (r instanceof Map) return r
    if (r instanceof PStream) return r.dict
    return new Map()
  }

  private objectStream(num: number): Promise<Map<number, PObj>> {
    let p = this.objectStreams.get(num)
    if (!p) {
      p = (async () => {
        const s = await this.get(new PRef(num, 0))
        const out = new Map<number, PObj>()
        if (!(s instanceof PStream)) return out
        const data = await this.decode(s)
        const n = Number(s.dict.get('N') ?? 0)
        const first = Number(s.dict.get('First') ?? 0)
        const lx = new Lexer(data)
        const pairs: [number, number][] = []
        for (let i = 0; i < n; i++) {
          const objNum = lx.next()
          const off = lx.next()
          if (typeof objNum === 'number' && typeof off === 'number') pairs.push([objNum, off])
        }
        for (const [objNum, off] of pairs) {
          const l = new Lexer(data)
          l.pos = first + off
          const v = l.next()
          out.set(objNum, v === undefined || isOp(v) ? null : v)
        }
        return out
      })()
      this.objectStreams.set(num, p)
    }
    return p
  }

  /** A stream's bytes with its filters undone — image codecs left as they are. */
  async decode(s: PStream): Promise<Uint8Array> {
    const filters = s.dict.get('Filter')
    const list = (Array.isArray(filters) ? filters : filters ? [filters] : []).map((f) => nameOf(f as PObj) ?? '')
    const paramsRaw = s.dict.get('DecodeParms') ?? s.dict.get('DP')
    const paramsList = Array.isArray(paramsRaw) ? paramsRaw : [paramsRaw]
    let data = s.raw
    for (let i = 0; i < list.length; i++) {
      const f = list[i]
      const params = paramsList[i] instanceof Map ? (paramsList[i] as PDict) : paramsList[i] instanceof PRef ? await this.dict(paramsList[i]) : null
      if (f === 'FlateDecode' || f === 'Fl') data = unpredict(await inflateLenient(data), params)
      else if (f === 'ASCIIHexDecode' || f === 'AHx') data = asciiHex(data)
      else if (f === 'ASCII85Decode' || f === 'A85') data = ascii85(data)
      else if (f === 'RunLengthDecode' || f === 'RL') data = runLength(data)
      else if (IMAGE_CODECS.has(f)) return data
      else throw new PdfReadError('unsupported', `filter ${f}`)
    }
    return data
  }

  async catalog(): Promise<PDict> {
    return this.dict(this.trailer.get('Root'))
  }

  async info(): Promise<PDict> {
    return this.dict(this.trailer.get('Info'))
  }

  /** Every page, in order, with what it inherits from its ancestors. */
  async pages(): Promise<PdfPage[]> {
    const out: PdfPage[] = []
    const root = await this.dict((await this.catalog()).get('Pages'))
    const walk = async (node: PDict, inherited: { resources?: PDict; mediaBox?: number[]; cropBox?: number[]; rotate?: number }, depth: number) => {
      if (depth > 64) return
      const resources = node.has('Resources') ? await this.dict(node.get('Resources')) : inherited.resources
      const mediaBox = node.has('MediaBox') ? await this.numbers(node.get('MediaBox')) : inherited.mediaBox
      const cropBox = node.has('CropBox') ? await this.numbers(node.get('CropBox')) : inherited.cropBox
      const rotate = node.has('Rotate') ? Number(await this.get(node.get('Rotate'))) : inherited.rotate
      if (nameOf(node.get('Type')) === 'Page' || !node.has('Kids')) {
        const mb = mediaBox ?? [0, 0, 612, 792]
        out.push({
          dict: node,
          resources: resources ?? new Map(),
          mediaBox: mb,
          cropBox: cropBox ?? mb,
          trimBox: node.has('TrimBox') ? await this.numbers(node.get('TrimBox')) : null,
          bleedBox: node.has('BleedBox') ? await this.numbers(node.get('BleedBox')) : null,
          rotate: rotate ?? 0,
        })
        return
      }
      const kids = (await this.get(node.get('Kids'))) as PObj[]
      for (const k of Array.isArray(kids) ? kids : []) await walk(await this.dict(k), { resources, mediaBox, cropBox, rotate }, depth + 1)
    }
    await walk(root, {}, 0)
    return out
  }

  async numbers(v: PObj | undefined): Promise<number[]> {
    const r = await this.get(v)
    if (!Array.isArray(r)) return []
    const out: number[] = []
    for (const x of r) out.push(Number(await this.get(x)))
    return out
  }

  /** A page's content: its streams, decoded and joined. */
  async pageContent(page: PdfPage): Promise<Uint8Array> {
    const c = page.dict.get('Contents')
    const list = await this.get(c)
    const streams: PStream[] = []
    if (list instanceof PStream) streams.push(list)
    else if (Array.isArray(list)) for (const x of list) {
      const s = await this.get(x)
      if (s instanceof PStream) streams.push(s)
    }
    const parts: Uint8Array[] = []
    for (const s of streams) parts.push(await this.decode(s), new Uint8Array([10]))
    const total = parts.reduce((n, p) => n + p.length, 0)
    const out = new Uint8Array(total)
    let at = 0
    for (const p of parts) {
      out.set(p, at)
      at += p.length
    }
    return out
  }
}

/** Inflate, tolerating a stream cut short or ending in garbage — common in the wild. */
async function inflateLenient(data: Uint8Array): Promise<Uint8Array> {
  try {
    return await inflate(data)
  } catch {
    // a raw deflate stream without the zlib header
    if (typeof DecompressionStream === 'undefined') throw new PdfReadError('damaged')
    try {
      const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
      return new Uint8Array(await new Response(stream).arrayBuffer())
    } catch {
      throw new PdfReadError('damaged', 'a compressed stream could not be read')
    }
  }
}

/* ------------------------------------------------------------------ */
/* Content streams                                                     */
/* ------------------------------------------------------------------ */

export interface ContentOp {
  op: string
  args: PObj[]
}

/** A content stream as operators with their operands. Inline images are kept whole, as `BI` with its dictionary. */
export function parseContent(data: Uint8Array): ContentOp[] {
  const lx = new Lexer(data)
  const out: ContentOp[] = []
  let args: PObj[] = []
  for (;;) {
    const t = lx.next()
    if (t === undefined) break
    if (!isOp(t)) {
      args.push(t)
      continue
    }
    if (t.op === 'BI') {
      // an inline image: key/value pairs up to ID, then binary data up to EI
      const dict: PDict = new Map()
      const kv: PObj[] = []
      for (;;) {
        const k = lx.next()
        if (k === undefined || (isOp(k) && k.op === 'ID')) break
        if (!isOp(k)) kv.push(k)
      }
      for (let i = 0; i + 1 < kv.length; i += 2) if (kv[i] instanceof PName) dict.set((kv[i] as PName).name, kv[i + 1])
      lx.pos++
      const start = lx.pos
      let end = start
      while (end < data.length - 1 && !(isWs(data[end - 1] ?? 32) && data[end] === 69 && data[end + 1] === 73 && (end + 2 >= data.length || isWs(data[end + 2])))) end++
      lx.pos = end + 2
      out.push({ op: 'BI', args: [dict, data.subarray(start, end)] })
      args = []
      continue
    }
    out.push({ op: t.op, args })
    args = []
  }
  return out
}
