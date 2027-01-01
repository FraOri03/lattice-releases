import { latin1, PStream, type PDict, type PdfDocument, type PObj } from '../../../services/pdf/pdfReader'

/**
 * PDF functions (26.12), for reading what a PDF's colours and shadings are:
 * sampled (type 0), exponential (2), stitching (3) and PostScript calculator
 * (4) functions — what a Separation's tint transform and a shading's colour
 * ramp are written as.
 */

export type PdfFunction = (input: readonly number[]) => number[]

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v)

async function nums(doc: PdfDocument, v: PObj | undefined): Promise<number[]> {
  return doc.numbers(v)
}

/** A function object — or an array of them, one per output — as a callable; null when it cannot be read. */
export async function readFunction(doc: PdfDocument, raw: PObj | undefined, depth = 0): Promise<PdfFunction | null> {
  if (depth > 8) return null
  const obj = await doc.get(raw)
  if (Array.isArray(obj)) {
    const fns = await Promise.all(obj.map((o) => readFunction(doc, o, depth + 1)))
    if (fns.some((f) => !f)) return null
    return (input) => fns.flatMap((f) => f!(input))
  }
  const dict: PDict | null = obj instanceof PStream ? obj.dict : obj instanceof Map ? obj : null
  if (!dict) return null
  const type = Number(await doc.get(dict.get('FunctionType')))
  const domain = await nums(doc, dict.get('Domain'))
  const range = dict.has('Range') ? await nums(doc, dict.get('Range')) : null
  const clipIn = (input: readonly number[]) => input.map((v, i) => (domain.length > 2 * i + 1 ? clamp(v, domain[2 * i], domain[2 * i + 1]) : v))
  const clipOut = (out: number[]) => (range ? out.map((v, i) => (range.length > 2 * i + 1 ? clamp(v, range[2 * i], range[2 * i + 1]) : v)) : out)
  if (type === 2) {
    const c0 = dict.has('C0') ? await nums(doc, dict.get('C0')) : [0]
    const c1 = dict.has('C1') ? await nums(doc, dict.get('C1')) : [1]
    const n = Number(await doc.get(dict.get('N'))) || 1
    return (input) => {
      const x = clipIn(input)[0] ?? 0
      const t = Math.pow(x, n)
      return clipOut(c0.map((a, i) => a + t * ((c1[i] ?? a) - a)))
    }
  }
  if (type === 3) {
    const fns = await Promise.all(((await doc.get(dict.get('Functions'))) as PObj[] | null ?? []).map((f) => readFunction(doc, f, depth + 1)))
    if (!fns.length || fns.some((f) => !f)) return null
    const bounds = await nums(doc, dict.get('Bounds'))
    const encode = await nums(doc, dict.get('Encode'))
    return (input) => {
      const x = clipIn(input)[0] ?? 0
      let k = 0
      while (k < bounds.length && x >= bounds[k]) k++
      const lo = k === 0 ? domain[0] : bounds[k - 1]
      const hi = k === bounds.length ? domain[1] : bounds[k]
      const e0 = encode[2 * k] ?? 0
      const e1 = encode[2 * k + 1] ?? 1
      const t = hi === lo ? e0 : e0 + ((x - lo) * (e1 - e0)) / (hi - lo)
      return clipOut(fns[k]!([t]))
    }
  }
  if (type === 0 && obj instanceof PStream) {
    const size = await nums(doc, dict.get('Size'))
    const bps = Number(await doc.get(dict.get('BitsPerSample'))) || 8
    const encode = dict.has('Encode') ? await nums(doc, dict.get('Encode')) : size.flatMap((s) => [0, s - 1])
    const decode = dict.has('Decode') ? await nums(doc, dict.get('Decode')) : (range ?? [])
    const data = await doc.decode(obj)
    const outputs = (range?.length ?? 0) / 2
    if (!outputs || !size.length) return null
    const max = Math.pow(2, bps) - 1
    const sample = (index: number, o: number) => {
      const bit = (index * outputs + o) * bps
      let v = 0
      for (let b = 0; b < bps; b++) {
        const byte = data[(bit + b) >> 3] ?? 0
        v = v * 2 + ((byte >> (7 - ((bit + b) & 7))) & 1)
      }
      return v
    }
    return (input) => {
      const x = clipIn(input)
      // the first input interpolated, any others at the nearest sample
      const e = x.map((v, i) => {
        const d0 = domain[2 * i] ?? 0
        const d1 = domain[2 * i + 1] ?? 1
        const t = d1 === d0 ? 0 : (v - d0) / (d1 - d0)
        return clamp((encode[2 * i] ?? 0) + t * ((encode[2 * i + 1] ?? size[i] - 1) - (encode[2 * i] ?? 0)), 0, size[i] - 1)
      })
      let base = 0
      let stride = 1
      for (let i = 1; i < size.length; i++) {
        stride *= size[i - 1]
        base += Math.round(e[i] ?? 0) * stride
      }
      const i0 = Math.floor(e[0])
      const i1 = Math.min(size[0] - 1, i0 + 1)
      const f = e[0] - i0
      const out: number[] = []
      for (let o = 0; o < outputs; o++) {
        const v = sample(base + i0, o) * (1 - f) + sample(base + i1, o) * f
        const lo = decode[2 * o] ?? 0
        const hi = decode[2 * o + 1] ?? 1
        out.push(lo + (v / max) * (hi - lo))
      }
      return clipOut(out)
    }
  }
  if (type === 4 && obj instanceof PStream) {
    const program = parsePostScript(latin1(await doc.decode(obj)))
    if (!program) return null
    return (input) => clipOut(runPostScript(program, clipIn(input)))
  }
  return null
}

type PsToken = number | boolean | string | PsToken[]

function parsePostScript(source: string): PsToken[] | null {
  const tokens = source.replace(/[{}]/g, (m) => ` ${m} `).trim().split(/\s+/).filter(Boolean)
  let i = 0
  const block = (): PsToken[] => {
    const out: PsToken[] = []
    while (i < tokens.length) {
      const t = tokens[i++]
      if (t === '{') out.push(block())
      else if (t === '}') return out
      else if (t === 'true' || t === 'false') out.push(t === 'true')
      else if (/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?$/.test(t)) out.push(Number(t))
      else out.push(t)
    }
    return out
  }
  const all = block()
  const root = all.find((t) => Array.isArray(t))
  return Array.isArray(root) ? root : null
}

/** PostScript's calculator: the operators a type 4 function may use. */
export function runPostScript(program: readonly PsToken[], input: readonly number[]): number[] {
  const stack: (number | boolean | PsToken[])[] = [...input]
  const num = () => Number(stack.pop() ?? 0)
  const run = (proc: readonly PsToken[], depth: number) => {
    if (depth > 64) return
    for (const t of proc) {
      if (typeof t === 'number' || typeof t === 'boolean' || Array.isArray(t)) {
        stack.push(t)
        continue
      }
      switch (t) {
        case 'add': { const b = num(); stack.push(num() + b); break }
        case 'sub': { const b = num(); stack.push(num() - b); break }
        case 'mul': stack.push(num() * num()); break
        case 'div': { const b = num(); stack.push(b === 0 ? 0 : num() / b); break }
        case 'idiv': { const b = Math.trunc(num()); const a = Math.trunc(num()); stack.push(b === 0 ? 0 : Math.trunc(a / b)); break }
        case 'mod': { const b = Math.trunc(num()); const a = Math.trunc(num()); stack.push(b === 0 ? 0 : a % b); break }
        case 'neg': stack.push(-num()); break
        case 'abs': stack.push(Math.abs(num())); break
        case 'ceiling': stack.push(Math.ceil(num())); break
        case 'floor': stack.push(Math.floor(num())); break
        case 'round': stack.push(Math.round(num())); break
        case 'truncate': stack.push(Math.trunc(num())); break
        case 'cvi': stack.push(Math.trunc(num())); break
        case 'cvr': stack.push(num()); break
        case 'sqrt': stack.push(Math.sqrt(Math.max(0, num()))); break
        case 'sin': stack.push(Math.sin((num() * Math.PI) / 180)); break
        case 'cos': stack.push(Math.cos((num() * Math.PI) / 180)); break
        case 'atan': { const den = num(); const n = num(); const a = (Math.atan2(n, den) * 180) / Math.PI; stack.push(a < 0 ? a + 360 : a); break }
        case 'exp': { const e = num(); stack.push(Math.pow(num(), e)); break }
        case 'ln': stack.push(Math.log(num())); break
        case 'log': stack.push(Math.log10(num())); break
        case 'eq': stack.push(stack.pop() === stack.pop()); break
        case 'ne': stack.push(stack.pop() !== stack.pop()); break
        case 'gt': { const b = num(); stack.push(num() > b); break }
        case 'ge': { const b = num(); stack.push(num() >= b); break }
        case 'lt': { const b = num(); stack.push(num() < b); break }
        case 'le': { const b = num(); stack.push(num() <= b); break }
        case 'and': { const b = stack.pop(); const a = stack.pop(); stack.push(typeof a === 'boolean' ? a && !!b : Number(a) & Number(b)); break }
        case 'or': { const b = stack.pop(); const a = stack.pop(); stack.push(typeof a === 'boolean' ? a || !!b : Number(a) | Number(b)); break }
        case 'xor': { const b = stack.pop(); const a = stack.pop(); stack.push(typeof a === 'boolean' ? a !== !!b : Number(a) ^ Number(b)); break }
        case 'not': { const a = stack.pop(); stack.push(typeof a === 'boolean' ? !a : ~Number(a)); break }
        case 'bitshift': { const s = num(); const a = num(); stack.push(s >= 0 ? a << s : a >> -s); break }
        case 'true': stack.push(true); break
        case 'false': stack.push(false); break
        case 'dup': stack.push(stack[stack.length - 1]); break
        case 'pop': stack.pop(); break
        case 'exch': { const b = stack.pop()!; const a = stack.pop()!; stack.push(b, a); break }
        case 'copy': { const n = num(); stack.push(...stack.slice(stack.length - n)); break }
        case 'index': { const n = num(); stack.push(stack[stack.length - 1 - n]); break }
        case 'roll': {
          const j = num()
          const n = num()
          if (n <= 0) break
          const part = stack.splice(stack.length - n, n)
          const shift = ((j % n) + n) % n
          stack.push(...part.slice(n - shift), ...part.slice(0, n - shift))
          break
        }
        case 'if': { const proc = stack.pop() as PsToken[]; if (stack.pop()) run(proc, depth + 1); break }
        case 'ifelse': { const no = stack.pop() as PsToken[]; const yes = stack.pop() as PsToken[]; run(stack.pop() ? yes : no, depth + 1); break }
        default:
          break
      }
    }
  }
  run(program, 0)
  return stack.map((v) => (typeof v === 'boolean' ? (v ? 1 : 0) : Number(v)))
}

