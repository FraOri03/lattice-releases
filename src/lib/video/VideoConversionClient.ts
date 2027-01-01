/**
 * Thin client over the video conversion Web Worker. ffmpeg.wasm runs
 * entirely inside that worker — even though the single-thread core has no
 * SharedArrayBuffer/thread pool of its own, wrapping it in a
 * Lattice-owned dedicated worker (mirroring GraphWorkerClient) is what
 * actually keeps `.exec()`'s synchronous WASM execution off the main
 * thread, regardless of whatever worker ffmpeg.wasm may or may not spawn
 * internally.
 *
 * The worker module is imported lazily via `new URL(...)` so Vite emits it
 * as its own chunk — the ~30 MB ffmpeg-core download only happens once a
 * video is actually uploaded, not on app load.
 *
 * Jobs run ONE AT A TIME: a single loaded ffmpeg instance is reused
 * (loading the core is itself a multi-MB fetch), and running several
 * transcodes concurrently in one tab risks real memory/CPU pressure.
 * Callers queued behind another job simply wait; the caller decides what
 * "queued" should look like in its own UI.
 */
import { forWorker, type FileBytes } from '@/lib/storage/fileBytes'
import type { MediaFile } from '@/lib/creative/modes/flux/model/types'
import { VideoEngineError } from './videoConversion'
import type {
  VideoWorkerRequest,
  VideoWorkerResponse,
} from '@/workers/videoWorkerProtocol'

export interface ConvertVideoResult {
  output: Blob
  thumbnail: Blob | null
}

export interface ConvertVideoOptions {
  onProgress?: (fraction: number) => void
}

type QueueItem = {
  file: File
  resolve: (v: ConvertVideoResult) => void
  reject: (err: unknown) => void
  onProgress?: (fraction: number) => void
}

/** Who a proxy is made for: whether it may go on, and whether it is still wanted. */
export interface ProxyWork {
  signal: AbortSignal
  onProgress(part: number): void
  /** Resolves when the machine is free, and rejects once it is called off. */
  turn(): Promise<void>
}
interface ProxyItem {
  work: ProxyWork
  settle: (end: Blob | Error | null) => void
}

export class VideoConversionClient {
  private worker: Worker | null = null
  private unavailable = false
  private nextId = 1
  private queue: QueueItem[] = []
  private active: { requestId: number; item: QueueItem } | null = null
  private proxies = new Map<number, ProxyItem>()

  /** False once a worker has failed to construct — callers should skip
   *  conversion rather than fall back to blocking the main thread. */
  get isAvailable(): boolean {
    return !this.unavailable
  }

  private ensureWorker(): Worker | null {
    if (this.unavailable) return null
    if (this.worker) return this.worker
    try {
      this.worker = new Worker(new URL('../../workers/video.worker.ts', import.meta.url), {
        type: 'module',
      })
      this.worker.onmessage = (ev: MessageEvent<VideoWorkerResponse>) => this.handleMessage(ev.data)
      this.worker.onerror = () => this.fail(new VideoEngineError('Video conversion worker crashed'))
      return this.worker
    } catch {
      this.unavailable = true
      return null
    }
  }

  private handleMessage(msg: VideoWorkerResponse) {
    const proxy = this.proxies.get(msg.requestId)
    if (proxy) return this.handleProxy(msg, proxy)
    if (msg.type === 'turn' || msg.type === 'proxied') return
    if (!this.active || this.active.requestId !== msg.requestId) return
    const { item } = this.active
    if (msg.type === 'progress') {
      item.onProgress?.(msg.fraction)
      return
    }
    this.active = null
    if (msg.type === 'done') {
      item.resolve({
        output: new Blob([msg.output], { type: 'video/mp4' }),
        thumbnail: msg.thumbnail ? new Blob([msg.thumbnail], { type: 'image/jpeg' }) : null,
      })
    } else {
      item.reject(msg.source ? new Error(msg.message) : new VideoEngineError(msg.message))
    }
    this.runNext()
  }

  private handleProxy(msg: VideoWorkerResponse, { work, settle }: ProxyItem) {
    const { requestId } = msg
    if (msg.type === 'progress') return work.onProgress(msg.fraction)
    if (msg.type === 'turn') {
      // answered once nothing else needs the machine; called off, the signal says so to the worker
      void work.turn().then(
        () => this.proxies.has(requestId) && this.worker?.postMessage({ type: 'go', requestId } satisfies VideoWorkerRequest),
        () => undefined,
      )
      return
    }
    if (msg.type === 'proxied') settle(msg.output)
    else if (msg.type === 'error') settle(new Error(msg.message))
  }

  /** Worker construction or transport itself failed — nothing is salvageable. */
  private fail(err: unknown) {
    this.unavailable = true
    if (this.active) this.active.item.reject(err)
    this.active = null
    for (const item of this.queue) item.reject(err)
    this.queue = []
    this.worker?.terminate()
    this.worker = null
    for (const { settle } of [...this.proxies.values()]) settle(null)
  }

  private runNext() {
    if (this.active || !this.queue.length) return
    const worker = this.ensureWorker()
    const item = this.queue.shift()!
    if (!worker) {
      item.reject(new VideoEngineError('Video conversion worker is unavailable'))
      this.runNext()
      return
    }
    const requestId = this.nextId++
    this.active = { requestId, item }
    void item.file.arrayBuffer().then(
      (input) => {
        // still the active job? (a fail() between the read and now would
        // have already rejected it)
        if (this.active?.requestId !== requestId) return
        const req: VideoWorkerRequest = {
          type: 'convert',
          requestId,
          input,
          fileName: item.file.name,
        }
        worker.postMessage(req, [input])
      },
      (err: unknown) => {
        if (this.active?.requestId === requestId) this.active = null
        item.reject(err)
        this.runNext()
      },
    )
  }

  /**
   * Convert one video file to a web-friendly H.264/AAC MP4, plus a JPEG
   * thumbnail when extraction succeeds. Rejects if no worker is
   * available — callers should treat that as "skip conversion, keep the
   * original," never as a reason to run ffmpeg on the main thread.
   */
  convert(file: File, opts: ConvertVideoOptions = {}): Promise<ConvertVideoResult> {
    if (this.unavailable) return Promise.reject(new VideoEngineError('Video conversion worker is unavailable'))
    return new Promise<ConvertVideoResult>((resolve, reject) => {
      this.queue.push({ file, resolve, reject, onProgress: opts.onProgress })
      this.runNext()
    })
  }

  /**
   * A proxy of a film (30.14), made in the same worker beside whatever is being
   * converted. Null where no worker can be had, or it died: the caller makes it
   * on the page then, which is slower for whoever is looking and no worse.
   */
  proxy(film: FileBytes, file: MediaFile, work: ProxyWork): Promise<Blob | null> {
    const worker = this.ensureWorker()
    if (!worker) return Promise.resolve(null)
    const requestId = this.nextId++
    return new Promise<Blob | null>((resolve, reject) => {
      const off = () => {
        worker.postMessage({ type: 'cancel', requestId } satisfies VideoWorkerRequest)
        settle(work.signal.reason instanceof Error ? work.signal.reason : new Error('Called off'))
      }
      const settle = (end: Blob | Error | null) => {
        this.proxies.delete(requestId)
        work.signal.removeEventListener('abort', off)
        if (end instanceof Error) reject(end)
        else resolve(end)
      }
      this.proxies.set(requestId, { work, settle })
      if (work.signal.aborted) return off()
      work.signal.addEventListener('abort', off)
      worker.postMessage({ type: 'proxy', requestId, blob: forWorker(film), file } satisfies VideoWorkerRequest)
    })
  }

  dispose() {
    this.worker?.terminate()
    this.worker = null
    for (const { settle } of [...this.proxies.values()]) settle(null)
    this.active = null
    this.queue = []
  }
}

/** Shared singleton — one worker, one ffmpeg load, for the whole app. */
export const videoConversionClient = new VideoConversionClient()
