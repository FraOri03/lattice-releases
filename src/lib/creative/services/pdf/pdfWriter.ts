/**
 * A PDF writer for artwork (26.12) — one implementation for the suite: a
 * drawing's export, and a layout's (29.13) with its own profile.
 *
 * `jspdf` is already a dependency, and was assessed first (#156 asks): it is a
 * document generator — text, simple shapes, RGB — with no Separation colour
 * spaces, no output intents, no overprint graphics states and no PDF/X
 * structure, and adding them means writing PDF objects around it anyway. So
 * this writes PDF directly: the object model is small, and print-grade output
 * is exactly the objects jspdf does not make.
 *
 * What it writes: objects, compressed streams (Flate, through the platform's
 * `CompressionStream`), a cross-reference table, pages with media, trim and
 * bleed boxes, content streams built operator by operator, resources (colour
 * spaces, graphics states, shadings, patterns, images, fonts), an output
 * intent carrying its ICC profile, and the Info and XMP metadata PDF/X-4
 * names. What a content stream draws is the caller's.
 */

export class PdfName {
  constructor(readonly name: string) {}
}

export class PdfRef {
  constructor(readonly id: number) {}
}

/** A string written as hex — bytes, or text in UTF-16BE. */
export class PdfHex {
  constructor(readonly bytes: Uint8Array) {}
}

/** Already-serialised PDF syntax, for the rare value nothing else expresses. */
export class PdfRaw {
  constructor(readonly text: string) {}
}

export type PdfValue = number | string | boolean | null | PdfName | PdfRef | PdfHex | PdfRaw | PdfValue[] | { [key: string]: PdfValue | undefined }

export const name = (n: string) => new PdfName(n)
export const ref = (id: number) => new PdfRef(id)
export const raw = (t: string) => new PdfRaw(t)

/** A number as PDF writes it: no exponent, at most five decimals, no trailing zeros. */
export function num(v: number): string {
  if (!Number.isFinite(v)) return '0'
  const r = Math.round(v * 100000) / 100000
  if (Object.is(r, -0) || r === 0) return '0'
  let s = r.toFixed(5)
  s = s.replace(/0+$/, '').replace(/\.$/, '')
  return s
}

function escapeName(n: string): string {
  let out = ''
  for (const ch of n) {
    const c = ch.codePointAt(0)!
    if (c < 33 || c > 126 || '#()<>[]{}/%'.includes(ch)) {
      const bytes = new TextEncoder().encode(ch)
      for (const b of bytes) out += `#${b.toString(16).padStart(2, '0').toUpperCase()}`
    } else out += ch
  }
  return out
}

function escapeString(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)').replace(/\r/g, '\\r').replace(/\n/g, '\\n')
}

/** Text as a PDF text string: plain ASCII as a literal, anything else UTF-16BE with its byte-order mark. */
export function text(s: string): PdfValue {
  if (/^[\x20-\x7e]*$/.test(s)) return s
  const bytes: number[] = [0xfe, 0xff]
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    bytes.push(c >> 8, c & 0xff)
  }
  return new PdfHex(new Uint8Array(bytes))
}

export function serialize(v: PdfValue | undefined): string {
  if (v === undefined || v === null) return 'null'
  if (typeof v === 'number') return num(v)
  if (typeof v === 'boolean') return v ? 'true' : 'false'
  if (typeof v === 'string') return `(${escapeString(v)})`
  if (v instanceof PdfName) return `/${escapeName(v.name)}`
  if (v instanceof PdfRef) return `${v.id} 0 R`
  if (v instanceof PdfRaw) return v.text
  if (v instanceof PdfHex) return `<${[...v.bytes].map((b) => b.toString(16).padStart(2, '0')).join('')}>`
  if (Array.isArray(v)) return `[${v.map(serialize).join(' ')}]`
  const parts: string[] = []
  for (const [k, val] of Object.entries(v)) if (val !== undefined) parts.push(`/${escapeName(k)} ${serialize(val)}`)
  return `<<${parts.join(' ')}>>`
}

const encoder = new TextEncoder()

/** Run bytes through a transform stream and collect what comes out — streams only, nothing a test environment swaps out. */
async function through(data: Uint8Array, transform: TransformStream<Uint8Array, Uint8Array>): Promise<Uint8Array> {
  const source = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(data)
      controller.close()
    },
  })
  const reader = source.pipeThrough(transform).getReader()
  const chunks: Uint8Array[] = []
  let length = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    length += value.length
  }
  const out = new Uint8Array(length)
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}

/** Bytes, Flate-compressed in zlib form, as PDF's FlateDecode and PNG read them. */
export async function deflate(data: Uint8Array): Promise<Uint8Array> {
  if (typeof CompressionStream === 'undefined') throw new Error('this environment cannot compress')
  return through(data, new CompressionStream('deflate') as unknown as TransformStream<Uint8Array, Uint8Array>)
}

/** Inflate zlib-form Flate data — for reading PDFs and PNGs back. */
export async function inflate(data: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') throw new Error('this environment cannot decompress')
  return through(data, new DecompressionStream('deflate') as unknown as TransformStream<Uint8Array, Uint8Array>)
}

interface PendingObject {
  dict?: { [key: string]: PdfValue | undefined }
  value?: PdfValue
  stream?: Uint8Array
  compress?: boolean
}

export class PdfWriter {
  private readonly objects: (PendingObject | null)[] = []

  /** Reserve an object number to refer to before the object is known. */
  reserve(): number {
    this.objects.push(null)
    return this.objects.length
  }

  /** Add (or fill a reserved) object. */
  add(value: PdfValue, id?: number): number {
    const at = id ?? this.reserve()
    this.objects[at - 1] = { value }
    return at
  }

  /** A stream object: its dictionary and data, compressed unless told not to. */
  stream(dict: { [key: string]: PdfValue | undefined }, data: Uint8Array | string, options: { compress?: boolean; id?: number } = {}): number {
    const at = options.id ?? this.reserve()
    this.objects[at - 1] = { dict, stream: typeof data === 'string' ? encoder.encode(data) : data, compress: options.compress !== false }
    return at
  }

  /** The finished file. `catalog` and `info` are object numbers already added. */
  async finish(catalog: number, info: number | null, version = '1.6'): Promise<Uint8Array> {
    const chunks: Uint8Array[] = []
    let length = 0
    const push = (b: Uint8Array | string) => {
      const bytes = typeof b === 'string' ? encoder.encode(b) : b
      chunks.push(bytes)
      length += bytes.length
    }
    // the binary comment marks the file as binary to every transfer that cares
    push(`%PDF-${version}\n%`)
    push(new Uint8Array([0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
    const offsets: number[] = []
    for (let i = 0; i < this.objects.length; i++) {
      const o = this.objects[i]
      offsets.push(length)
      push(`${i + 1} 0 obj\n`)
      if (!o) push('null')
      else if (o.stream) {
        const data = o.compress ? await deflate(o.stream) : o.stream
        const dict = { ...o.dict, Length: data.length, ...(o.compress ? { Filter: name('FlateDecode') } : {}) }
        push(`${serialize(dict)}\nstream\n`)
        push(data)
        push('\nendstream')
      } else push(serialize(o.value))
      push('\nendobj\n')
    }
    const xref = length
    push(`xref\n0 ${this.objects.length + 1}\n0000000000 65535 f \n`)
    for (const off of offsets) push(`${String(off).padStart(10, '0')} 00000 n \n`)
    const id = new PdfHex(randomId())
    push(`trailer\n${serialize({ Size: this.objects.length + 1, Root: ref(catalog), ...(info ? { Info: ref(info) } : {}), ID: [id, id] })}\nstartxref\n${xref}\n%%EOF\n`)
    const out = new Uint8Array(length)
    let at = 0
    for (const c of chunks) {
      out.set(c, at)
      at += c.length
    }
    return out
  }
}

function randomId(): Uint8Array {
  const b = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b)
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256)
  return b
}

/** A PDF date: `D:YYYYMMDDHHmmSSZ`. */
export function pdfDate(d: Date): string {
  const p = (n: number, w = 2) => String(n).padStart(w, '0')
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
}

/* ------------------------------------------------------------------ */
/* Content streams                                                     */
/* ------------------------------------------------------------------ */

/** A content stream, built operator by operator. */
export class PdfContent {
  private readonly ops: string[] = []

  op(operands: (number | string)[], operator: string): this {
    this.ops.push(operands.length ? `${operands.map((o) => (typeof o === 'number' ? num(o) : o)).join(' ')} ${operator}` : operator)
    return this
  }

  save() {
    return this.op([], 'q')
  }
  restore() {
    return this.op([], 'Q')
  }
  transform(m: readonly number[]) {
    return this.op([m[0], m[1], m[2], m[3], m[4], m[5]], 'cm')
  }
  moveTo(x: number, y: number) {
    return this.op([x, y], 'm')
  }
  lineTo(x: number, y: number) {
    return this.op([x, y], 'l')
  }
  curveTo(x1: number, y1: number, x2: number, y2: number, x: number, y: number) {
    return this.op([x1, y1, x2, y2, x, y], 'c')
  }
  close() {
    return this.op([], 'h')
  }
  rect(x: number, y: number, w: number, h: number) {
    return this.op([x, y, w, h], 're')
  }
  fill(rule: 'nonzero' | 'evenodd') {
    return this.op([], rule === 'evenodd' ? 'f*' : 'f')
  }
  strokePath() {
    return this.op([], 'S')
  }
  endPath() {
    return this.op([], 'n')
  }
  clip(rule: 'nonzero' | 'evenodd') {
    return this.op([], rule === 'evenodd' ? 'W*' : 'W').op([], 'n')
  }
  lineWidth(w: number) {
    return this.op([w], 'w')
  }
  lineCap(c: 0 | 1 | 2) {
    return this.op([c], 'J')
  }
  lineJoin(j: 0 | 1 | 2) {
    return this.op([j], 'j')
  }
  miterLimit(m: number) {
    return this.op([m], 'M')
  }
  dash(array: readonly number[], phase: number) {
    return this.op([`[${array.map(num).join(' ')}]`, phase], 'd')
  }
  fillGray(g: number) {
    return this.op([g], 'g')
  }
  strokeGray(g: number) {
    return this.op([g], 'G')
  }
  fillRgb(r: number, g: number, b: number) {
    return this.op([r, g, b], 'rg')
  }
  strokeRgb(r: number, g: number, b: number) {
    return this.op([r, g, b], 'RG')
  }
  fillCmyk(c: number, m: number, y: number, k: number) {
    return this.op([c, m, y, k], 'k')
  }
  strokeCmyk(c: number, m: number, y: number, k: number) {
    return this.op([c, m, y, k], 'K')
  }
  /** A colour in a named colour space resource — a Separation's tint. */
  fillSpace(space: string, values: readonly number[]) {
    return this.op([`/${escapeName(space)}`], 'cs').op([...values], 'scn')
  }
  strokeSpace(space: string, values: readonly number[]) {
    return this.op([`/${escapeName(space)}`], 'CS').op([...values], 'SCN')
  }
  fillPattern(pattern: string) {
    return this.op(['/Pattern'], 'cs').op([`/${escapeName(pattern)}`], 'scn')
  }
  strokePattern(pattern: string) {
    return this.op(['/Pattern'], 'CS').op([`/${escapeName(pattern)}`], 'SCN')
  }
  graphicsState(gs: string) {
    return this.op([`/${escapeName(gs)}`], 'gs')
  }
  shading(sh: string) {
    return this.op([`/${escapeName(sh)}`], 'sh')
  }
  xobject(x: string) {
    return this.op([`/${escapeName(x)}`], 'Do')
  }
  beginText() {
    return this.op([], 'BT')
  }
  endText() {
    return this.op([], 'ET')
  }
  font(f: string, size: number) {
    return this.op([`/${escapeName(f)}`, size], 'Tf')
  }
  textMatrix(m: readonly number[]) {
    return this.op([m[0], m[1], m[2], m[3], m[4], m[5]], 'Tm')
  }
  /** Glyphs by two-byte code (Identity-H): the CIDs as hex. */
  showGlyphs(cids: readonly number[]) {
    return this.op([`<${cids.map((c) => c.toString(16).padStart(4, '0')).join('')}>`], 'Tj')
  }

  toString(): string {
    return this.ops.join('\n')
  }
}
