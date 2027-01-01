/**
 * The two pieces of ComfyUI's HTTP/websocket protocol that more than one
 * caller reads.
 *
 * `LocalComfyProvider` was the only reader until the workflow editor arrived,
 * and the editor needs the same two answers for a different reason: it runs a
 * graph the *user* assembled rather than one the action map resolved, so it
 * has no output node to ask for and no job taxonomy to fail into. Copying the
 * reader would have been the cheaper edit and the wrong one — a preview frame
 * decoded two ways, or a history entry walked two ways, is the same bug twice
 * with one of them fixed.
 *
 * So the *interpretation* lives here and the *policy* stays with each caller:
 * the provider still maps what it finds onto `AiFailureReason`, and the editor
 * still shows whatever came back.
 */

/** An image ComfyUI wrote, already fetched into this page. */
export interface ComfyImage {
  /** The node that saved it — the editor labels results with it. */
  readonly nodeId: string
  /** An object URL. See the note in {@link historyImages} on why not `/view`. */
  readonly url: string
}

/**
 * A binary websocket frame is a preview image behind an eight-byte header:
 * four bytes of event type (1 = preview) and four of format (1 = JPEG).
 *
 * Read the same way `comfy/handler.py` reads it, because it is the same
 * socket and a second interpretation of the same bytes is a second bug.
 */
export function previewOf(frame: ArrayBuffer): string | null {
  if (frame.byteLength <= 8) return null
  const view = new DataView(frame)
  if (view.getUint32(0) !== 1) return null
  const mime = view.getUint32(4) === 1 ? 'image/jpeg' : 'image/png'
  return URL.createObjectURL(new Blob([frame.slice(8)], { type: mime }))
}

interface HistoryImage {
  filename?: string
  subfolder?: string
  type?: string
}

/**
 * Every image a finished prompt saved, fetched as blobs.
 *
 * `only` narrows it to one node — the provider knows which node the action
 * map called the output and wants nothing else. The editor passes nothing,
 * because a graph somebody is building can save from as many nodes as they
 * like and hiding all but one would be the editor deciding which of their
 * outputs counted.
 *
 * Handed back as object URLs rather than `/view` links, in both cases: a
 * `/view` URL works today and breaks the moment ComfyUI restarts, and a
 * result that expires when the engine does is not a result anyone can keep.
 * `type: 'temp'` frames are skipped — those are the sampler's own previews,
 * which have already been shown on the socket.
 */
/**
 * What ComfyUI's history says about one prompt (27.2.4): null when it has no
 * record of it — never run, still queued, or forgotten by a restart.
 */
export async function comfyHistoryStatus(
  endpoint: string,
  promptId: string,
): Promise<{ readonly failed: boolean; readonly message: string } | null> {
  const res = await fetch(`${endpoint}/history/${encodeURIComponent(promptId)}`, {
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`ComfyUI answered ${res.status} for the job history.`)
  const history = (await res.json()) as Record<string, HistoryRecord | undefined>
  const record = history[promptId]
  if (!record) return null
  const status = record.status
  const failed = status?.status_str === 'error'
  // The exception, when there is one, is in the status messages.
  const error = (status?.messages ?? []).find(([kind]) => kind === 'execution_error')?.[1]
  const message =
    error && typeof error === 'object' && typeof (error as { exception_message?: unknown }).exception_message === 'string'
      ? ((error as { exception_message: string }).exception_message)
      : ''
  return { failed, message }
}

interface HistoryRecord {
  readonly outputs?: Record<string, unknown>
  readonly status?: {
    readonly status_str?: string
    readonly completed?: boolean
    readonly messages?: readonly (readonly [string, unknown])[]
  }
}

/**
 * Where one prompt sits in ComfyUI's queue (27.2.4, #599): running, pending,
 * or in neither. An entry in either list is `[number, promptId, …]`.
 */
export async function comfyQueuePlace(
  endpoint: string,
  promptId: string,
): Promise<'running' | 'pending' | 'none'> {
  const res = await fetch(`${endpoint}/queue`, { cache: 'no-store' })
  if (!res.ok) throw new Error(`ComfyUI answered ${res.status} for the queue.`)
  const queue = (await res.json()) as {
    queue_running?: readonly (readonly unknown[])[]
    queue_pending?: readonly (readonly unknown[])[]
  }
  const has = (list: readonly (readonly unknown[])[] | undefined) =>
    (list ?? []).some((entry) => Array.isArray(entry) && entry[1] === promptId)
  if (has(queue.queue_running)) return 'running'
  if (has(queue.queue_pending)) return 'pending'
  return 'none'
}

export async function historyImages(
  endpoint: string,
  promptId: string,
  only?: string,
): Promise<ComfyImage[]> {
  const res = await fetch(`${endpoint}/history/${encodeURIComponent(promptId)}`, {
    cache: 'no-store',
  })
  if (!res.ok) throw new Error(`ComfyUI answered ${res.status} for the job history.`)
  const history = (await res.json()) as Record<string, { outputs?: Record<string, unknown> }>
  const outputs = history[promptId]?.outputs ?? {}

  const found: ComfyImage[] = []
  for (const [nodeId, value] of Object.entries(outputs)) {
    if (only !== undefined && nodeId !== only) continue
    const images = (value as { images?: HistoryImage[] } | undefined)?.images ?? []
    for (const image of images) {
      if (!image.filename || image.type === 'temp') continue
      const url = await fetchImage(endpoint, image)
      if (url) found.push({ nodeId, url })
    }
  }
  return found
}

async function fetchImage(endpoint: string, image: HistoryImage): Promise<string | null> {
  const query = new URLSearchParams({
    filename: image.filename ?? '',
    subfolder: image.subfolder ?? '',
    type: image.type ?? 'output',
  })
  const file = await fetch(`${endpoint}/view?${query.toString()}`, { cache: 'no-store' })
  if (!file.ok) return null
  return URL.createObjectURL(await file.blob())
}
