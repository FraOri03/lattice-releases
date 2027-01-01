import { wakeEngine, websocketEndpoint } from '../localSettings.js'
import { historyImages, previewOf, type ComfyImage } from './transport.js'

/**
 * Run a graph the user assembled.
 *
 * ## Why this is not `LocalComfyProvider.submit`
 *
 * The provider runs a *catalogue action*: it validates parameters against the
 * catalogue, resolves the action map into a graph, knows which node the map
 * calls the output, enforces the action's deadline and fails into the shared
 * `AiFailureReason` taxonomy so the AI panel, the ledger and the job store
 * all understand what happened. Every one of those is the right behaviour for
 * a priced, promised action, and none of them applies here: there is no
 * action, no map entry, no declared output and no ledger. A graph somebody is
 * editing can save from three nodes, run for as long as their machine takes,
 * and fail because they left an input empty.
 *
 * So the seam is deliberately not reused, and the *protocol* is — the socket
 * frames and the history walk both come from `transport.ts`. Two readers of
 * the same bytes would have been the copy worth avoiding; two policies over
 * one machine is just two features.
 *
 * ## No deadline of its own
 *
 * A catalogue action has one because it is priced by the second. This is not,
 * and the honest limit on a graph the user wrote is the user: a run stops
 * when they stop it, when the engine finishes, or when the engine says it
 * failed. Imposing a number here would kill a legitimate long run at a
 * threshold nobody chose.
 */

export type WorkflowRunState = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface WorkflowRunProgress {
  readonly state: WorkflowRunState
  /** 0..1 within the current step, or null when the engine has not said. */
  readonly progress: number | null
  /** The node the engine is executing, for highlighting it on the canvas. */
  readonly node: string | null
  /** The sampler's own in-flight frame, when it sends one. */
  readonly previewUrl: string | null
}

export interface WorkflowRunResult {
  readonly promptId: string
  readonly images: readonly ComfyImage[]
  readonly durationMs: number
}

export class WorkflowRunError extends Error {
  /** The node the engine blamed, when it named one. */
  readonly nodeId: string | null
  constructor(message: string, nodeId: string | null = null) {
    super(message)
    this.name = 'WorkflowRunError'
    this.nodeId = nodeId
  }
}

export interface RunOptions {
  readonly onProgress?: (progress: WorkflowRunProgress) => void
  readonly signal?: AbortSignal
  /** The engine's id for the prompt, as soon as it is queued: what a caller asks about after a dropped connection. */
  readonly onQueued?: (promptId: string) => void
}

/**
 * Queue a prompt and resolve when the engine has finished with it.
 *
 * The websocket is opened *before* the prompt is queued. A graph already in
 * the engine's cache finishes almost instantly, and a socket opened after the
 * POST can miss the completion frame entirely — which shows up as a run that
 * never ends on exactly the graphs that ran fastest.
 */
export async function runWorkflow(
  endpoint: string,
  prompt: unknown,
  options: RunOptions = {},
): Promise<WorkflowRunResult> {
  const clientId = crypto.randomUUID()
  const startedAt = Date.now()
  await wakeEngine(endpoint)
  if (options.signal?.aborted) throw new WorkflowRunError('The run was stopped.')
  const socket = await openSocket(endpoint, clientId)

  try {
    const promptId = await queue(endpoint, prompt, clientId)
    options.onQueued?.(promptId)
    options.onProgress?.({ state: 'queued', progress: null, node: null, previewUrl: null })
    await followToTheEnd(socket, promptId, endpoint, options)
    return {
      promptId,
      images: await historyImages(endpoint, promptId),
      durationMs: Date.now() - startedAt,
    }
  } finally {
    try {
      socket.close()
    } catch {
      /* already gone */
    }
  }
}

/** Stop whatever the engine is running. It has one queue, so this is it. */
export async function interruptWorkflow(endpoint: string): Promise<void> {
  try {
    await fetch(`${endpoint}/interrupt`, { method: 'POST', cache: 'no-store' })
  } catch {
    // The socket is the authority on what happened next; an interrupt that
    // did not arrive must not be reported as a failure of its own.
  }
}

/* ---------------- the socket ---------------- */

function openSocket(endpoint: string, clientId: string): Promise<WebSocket> {
  return new Promise((resolve, reject) => {
    let socket: WebSocket
    try {
      socket = new WebSocket(websocketEndpoint(endpoint, clientId))
    } catch (err) {
      reject(new WorkflowRunError(err instanceof Error ? err.message : 'No websocket.'))
      return
    }
    socket.binaryType = 'arraybuffer'
    socket.onopen = () => resolve(socket)
    socket.onerror = () =>
      reject(new WorkflowRunError(`Could not open a connection to ComfyUI at ${endpoint}.`))
  })
}

/**
 * Watch one prompt until the engine stops talking about it.
 *
 * Every prompt on this ComfyUI reports on the same socket — including ones
 * queued from its own browser tab — so a frame carrying somebody else's id is
 * ignored rather than acted on.
 */
function followToTheEnd(
  socket: WebSocket,
  promptId: string,
  endpoint: string,
  options: RunOptions,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (fn: () => void) => {
      if (settled) return
      settled = true
      options.signal?.removeEventListener('abort', onAbort)
      fn()
    }

    function onAbort() {
      void interruptWorkflow(endpoint)
      finish(() => {
        options.onProgress?.({
          state: 'cancelled',
          progress: null,
          node: null,
          previewUrl: null,
        })
        reject(new WorkflowRunError('The run was stopped.'))
      })
    }
    options.signal?.addEventListener('abort', onAbort, { once: true })

    socket.onerror = () =>
      finish(() => reject(new WorkflowRunError('The connection to ComfyUI dropped.')))
    socket.onclose = () => {
      // Only a failure before the end: after the engine reports the prompt
      // finished, the socket closing is the normal end of the conversation.
      finish(() => reject(new WorkflowRunError('ComfyUI closed the connection.')))
    }

    socket.onmessage = (event: MessageEvent) => {
      if (settled) return
      if (event.data instanceof ArrayBuffer) {
        const previewUrl = previewOf(event.data)
        if (previewUrl) {
          options.onProgress?.({ state: 'running', progress: null, node: null, previewUrl })
        }
        return
      }

      const frame = parseFrame(event.data as string)
      if (!frame) return
      const data = frame.data
      if (data.prompt_id !== undefined && data.prompt_id !== promptId) return

      switch (frame.type) {
        case 'progress': {
          const max = typeof data.max === 'number' && data.max > 0 ? data.max : 1
          const value = typeof data.value === 'number' ? data.value : 0
          options.onProgress?.({
            state: 'running',
            progress: Math.min(1, value / max),
            node: str(data.node),
            previewUrl: null,
          })
          return
        }
        case 'executing':
          // `node: null` means the prompt is finished, and it is the only
          // completion signal this socket sends.
          if (data.node === null) finish(resolve)
          else {
            options.onProgress?.({
              state: 'running',
              progress: null,
              node: str(data.node),
              previewUrl: null,
            })
          }
          return
        case 'execution_success':
          finish(resolve)
          return
        case 'execution_error':
          finish(() =>
            reject(
              new WorkflowRunError(
                str(data.exception_message) || 'The graph failed.',
                str(data.node_id),
              ),
            ),
          )
          return
        case 'execution_interrupted':
          finish(() => {
            options.onProgress?.({
              state: 'cancelled',
              progress: null,
              node: null,
              previewUrl: null,
            })
            reject(new WorkflowRunError('The run was stopped.'))
          })
          return
        default:
          return
      }
    }
  })
}

function parseFrame(raw: string): { type: string; data: Record<string, unknown> } | null {
  try {
    const event = JSON.parse(raw) as { type?: unknown; data?: unknown }
    if (typeof event.type !== 'string') return null
    const data =
      event.data && typeof event.data === 'object'
        ? (event.data as Record<string, unknown>)
        : {}
    return { type: event.type, data }
  } catch {
    return null
  }
}

const str = (value: unknown): string | null => (typeof value === 'string' ? value : null)

/* ---------------- queueing ---------------- */

/**
 * Hand the graph to the engine.
 *
 * A rejected graph comes back with the node that rejected it and why, which
 * is the most useful sentence available and far better than the status code —
 * the editor puts it on that node. The shape ComfyUI answers with is
 * `error` plus a `node_errors` map, and both are read here because the
 * top-level message is often the generic one.
 */
async function queue(endpoint: string, prompt: unknown, clientId: string): Promise<string> {
  let res: Response
  try {
    res = await fetch(`${endpoint}/prompt`, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, client_id: clientId }),
    })
  } catch (err) {
    throw new WorkflowRunError(
      err instanceof Error ? err.message : 'ComfyUI did not answer.',
    )
  }

  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as RejectedPrompt | null
    throw rejection(body, res.status)
  }
  const body = (await res.json()) as { prompt_id?: unknown }
  if (typeof body.prompt_id !== 'string' || !body.prompt_id) {
    throw new WorkflowRunError('ComfyUI accepted the graph without returning an id.')
  }
  return body.prompt_id
}

interface RejectedPrompt {
  error?: { message?: string; details?: string }
  node_errors?: Record<string, { errors?: { message?: string; details?: string }[] }>
}

function rejection(body: RejectedPrompt | null, status: number): WorkflowRunError {
  const [nodeId, node] = Object.entries(body?.node_errors ?? {})[0] ?? []
  const first = node?.errors?.[0]
  if (nodeId && first?.message) {
    const detail = first.details ? `: ${first.details}` : ''
    return new WorkflowRunError(`${first.message}${detail}`, nodeId)
  }
  const message = body?.error?.message
  const details = body?.error?.details
  if (message) {
    return new WorkflowRunError(details ? `${message}: ${details}` : message, nodeId ?? null)
  }
  return new WorkflowRunError(`ComfyUI refused the graph (HTTP ${status}).`)
}
