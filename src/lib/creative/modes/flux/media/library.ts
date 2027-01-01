import { openFrom, type FileBytes } from '@/lib/storage/fileBytes'
import { storage as defaultStorage, type StorageProvider } from '@/lib/storage/StorageProvider'
import { AUTO_CONVERT_MAX_BYTES } from '@/lib/video/videoConversion'
import type { MediaFile, MediaKind } from '../model/types'
import { hashFile } from './hash'
import { canHaveProxy, isLarge, makeStrip, stripShape, type Strip } from './derived'
import { proxyBytes } from './proxySize'
import type { Peaks } from './heights'
import { posterOf } from './look'
import { peaksApart } from './peaksClient'
import { probe as defaultProbe, ProbeError, type Unreadable } from './probe'
import { fluxWork, type BackgroundWork } from './work'

/**
 * The files of the projects (30.1), on this device: kept once by what is in
 * them, whatever they are called and however many projects use them.
 *
 * A file is never changed, and never in a project: a project says which it needs,
 * and this says whether it is here. When it is not, the project is still whole;
 * the file is offline until it is found again (`relink`).
 */

/** What reading a film and hearing it take of the library: the files. */
export type MediaFiles = Pick<MediaLibrary, 'file'>
/** And what a monitor takes, which may show a film by its proxy. */
export type MonitorFiles = MediaFiles & Partial<Pick<MediaLibrary, 'light'>>

/** Bytes this device keeps for the films: the files themselves, and what was made of them. */
export interface Kept {
  files: number
  proxies: number
  looks: number
}

export type MediaStatus = 'asking' | 'here' | 'missing'

export const blobIdOf = (hash: string): string => `media-${hash}`
/** Made of a file, and made again when it is thrown away. */
type Made = 'poster' | 'peaks' | 'strip' | 'proxy'
const lookId = (hash: string, what: Made) => `media-${what}-${hash}`

/** Why a file did not come in. */
export type ImportFailure = Unreadable | 'quota' | 'too-large' | 'conversion'

export class ImportError extends Error {
  constructor(
    readonly reason: ImportFailure,
    readonly detail = '',
  ) {
    super(reason)
    this.name = 'ImportError'
  }
}

export interface Imported {
  kind: MediaKind
  file: MediaFile
}

/** Turns a file no browser reads into one it does; the one the rest of the app converts with. */
export type Converter = (file: File, onProgress: (part: number) => void) => Promise<Blob>

const convert: Converter = async (file, onProgress) => {
  const { videoConversionClient } = await import('@/lib/video/VideoConversionClient')
  return (await videoConversionClient.convert(file, { onProgress })).output
}

/** Room left beside a file being kept, so that the projects can still be saved. */
const SPARE_BYTES = 64 * 1024 * 1024

export class MediaLibrary {
  private readonly states = new Map<string, MediaStatus>()
  private readonly files = new Map<string, FileBytes>()
  private readonly posters = new Map<string, string | null>()
  private readonly peaks = new Map<string, Peaks | null>()
  private readonly strips = new Map<string, Strip | null>()
  private readonly proxies = new Map<string, FileBytes>()
  /** Whether monitors show films by their proxies. */
  private lighter = true
  private readonly listeners = new Set<() => void>()
  private told: ReturnType<typeof setTimeout> | null = null
  private looks: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly storage: StorageProvider = defaultStorage,
    private readonly probe: (file: Blob) => ReturnType<typeof defaultProbe> = defaultProbe,
    private readonly convert_: Converter = convert,
    readonly work: BackgroundWork = fluxWork,
  ) {}

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => void this.listeners.delete(fn)
  }

  private changed(): void {
    // a project asks for many files at once: whoever shows them is told once
    this.told ??= setTimeout(() => {
      this.told = null
      for (const fn of [...this.listeners]) fn()
    }, 0)
  }

  status(hash: string): MediaStatus {
    return this.states.get(hash) ?? 'asking'
  }

  /** Find out which of these are here. */
  look(hashes: Iterable<string>): void {
    for (const hash of new Set(hashes)) {
      if (this.states.has(hash)) continue
      this.states.set(hash, 'asking')
      void openFrom(this.storage, blobIdOf(hash))
        .catch(() => undefined)
        .then((blob) => {
          // taken in while it was looked for: it is here, whatever was found before that
          if (this.states.get(hash) !== 'asking') return
          if (blob) this.files.set(hash, blob)
          this.states.set(hash, blob ? 'here' : 'missing')
          this.changed()
          return blob ? openFrom(this.storage, lookId(hash, 'proxy')) : undefined
        })
        .then((proxy) => {
          if (!proxy || this.proxies.has(hash)) return
          this.proxies.set(hash, proxy)
          this.changed()
        })
        .catch(() => undefined)
    }
  }

  /** The file, when it is here. */
  file(hash: string): FileBytes | null {
    return this.files.get(hash) ?? null
  }

  /**
   * Take a file in: read what it is, convert it when no browser reads it and it is
   * not too large, and keep it. One that is here already is not kept twice.
   */
  async take(file: File, onProgress: (part: number) => void = () => undefined, signal?: AbortSignal): Promise<Imported> {
    let kept: Blob = file
    let probed: Awaited<ReturnType<typeof defaultProbe>>
    let converted = false
    try {
      probed = await this.probe(file)
    } catch (e) {
      if (!(e instanceof ProbeError)) throw e
      if (e.reason === 'empty' || !/^(video|audio)\//.test(file.type) && !/\.(mov|avi|wmv|mkv|flv|mpe?g|m2ts?|mts|mxf|vob|ogv|3gp|webm|mp4|m4v)$/i.test(file.name)) throw new ImportError(e.reason, e.detail)
      if (file.size > AUTO_CONVERT_MAX_BYTES) throw new ImportError('too-large', e.detail)
      try {
        kept = await this.convert_(file, (p) => onProgress(p * 0.9))
        converted = true
        probed = await this.probe(kept)
      } catch {
        signal?.throwIfAborted()
        throw new ImportError('conversion', e.detail)
      }
    }
    signal?.throwIfAborted()
    const hash = await hashFile(kept, (p) => onProgress(converted ? 0.9 + p * 0.1 : p), signal)
    await this.keep(hash, kept)
    return { kind: probed.kind, file: { hash, ...probed.file, ...(converted ? { converted: true as const } : {}) } }
  }

  /** Keep the bytes of a file already known by its hash. */
  async keep(hash: string, blob: Blob): Promise<void> {
    if (this.states.get(hash) === 'here') return
    const room = await globalThis.navigator?.storage?.estimate?.().catch(() => null)
    if (room?.quota && blob.size + SPARE_BYTES > room.quota - (room.usage ?? 0)) throw new ImportError('quota')
    try {
      await this.storage.putBlob(blobIdOf(hash), blob)
    } catch (e) {
      if ((e as { name?: string })?.name === 'QuotaExceededError') throw new ImportError('quota')
      throw e
    }
    // the stored one: the file it came from may be moved or changed while this is open
    this.files.set(hash, (await openFrom(this.storage, blobIdOf(hash))) ?? blob)
    this.states.set(hash, 'here')
    this.changed()
  }

  /** One picture of a file, as an address an image shows; null until it is made, and when it has none. */
  poster(file: MediaFile): string | null {
    const have = this.posters.get(file.hash)
    if (have !== undefined || !file.video || this.status(file.hash) !== 'here') return have ?? null
    this.posters.set(file.hash, null)
    this.later(async () => {
      const blob = await this.made(file.hash, 'poster', () => posterOf(this.files.get(file.hash)!, file))
      if (blob) this.posters.set(file.hash, URL.createObjectURL(blob))
    })
    return null
  }

  /** How loud a file is over its length; null until it is known. */
  loudness(file: MediaFile): Peaks | null {
    const have = this.peaks.get(file.hash)
    if (have !== undefined || !file.audio || this.status(file.hash) !== 'here') return have ?? null
    this.peaks.set(file.hash, null)
    this.later(async () => {
      const blob = await this.made(file.hash, 'peaks', async () => new Blob([(await peaksApart(this.files.get(file.hash)!, file)) as BlobPart]))
      if (blob) this.peaks.set(file.hash, new Uint8Array(await blob.arrayBuffer()))
    })
    return null
  }

  /** Pictures along a film, for the timeline; null until they are made. */
  strip(file: MediaFile, name = ''): Strip | null {
    const have = this.strips.get(file.hash)
    const shape = stripShape(file)
    if (have !== undefined || !shape || this.status(file.hash) !== 'here') return have ?? null
    this.strips.set(file.hash, null)
    const shown = async (blob: Blob | null | undefined) => {
      if (!blob) return
      this.strips.set(file.hash, { ...shape, picture: await createImageBitmap(blob) })
      this.changed()
    }
    void this.storage
      .getBlob(lookId(file.hash, 'strip'))
      .catch(() => undefined)
      .then(async (kept) => {
        if (kept) return shown(kept)
        await this.work.add({ key: `strip-${file.hash}`, kind: 'strip', name, quiet: true }, async (c) => shown(await this.made(file.hash, 'strip', () => makeStrip(this.files.get(file.hash)!, file, c))))
      })
      .catch(() => undefined)
    return null
  }

  /* --------------------------------- proxies --------------------------------- */

  /** The proxy of a film in the place of it, for a picture shown at a part of its size: null where the film itself is to be read. */
  light(file: MediaFile, part: number): FileBytes | null {
    return this.lighter && part < 1 ? (this.proxies.get(file.hash) ?? null) : null
  }
  useProxies(on: boolean): void {
    if (on === this.lighter) return
    this.lighter = on
    this.changed()
  }
  proxyOf(hash: string): FileBytes | null {
    return this.proxies.get(hash) ?? null
  }

  /** Have a proxy made of a film, in the background. Resolves to whether there is one. */
  async makeProxy(file: MediaFile, name: string): Promise<boolean> {
    const { hash } = file
    if (this.proxies.get(hash)) return true
    if (!canHaveProxy(file) || !this.files.get(hash)) return false
    return this.work.add({ key: `proxy-${hash}`, kind: 'proxy', name }, async (c) => {
      const room = await globalThis.navigator?.storage?.estimate?.().catch(() => null)
      if (room?.quota && proxyBytes(file) + SPARE_BYTES > room.quota - (room.usage ?? 0)) throw new ImportError('quota')
      const film = this.files.get(hash)!
      const { videoConversionClient } = await import('@/lib/video/VideoConversionClient')
      const blob = (await videoConversionClient.proxy(film, file, c)) ?? (await (await import('./proxy')).makeProxy(film, file, c))
      await this.storage.putBlob(lookId(hash, 'proxy'), blob)
      this.proxies.set(hash, blob)
      this.changed()
    })
  }
  /** One of a film that has just come in, when it is large enough to be worth it. */
  offerProxy(file: MediaFile, name: string): void {
    if (isLarge(file)) void this.makeProxy(file, name)
  }

  /* ---------------------------------- room ---------------------------------- */

  /** What these files take on this device. */
  async kept(files: readonly MediaFile[]): Promise<Kept> {
    const out: Kept = { files: 0, proxies: 0, looks: 0 }
    for (const f of new Map(files.map((x) => [x.hash, x])).values()) {
      out.files += this.files.get(f.hash)?.size ?? 0
      out.proxies += this.proxies.get(f.hash)?.size ?? 0
      for (const what of ['poster', 'peaks', 'strip'] as const) out.looks += (await this.storage.getBlob(lookId(f.hash, what)).catch(() => undefined))?.size ?? 0
    }
    return out
  }

  /** Throw away what was made of these files, which can be made again. The files stay. */
  async purge(files: readonly MediaFile[], what: 'proxies' | 'looks'): Promise<void> {
    for (const { hash } of files) {
      if (what === 'proxies') {
        this.work.cancelKey(`proxy-${hash}`)
        this.proxies.delete(hash)
        await this.storage.deleteBlob(lookId(hash, 'proxy')).catch(() => undefined)
        continue
      }
      // those on screen stay there until the page is closed; they are only not kept
      for (const one of ['poster', 'peaks', 'strip'] as const) await this.storage.deleteBlob(lookId(hash, one)).catch(() => undefined)
    }
    this.changed()
  }

  private async made(hash: string, what: Made, make: () => Promise<Blob | null>): Promise<Blob | null> {
    const kept = await this.storage.getBlob(lookId(hash, what)).catch(() => undefined)
    if (kept) return kept
    const blob = await make()
    // it can always be made again: that it was not kept is not worth a word
    if (blob) await this.storage.putBlob(lookId(hash, what), blob).catch(() => undefined)
    return blob
  }

  /** One at a time, behind whatever is playing. */
  private later(run: () => Promise<void>): void {
    this.looks = this.looks.then(run).then(
      () => this.changed(),
      () => undefined,
    )
  }
}

export const fluxMedia = new MediaLibrary()
