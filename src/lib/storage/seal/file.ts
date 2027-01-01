import { bytesOf } from '@/lib/assets/contentHash'
import { decrypt, encrypt, IV_BYTES, placeBytes, randomBytes, SEAL_VERSION, SealError, TAG_BYTES, type Place } from './record'
import type { FileBytes, FileTicket, RangedFile } from '../fileBytes'
import { SEALED_TYPE } from './session'

/**
 * A file, encrypted in pieces, so a range of a long video opens without the rest.
 *
 * ```
 *   header   40 bytes: 'LTCS', version, three zeros, size of the file (8), id (16),
 *            size of a piece (4), length of what follows (4); big-endian
 *   about    { type }, sealed
 *   pieces   1 MB each and a shorter last one, sealed
 * ```
 *
 * Sealed means 12 random bytes, then the ciphertext with its tag. Each part is
 * authenticated with the whole header, where the file is kept and its own number:
 * pieces cannot be swapped, taken from another file or from an earlier version of
 * this one, nor the file cut short. The header is held by `about`, which every
 * file has, an empty one included.
 */

export const PIECE_BYTES = 1024 * 1024
/** How a stored blob says it is sealed, without being read. */
export const SEALED_FILE_TYPE = SEALED_TYPE

const MAGIC = [0x4c, 0x54, 0x43, 0x53] // LTCS
const HEADER_BYTES = 40
const OVERHEAD = IV_BYTES + TAG_BYTES
/** A file no larger than this is read at once: most are pictures and tiles, and three reads cost more than one. */
const READ_AT_ONCE = 2 * PIECE_BYTES
/** How many pieces are open at a time while a whole file is read. */
const AT_ONCE = 8
const ABOUT = -1

function bound(at: Place, header: Uint8Array, part: number): Uint8Array {
  const place = placeBytes('file', at)
  const all = new Uint8Array(header.length + 4 + place.length)
  all.set(header)
  new DataView(all.buffer).setInt32(header.length, part)
  all.set(place, header.length + 4)
  return all
}

async function sealPart(key: CryptoKey, at: Place, header: Uint8Array, part: number, bytes: Uint8Array): Promise<Blob> {
  const iv = randomBytes(IV_BYTES)
  // a blob and not bytes: the browser may put it on the disk while the rest is made
  return new Blob([iv as BlobPart, (await encrypt(key, iv, bytes, bound(at, header, part))) as BlobPart])
}

function openPart(key: CryptoKey, at: Place, header: Uint8Array, part: number, sealed: Uint8Array): Promise<Uint8Array> {
  return decrypt(key, sealed.subarray(0, IV_BYTES), sealed.subarray(IV_BYTES), bound(at, header, part))
}

export async function sealFile(key: CryptoKey, at: Place, file: Blob, pieceBytes = PIECE_BYTES): Promise<Blob> {
  const about = new TextEncoder().encode(JSON.stringify({ type: file.type }))
  const header = new Uint8Array(HEADER_BYTES)
  const view = new DataView(header.buffer)
  header.set(MAGIC)
  header[4] = SEAL_VERSION
  view.setBigUint64(8, BigInt(file.size))
  header.set(randomBytes(16), 16)
  view.setUint32(32, pieceBytes)
  view.setUint32(36, about.length + OVERHEAD)

  const parts: BlobPart[] = [header as BlobPart, await sealPart(key, at, header, ABOUT, about)]
  for (let i = 0; i * pieceBytes < file.size; i++) {
    const piece = await bytesOf(file.slice(i * pieceBytes, (i + 1) * pieceBytes))
    parts.push(await sealPart(key, at, header, i, piece))
  }
  return new Blob(parts, { type: SEALED_FILE_TYPE })
}

export const isSealedFile = (blob: Blob): boolean => blob.type === SEALED_FILE_TYPE

/** How many pieces of a file are kept open: a reader asks for a few kilobytes at a time, one after the other. */
const PIECES_KEPT = 4

/** What a page sent its worker, to be read there (`forWorker`). */
export const fromPage = async (file: Blob | FileTicket): Promise<FileBytes> => (file instanceof Blob ? file : openFile(file.key, file.at, file.sealed))

/** Open a file: what it says of itself is checked here, each piece as it is read. */
export async function openFile(key: CryptoKey, at: Place, sealed: Blob, readAtOnce = READ_AT_ONCE): Promise<RangedFile> {
  if (!isSealedFile(sealed)) throw new SealError('not-sealed')
  const all = sealed.size <= readAtOnce ? await bytesOf(sealed) : null
  const cut = async (from: number, to: number) => all?.subarray(from, to) ?? bytesOf(sealed.slice(from, to))
  const header = await cut(0, HEADER_BYTES)
  if (header.length < HEADER_BYTES || MAGIC.some((byte, i) => header[i] !== byte)) throw new SealError('damaged')
  if (header[4] > SEAL_VERSION) throw new SealError('newer')
  const view = new DataView(header.buffer, header.byteOffset, header.length)
  const size = Number(view.getBigUint64(8))
  const pieceBytes = view.getUint32(32)
  const start = HEADER_BYTES + view.getUint32(36)
  const count = Math.ceil(size / pieceBytes)
  // before anything is read by these numbers: they are not proven until `about` opens
  if (!pieceBytes || !Number.isSafeInteger(size) || sealed.size !== start + size + count * OVERHEAD) throw new SealError('damaged')
  const about = await openPart(key, at, header, ABOUT, await cut(HEADER_BYTES, start))
  const { type } = JSON.parse(new TextDecoder().decode(about)) as { type: string }

  const step = pieceBytes + OVERHEAD
  /** The pieces from `first` up to `last`, that one left out. */
  const pieces = async (first: number, last: number): Promise<Uint8Array[]> => {
    const run = await cut(start + first * step, start + last * step)
    return Promise.all(Array.from({ length: last - first }, (_, i) => openPart(key, at, header, first + i, run.subarray(i * step, (i + 1) * step))))
  }

  /** Those read last, the newest at the end. */
  const recent = new Map<number, Promise<Uint8Array>>()
  const piece = (i: number): Promise<Uint8Array> => {
    const one = recent.get(i) ?? pieces(i, i + 1).then(([bytes]) => bytes)
    recent.delete(i)
    recent.set(i, one)
    if (recent.size > PIECES_KEPT) recent.delete(recent.keys().next().value!)
    // one that did not open is asked for again
    one.catch(() => recent.get(i) === one && recent.delete(i))
    return one
  }

  return {
    size,
    type,
    ticket: { key, at, sealed },
    async read(from, to) {
      const begin = Math.max(0, from)
      const end = Math.min(size, to)
      if (end <= begin) return new Uint8Array(0)
      const first = Math.floor(begin / pieceBytes)
      const out = new Uint8Array(end - begin)
      let filled = 0
      const last = Math.ceil(end / pieceBytes)
      const read = last - first > PIECES_KEPT ? pieces(first, last) : Promise.all(Array.from({ length: last - first }, (_, i) => piece(first + i)))
      for (const [i, bytes] of (await read).entries()) {
        const offset = (first + i) * pieceBytes
        const wanted = bytes.subarray(Math.max(0, begin - offset), Math.min(bytes.length, end - offset))
        out.set(wanted, filled)
        filled += wanted.length
      }
      return out
    },
    async whole() {
      const parts: Blob[] = []
      for (let i = 0; i < count; i += AT_ONCE) parts.push(new Blob((await pieces(i, Math.min(count, i + AT_ONCE))) as BlobPart[]))
      return new Blob(parts, { type })
    },
  }
}
