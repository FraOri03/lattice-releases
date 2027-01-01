/**
 * The container of an `.ocs` file (docs/ocs-format.md): a zip, written and read
 * a piece at a time.
 *
 * Not JSZip, which holds the whole archive in memory: a project with a film in it
 * is larger than that. Here the writer hands over pieces as they come, and the
 * reader asks for the ones it needs.
 */

export type Bytes = Uint8Array<ArrayBuffer>

/** Where the archive goes. Called one piece after the other. */
export type Sink = (bytes: Bytes) => Promise<void>

/** Where it comes from, and what is stored in it. */
export interface Source {
  readonly size: number
  read(start: number, end: number): Promise<Bytes>
}

export class DamagedZip extends Error {
  constructor(why: string) {
    super(`not a readable archive: ${why}`)
    this.name = 'DamagedZip'
  }
}

/** Files travel in pieces of this size. */
export const PIECE = 8 * 1024 * 1024
const MAX32 = 0xffffffff
const MAX16 = 0xffff
/** 1 January 1980, midnight: the earliest a zip can say. The day is in the manifest. */
const DAY = 0x21
/** Names are UTF-8. */
const UTF8 = 0x800
const STORED = 0
const DEFLATED = 8

const LOCAL = 0x04034b50
const CENTRAL = 0x02014b50
const END = 0x06054b50
const END64 = 0x06064b50
const LOCATOR64 = 0x07064b50

/* ---------------- CRC-32, eight bytes at a time ---------------- */

const TABLES = (() => {
  const t = new Uint32Array(8 * 256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c
  }
  for (let n = 256; n < t.length; n++) t[n] = (t[n - 256] >>> 8) ^ t[t[n - 256] & 255]
  return t
})()

/** Goes on from `crc`, which is 0 at the start. */
export function crc32(bytes: Uint8Array, crc = 0): number {
  const t = TABLES
  let c = ~crc >>> 0
  let i = 0
  for (const last = bytes.length - 7; i < last; i += 8) {
    c ^= bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)
    c =
      t[1792 + (c & 255)] ^ t[1536 + ((c >>> 8) & 255)] ^ t[1280 + ((c >>> 16) & 255)] ^ t[1024 + (c >>> 24)] ^
      t[768 + bytes[i + 4]] ^ t[512 + bytes[i + 5]] ^ t[256 + bytes[i + 6]] ^ t[bytes[i + 7]]
  }
  for (; i < bytes.length; i++) c = (c >>> 8) ^ t[(c ^ bytes[i]) & 255]
  return ~c >>> 0
}

/* ---------------- records ---------------- */

/** A record laid out as [bytes, value] pairs, little endian, with what follows it. */
function record(fields: readonly (readonly [2 | 4 | 8, number])[], ...tail: Uint8Array[]): Bytes {
  const head = fields.reduce((n, [size]) => n + size, 0)
  const out = new Uint8Array(tail.reduce((n, t) => n + t.length, head))
  const view = new DataView(out.buffer)
  let at = 0
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true)
    else if (size === 4) view.setUint32(at, value, true)
    else view.setBigUint64(at, BigInt(value), true)
    at += size
  }
  for (const t of tail) {
    out.set(t, at)
    at += t.length
  }
  return out
}

interface Entry {
  name: string
  method: number
  crc: number
  /** As it is in the archive. */
  packed: number
  size: number
  offset: number
}

/* ---------------- writing ---------------- */

const through = async (bytes: Bytes, by: CompressionStream | DecompressionStream): Promise<Bytes> =>
  new Uint8Array(await new Response(new Response(bytes).body!.pipeThrough(by)).arrayBuffer())

export class ZipWriter {
  private readonly entries: Entry[] = []
  private offset = 0

  constructor(private readonly sink: Sink) {}

  private async put(bytes: Bytes): Promise<void> {
    await this.sink(bytes)
    this.offset += bytes.length
  }

  private async begin(name: string, method: number, crc: number, packed: number, size: number): Promise<void> {
    const wide = size >= MAX32 || packed >= MAX32
    const nameBytes = new TextEncoder().encode(name)
    const extra = wide ? record([[2, 1], [2, 16], [8, size], [8, packed]]) : new Uint8Array()
    this.entries.push({ name, method, crc, packed, size, offset: this.offset })
    await this.put(
      record(
        [
          [4, LOCAL], [2, wide ? 45 : 20], [2, UTF8], [2, method], [2, 0], [2, DAY],
          [4, crc], [4, wide ? MAX32 : packed], [4, wide ? MAX32 : size], [2, nameBytes.length], [2, extra.length],
        ],
        nameBytes,
        extra,
      ),
    )
  }

  /** Text, compressed when that makes it smaller. */
  async text(name: string, text: string, compress = true): Promise<void> {
    const bytes = new TextEncoder().encode(text)
    const packed = compress ? await through(bytes, new CompressionStream('deflate-raw')) : bytes
    const smaller = packed.length < bytes.length
    await this.begin(name, smaller ? DEFLATED : STORED, crc32(bytes), smaller ? packed.length : bytes.length, bytes.length)
    await this.put(smaller ? packed : bytes)
  }

  /**
   * A file as it is. Read twice when it is more than a piece: its checksum comes
   * before it in the archive, and the other way of writing one is not read by
   * everything that opens a zip.
   */
  async file(name: string, from: Source): Promise<void> {
    const one = from.size <= PIECE ? await from.read(0, from.size) : null
    let crc = one ? crc32(one) : 0
    if (!one) for (let at = 0; at < from.size; at += PIECE) crc = crc32(await from.read(at, Math.min(at + PIECE, from.size)), crc)
    await this.begin(name, STORED, crc, from.size, from.size)
    if (one) return this.put(one)
    for (let at = 0; at < from.size; at += PIECE) await this.put(await from.read(at, Math.min(at + PIECE, from.size)))
  }

  /** The list of what is inside, which is the end of the archive. Returns its size. */
  async close(): Promise<number> {
    const start = this.offset
    const list: Bytes[] = this.entries.map((e) => {
      const name = new TextEncoder().encode(e.name)
      const big = [e.size, e.packed, e.offset].filter((n) => n >= MAX32)
      const extra = big.length ? record([[2, 1], [2, big.length * 8], ...big.map((n) => [8, n] as const)]) : new Uint8Array()
      const short = (n: number) => (n >= MAX32 ? MAX32 : n)
      return record(
        [
          [4, CENTRAL], [2, 45], [2, big.length ? 45 : 20], [2, UTF8], [2, e.method], [2, 0], [2, DAY],
          [4, e.crc], [4, short(e.packed)], [4, short(e.size)], [2, name.length], [2, extra.length],
          [2, 0], [2, 0], [2, 0], [4, 0], [4, short(e.offset)],
        ],
        name,
        extra,
      )
    })
    // one piece for many small ones: a drawing of Forge's can have tens of thousands
    await this.put(joined(list))
    const size = this.offset - start
    const count = this.entries.length
    if (count >= MAX16 || size >= MAX32 || start >= MAX32) {
      const at = this.offset
      await this.put(record([[4, END64], [8, 44], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, size], [8, start]]))
      await this.put(record([[4, LOCATOR64], [4, 0], [8, at], [4, 1]]))
    }
    const n16 = Math.min(count, MAX16)
    await this.put(record([[4, END], [2, 0], [2, 0], [2, n16], [2, n16], [4, Math.min(size, MAX32)], [4, Math.min(start, MAX32)], [2, 0]]))
    return this.offset
  }
}

export function joined(parts: readonly Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

/* ---------------- reading ---------------- */

/** The list at the end is read whole: more than this is no archive of ours. */
const MOST_LIST = 256 * 1024 * 1024

export class ZipReader {
  private constructor(
    private readonly source: Source,
    private readonly entries: ReadonlyMap<string, Entry>,
  ) {}

  static async open(source: Source): Promise<ZipReader> {
    const tailAt = Math.max(0, source.size - 22 - MAX16)
    const tail = await source.read(tailAt, source.size)
    const view = viewOf(tail)
    let end = tail.length - 22
    while (end >= 0 && view.getUint32(end, true) !== END) end--
    if (end < 0) throw new DamagedZip('it has no end')
    let count = view.getUint16(end + 10, true)
    let size = view.getUint32(end + 12, true)
    let start = view.getUint32(end + 16, true)
    if ((count === MAX16 || size === MAX32 || start === MAX32) && end >= 20 && view.getUint32(end - 20, true) === LOCATOR64) {
      const at = Number(view.getBigUint64(end - 12, true))
      if (at + 56 > source.size) throw new DamagedZip('its end points past it')
      const wide = viewOf(await source.read(at, at + 56))
      if (wide.getUint32(0, true) !== END64) throw new DamagedZip('its end points nowhere')
      count = Number(wide.getBigUint64(32, true))
      size = Number(wide.getBigUint64(40, true))
      start = Number(wide.getBigUint64(48, true))
    }
    if (size > MOST_LIST || start + size > source.size) throw new DamagedZip('its list is not inside it')
    const list = await source.read(start, start + size)
    const lv = viewOf(list)
    const entries = new Map<string, Entry>()
    let at = 0
    for (let n = 0; n < count; n++) {
      if (at + 46 > list.length || lv.getUint32(at, true) !== CENTRAL) throw new DamagedZip('its list is cut short')
      const nameLength = lv.getUint16(at + 28, true)
      const extraLength = lv.getUint16(at + 30, true)
      const entry: Entry = {
        name: new TextDecoder().decode(list.subarray(at + 46, at + 46 + nameLength)),
        method: lv.getUint16(at + 10, true),
        crc: lv.getUint32(at + 16, true),
        packed: lv.getUint32(at + 20, true),
        size: lv.getUint32(at + 24, true),
        offset: lv.getUint32(at + 42, true),
      }
      widen(entry, lv, at + 46 + nameLength, extraLength)
      if (entry.offset + entry.packed > start) throw new DamagedZip(`${entry.name} is not inside it`)
      entries.set(entry.name, entry)
      at += 46 + nameLength + extraLength + lv.getUint16(at + 32, true)
    }
    return new ZipReader(source, entries)
  }

  has(name: string): boolean {
    return this.entries.has(name)
  }

  sizeOf(name: string): number {
    return this.entry(name).size
  }

  private entry(name: string): Entry {
    const entry = this.entries.get(name)
    if (!entry) throw new DamagedZip(`${name} is not in it`)
    return entry
  }

  /** Where the bytes of an entry begin: its own head says how long it is. */
  private async begins(entry: Entry): Promise<number> {
    const head = viewOf(await this.source.read(entry.offset, entry.offset + 30))
    if (head.byteLength < 30 || head.getUint32(0, true) !== LOCAL) throw new DamagedZip(`${entry.name} is not where its list says`)
    return entry.offset + 30 + head.getUint16(26, true) + head.getUint16(28, true)
  }

  /** A text, up to `most` bytes of it: what it says of its own size is not taken on trust. */
  async text(name: string, most: number): Promise<string> {
    const entry = this.entry(name)
    if (entry.size > most) throw new DamagedZip(`${name} is larger than it can be`)
    const at = await this.begins(entry)
    const packed = await this.source.read(at, at + entry.packed)
    const bytes = entry.method === STORED ? packed : await inflate(packed, entry)
    if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) throw new DamagedZip(`${name} is damaged`)
    return new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
  }

  /** A file, its pieces kept by the browser as it likes (on the disk, when they are many). */
  async file(name: string, type: string): Promise<Blob> {
    const entry = this.entry(name)
    const at = await this.begins(entry)
    if (entry.method !== STORED) {
      // not written by Lattice, which stores them; another program may have packed it again
      const bytes = await inflate(await this.source.read(at, at + entry.packed), entry)
      if (bytes.length !== entry.size || crc32(bytes) !== entry.crc) throw new DamagedZip(`${name} is damaged`)
      return new Blob([bytes], { type })
    }
    let crc = 0
    const parts: Blob[] = []
    for (let from = 0; from < entry.size; from += PIECE) {
      const to = Math.min(from + PIECE, entry.size)
      const piece = await this.source.read(at + from, at + to)
      if (piece.length !== to - from) throw new DamagedZip(`${name} is cut short`)
      crc = crc32(piece, crc)
      parts.push(new Blob([piece]))
    }
    if (crc !== entry.crc) throw new DamagedZip(`${name} is damaged`)
    return new Blob(parts, { type })
  }
}

const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength)

/** The sizes that did not fit, which are in the field after the name. */
function widen(entry: Entry, view: DataView, from: number, length: number): void {
  for (let at = from; at + 4 <= from + length; at += 4 + view.getUint16(at + 2, true)) {
    if (view.getUint16(at, true) !== 1) continue
    let next = at + 4
    for (const field of ['size', 'packed', 'offset'] as const) {
      if (entry[field] !== MAX32) continue
      if (next + 8 > from + length) throw new DamagedZip(`${entry.name} has no size`)
      entry[field] = Number(view.getBigUint64(next, true))
      next += 8
    }
  }
}

/** Unpacked, and stopped as soon as it is more than it said: a small entry can unpack into gigabytes. */
async function inflate(packed: Bytes, entry: Entry): Promise<Bytes> {
  if (entry.method !== DEFLATED) throw new DamagedZip(`${entry.name} is packed in a way this does not read`)
  const reader = new Response(packed).body!.pipeThrough(new DecompressionStream('deflate-raw')).getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read().catch(() => {
      throw new DamagedZip(`${entry.name} does not unpack`)
    })
    if (done) break
    size += value.length
    if (size > entry.size) {
      void reader.cancel().catch(() => {})
      throw new DamagedZip(`${entry.name} is larger than it says`)
    }
    parts.push(value)
  }
  return joined(parts)
}
