import { cutOf, type FileBytes } from '@/lib/storage/fileBytes'
import { sniffImageType } from '../../../services/images'
import type { MediaFile } from '../model/types'
import { ProbeError } from './probe'

/**
 * Numbered pictures as a film (30.12): `shot_0001.png`, `shot_0002.png`… — what a
 * 3D program or a compositor renders to.
 *
 * They are kept as one file, one after another behind a list of where each
 * begins, so that they are one thing to have, to move and to find again. Not a
 * byte of them is changed: no compression is added, and what is see-through
 * stays so. A frame is found by its number and decoded by itself, which makes
 * going backwards as quick as forwards.
 */

export const STILLS_TYPE = 'application/x-lattice-stills'
const MAGIC = 'LATTICE STILLS 1\n'
/** Fewer than this are pictures, and not a film. */
export const LEAST_STILLS = 2

export const isStills = (file: Pick<MediaFile, 'mimeType'>): boolean => file.mimeType === STILLS_TYPE

interface Listing {
  type: string
  width: number
  height: number
  rate: { num: number; den: number }
  /** How long each is, in bytes. */
  sizes: number[]
}

export interface Numbered {
  /** The name without its number: `shot_.png` is called `shot`. */
  name: string
  files: File[]
  /** Numbers there is no picture for, between the first and the last. */
  missing: number[]
}

const NUMBER = /^(.*?)(\d+)(\.[a-z0-9]+)$/i

/** The number in a file's name. */
export const numberOf = (name: string): number => Number(NUMBER.exec(name)?.[2] ?? 0)

/** The files that count up together, the longest run of one name first. Those with no number, or alone, are left out. */
export function numberedRuns(files: readonly File[]): Numbered[] {
  const runs = new Map<string, { stem: string; at: Map<number, File> }>()
  for (const f of files) {
    const m = NUMBER.exec(f.name)
    if (!m) continue
    const key = `${m[1]}\n${m[3].toLowerCase()}`
    const run = runs.get(key) ?? { stem: m[1], at: new Map<number, File>() }
    run.at.set(Number(m[2]), f)
    runs.set(key, run)
  }
  return [...runs.values()]
    .filter((r) => r.at.size >= LEAST_STILLS)
    .map(({ stem, at }) => {
      const numbers = [...at.keys()].sort((a, b) => a - b)
      const missing: number[] = []
      for (let n = numbers[0]; n < numbers[numbers.length - 1] && missing.length < 100_000; n++) if (!at.has(n)) missing.push(n)
      return { name: stem.replace(/[\s._-]+$/, '') || numbers.join('-').slice(0, 20), files: numbers.map((n) => at.get(n)!), missing }
    })
    .sort((a, b) => b.files.length - a.files.length)
}

/** One file of them, in the order given. Every one has to be a picture of the size of the first. */
export async function packStills(files: readonly File[], rate: { num: number; den: number }, name: string): Promise<File> {
  const type = sniffImageType(new Uint8Array(await files[0].slice(0, 32).arrayBuffer()))
  if (!type) throw new ProbeError('format', files[0].name)
  const first = await createImageBitmap(files[0]).catch(() => null)
  if (!first) throw new ProbeError('codec', files[0].name)
  const listing: Listing = { type, width: first.width, height: first.height, rate, sizes: files.map((f) => f.size) }
  first.close()
  for (const f of files) if (sniffImageType(new Uint8Array(await f.slice(0, 32).arrayBuffer())) !== type) throw new ProbeError('format', f.name)
  return new File([MAGIC, JSON.stringify(listing), '\n', ...files], name, { type: STILLS_TYPE })
}

export class StillsFile {
  private constructor(
    private readonly blob: FileBytes,
    readonly listing: Listing,
    private readonly starts: readonly number[],
  ) {}

  /** Null for a file that is not one. */
  static async open(blob: FileBytes): Promise<StillsFile | null> {
    if ((await (await cutOf(blob, 0, MAGIC.length)).text()) !== MAGIC) return null
    // the list is a line: read on until it ends
    let head = ''
    for (let size = 64 * 1024; ; size *= 4) {
      head = await (await cutOf(blob, MAGIC.length, MAGIC.length + size)).text()
      const end = head.indexOf('\n')
      if (end >= 0) {
        head = head.slice(0, end)
        break
      }
      if (MAGIC.length + size >= blob.size) throw new ProbeError('format')
    }
    const listing = JSON.parse(head) as Listing
    let at = MAGIC.length + head.length + 1
    const starts = listing.sizes.map((n) => (at += n) - n)
    if (at !== blob.size) throw new ProbeError('format')
    return new StillsFile(blob, listing, starts)
  }

  get count(): number {
    return this.starts.length
  }

  /** The one shown at a moment: past the last, the last. */
  indexAt(seconds: number): number {
    const { num, den } = this.listing.rate
    return Math.max(0, Math.min(this.count - 1, Math.floor((seconds * num) / den + 1e-6)))
  }

  /** A picture as it came. */
  picture(i: number): Promise<Blob> {
    return cutOf(this.blob, this.starts[i], this.starts[i] + this.listing.sizes[i], this.listing.type)
  }

  /** A picture drawn at a size, on a canvas of its own. */
  async draw(i: number, size: { width: number; height: number }): Promise<OffscreenCanvas | null> {
    const bitmap = await this.picture(i).then((one) => createImageBitmap(one)).catch(() => null)
    if (!bitmap) return null
    const canvas = new OffscreenCanvas(size.width, size.height)
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, size.width, size.height)
    bitmap.close()
    return canvas
  }
}

/** What a file of pictures is, as any film's is said. */
export function describeStills({ listing, count }: StillsFile, bytes: number): Omit<MediaFile, 'hash'> {
  const { type, width, height, rate } = listing
  return {
    mimeType: STILLS_TYPE,
    bytes,
    format: `${type.replace('image/', '').toUpperCase()} × ${count}`,
    durationUs: Math.round((count * rate.den * 1e6) / rate.num),
    video: { codec: null, width, height, pixelAspect: 1, rate, rotation: 0, primaries: null, hdr: false },
    audio: null,
  }
}
