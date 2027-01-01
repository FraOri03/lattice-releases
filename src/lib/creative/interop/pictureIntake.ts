import { ensureProvider } from './liveRenders'
import type { PictureOrigin } from './pictureOrigin'

/**
 * A picture handed from one environment to another, to be a document there
 * (30.12, 30.13): a frame of a film to be retouched, or put on a page.
 *
 * Whoever sends it knows the kind of document it is to become and nothing of the
 * environment that makes it, which registers here as it does in the render
 * contract, and for the same reason: neither imports the other.
 */

export interface IncomingPicture {
  projectId: string
  bytes: Uint8Array
  mimeType: string
  /** The name of its file. */
  name: string
  /** What the new document is called. */
  title: string
  origin: PictureOrigin
  /** The same, in words, for the document's own description. */
  note: string
}

/** Makes a document of a picture and returns its id, or null when it could not. */
export type PictureTaker = (picture: IncomingPicture) => Promise<string | null>

class PictureIntake {
  private readonly takers = new Map<string, PictureTaker>()

  /** The kind's owner says how, once. */
  register(documentKind: string, take: PictureTaker): void {
    if (!this.takers.has(documentKind)) this.takers.set(documentKind, take)
  }

  reset(): void {
    this.takers.clear()
  }

  async give(documentKind: string, picture: IncomingPicture): Promise<string | null> {
    if (!this.takers.has(documentKind)) await ensureProvider(documentKind)
    return (await this.takers.get(documentKind)?.(picture)) ?? null
  }
}

export const pictureIntake = new PictureIntake()
