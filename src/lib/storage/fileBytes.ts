import type { StorageProvider } from './localStore'
import type { Place } from './seal/record'

/**
 * A stored file, for whoever reads it a part at a time.
 *
 * In a vault in clear it is the `Blob` itself, which stays on the disk until it is
 * read. An encrypted one cannot be that: opened whole, a film would sit in memory,
 * or in clear where the browser puts large blobs. So it is a type of its own, and
 * the compiler finds whatever would have handed it to the browser as a file.
 */
export interface RangedFile {
  readonly size: number
  readonly type: string
  /** The bytes from `start` up to `end`, as `Blob.slice` counts them: past the end there are none. */
  read(start: number, end: number): Promise<Uint8Array>
  /** All of it, in clear. */
  whole(): Promise<Blob>
  /** What a worker opens it with (`fromPage`): this has functions, which do not travel. */
  readonly ticket: FileTicket
}
export interface FileTicket {
  readonly key: CryptoKey
  readonly at: Place
  readonly sealed: Blob
}
export type FileBytes = Blob | RangedFile

export const wholeOf = async (file: FileBytes): Promise<Blob> => (file instanceof Blob ? file : file.whole())

/** A part of it, as a file of its own. */
export const cutOf = async (file: FileBytes, start: number, end: number, type = ''): Promise<Blob> =>
  file instanceof Blob ? file.slice(start, end, type) : new Blob([(await file.read(start, end)) as BlobPart], { type })

export const forWorker = (file: FileBytes): Blob | FileTicket => (file instanceof Blob ? file : file.ticket)

/** Ask for a file without having it opened whole: also the way to ask whether it is there. */
export const openFrom = (storage: StorageProvider, id: string): Promise<FileBytes | undefined> => (storage.openBlob ? storage.openBlob(id) : storage.getBlob(id))
