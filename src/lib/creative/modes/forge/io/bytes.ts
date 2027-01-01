/**
 * Reading binary image formats (28.12): bounds-checked reads in either byte
 * order, so a truncated or damaged file is a `Truncated` error with a place,
 * never an out-of-range read that returns `undefined` and draws garbage.
 */

export class Truncated extends Error {
  constructor(readonly at: number) {
    super(`the file ends early (at byte ${at})`)
    this.name = 'Truncated'
  }
}

export class ByteReader {
  readonly view: DataView

  constructor(
    readonly bytes: Uint8Array,
    public little = false,
  ) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  }

  get length(): number {
    return this.bytes.length
  }

  need(at: number, n: number): void {
    if (!(at >= 0) || at + n > this.bytes.length) throw new Truncated(at)
  }

  u8(at: number): number {
    this.need(at, 1)
    return this.bytes[at]
  }

  u16(at: number): number {
    this.need(at, 2)
    return this.view.getUint16(at, this.little)
  }

  i16(at: number): number {
    this.need(at, 2)
    return this.view.getInt16(at, this.little)
  }

  u32(at: number): number {
    this.need(at, 4)
    return this.view.getUint32(at, this.little)
  }

  i32(at: number): number {
    this.need(at, 4)
    return this.view.getInt32(at, this.little)
  }

  /** A big-endian 64-bit length, as PSB and ISOBMFF write them; past 2^53 is damage, not a file. */
  u64(at: number): number {
    const hi = this.u32(at)
    const lo = this.u32(at + 4)
    const v = this.little ? lo * 2 ** 32 + hi : hi * 2 ** 32 + lo
    if (!Number.isSafeInteger(v)) throw new Truncated(at)
    return v
  }

  f32(at: number): number {
    this.need(at, 4)
    return this.view.getFloat32(at, this.little)
  }

  f64(at: number): number {
    this.need(at, 8)
    return this.view.getFloat64(at, this.little)
  }

  slice(at: number, n: number): Uint8Array {
    this.need(at, n)
    return this.bytes.subarray(at, at + n)
  }

  /** `n` bytes as Latin-1 text. */
  ascii(at: number, n: number): string {
    return latin1(this.slice(at, n))
  }
}

export function latin1(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 4096) s += String.fromCharCode(...bytes.subarray(i, i + 4096))
  return s
}

/** Does `bytes` hold `sig` at `at`? A string is compared as Latin-1. */
export function hasAt(bytes: Uint8Array, at: number, sig: string | readonly number[]): boolean {
  const n = sig.length
  if (at < 0 || at + n > bytes.length) return false
  for (let i = 0; i < n; i++) {
    const c = typeof sig === 'string' ? sig.charCodeAt(i) : sig[i]
    if (bytes[at + i] !== c) return false
  }
  return true
}

/** The first index of `pattern` in `bytes` at or after `from`, or −1. */
export function indexOf(bytes: Uint8Array, pattern: readonly number[], from = 0): number {
  const first = pattern[0]
  const n = pattern.length
  for (let i = bytes.indexOf(first, from); i >= 0 && i + n <= bytes.length; i = bytes.indexOf(first, i + 1)) {
    let ok = true
    for (let k = 1; k < n; k++) {
      if (bytes[i + k] !== pattern[k]) {
        ok = false
        break
      }
    }
    if (ok) return i
  }
  return -1
}

export function concat(parts: readonly Uint8Array[]): Uint8Array {
  let n = 0
  for (const p of parts) n += p.length
  const out = new Uint8Array(n)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/** Text as UTF-8, falling back to Latin-1 for bytes that are not UTF-8 (old EXIF writers). */
export function text(bytes: Uint8Array): string {
  let end = bytes.length
  while (end > 0 && (bytes[end - 1] === 0 || bytes[end - 1] === 32)) end--
  const body = bytes.subarray(0, end)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body)
  } catch {
    return latin1(body)
  }
}

export function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

export function fromBase64(b64: string): Uint8Array | null {
  try {
    const s = atob(b64)
    const out = new Uint8Array(s.length)
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i)
    return out
  } catch {
    return null
  }
}
