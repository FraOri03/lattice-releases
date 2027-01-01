import type { CollaborationStatus } from './collaboration'
import { creativeImages, type ImageStore } from './images'
import { creativeFiles, type CreativeFiles, type CreativeFilesProvider } from './sharedFiles'

/**
 * The picture files a document names, for everybody who has it open (45.2).
 *
 * The shared state says which file a frame shows, by its hash; the file itself is
 * in the storage of whoever placed it. This puts there what others lack, and
 * fetches what is lacking here. For a document whose own binding shares its
 * structure (Folio); `sharedDocument.ts` does both for one made of records.
 *
 * A picture that has not come yet is shown as a missing one is, and drawn when
 * it arrives: the image store says so to every canvas.
 */

const SOON_MS = 400
const AGAIN_MS = 5_000

export interface SharedImagesHost {
  projectId: string
  documentId: string
  /** The files the document names now. */
  named(): Iterable<string>
  /** This person may look and not write. */
  readOnly(): boolean
}

export class SharedImages {
  private files: CreativeFiles | null = null
  private offFiles: (() => void) | null = null
  /** Known to be here, so as not to ask storage again at every change. */
  private readonly here = new Set<string>()
  private timer: ReturnType<typeof setTimeout> | null = null
  private working = false
  private again = false
  private live = false
  private released = false

  constructor(
    private readonly host: SharedImagesHost,
    private readonly images: ImageStore = creativeImages,
    private readonly filesOf: CreativeFilesProvider = creativeFiles,
  ) {}

  /** The connection changed: files can be had only over a live one. */
  status(status: CollaborationStatus): void {
    const was = this.live
    this.live = status.state === 'live'
    if (this.live && !was) this.soon()
  }

  /** The document changed, here or elsewhere. */
  changed(): void {
    if (this.live) this.soon()
  }

  private soon(ms = SOON_MS): void {
    if (this.released) return
    if (this.working) {
      this.again = true
      return
    }
    this.timer ??= setTimeout(() => {
      this.timer = null
      void this.work()
    }, ms)
  }

  private async open(): Promise<CreativeFiles | null> {
    if (this.files) return this.files
    const files = await this.filesOf(this.host.projectId)
    if (!files || this.released) return null
    this.offFiles = files.onArrive(() => this.soon())
    return (this.files = files)
  }

  private async work(): Promise<void> {
    this.working = true
    let retry = false
    try {
      const files = await this.open()
      if (!files) retry = this.live
      else {
        const out = new Map<string, Blob>()
        for (const id of new Set(this.host.named())) {
          if (this.released) return
          const there = files.has(id)
          if (this.here.has(id) && there) continue
          const own = await this.images.original(id)
          if (own) {
            this.here.add(id)
            if (!there && !this.host.readOnly()) out.set(id, new Blob([own.bytes as BlobPart], { type: own.mimeType }))
          } else if (there) {
            const blob = await files.get(id)
            // told apart from a file that was changed on its way by its own hash
            if (blob && (await this.images.receive(id, blob))) this.here.add(id)
          }
        }
        if (out.size) await files.put(this.host.documentId, out)
      }
    } catch (error) {
      console.warn('[creative] pictures not shared, trying again:', error)
      retry = true
    } finally {
      this.working = false
    }
    if (this.again) {
      this.again = false
      this.soon()
    } else if (retry) this.soon(AGAIN_MS)
  }

  release(): void {
    this.released = true
    if (this.timer) clearTimeout(this.timer)
    this.offFiles?.()
  }
}
