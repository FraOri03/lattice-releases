import { byokKey } from '@/lib/ai/byok'
import { filmPrice, picturePrice, TASK_ID, type FilmAsk, type PictureAsk } from '@/lib/ai/minimax'
import { aiErrorOf } from '@/lib/ai/protocol'
import { authService } from '@/lib/auth/AuthService'
import { NotAuthenticatedError, sessionClient } from '@/lib/auth/sessionClient'
import { nid } from '@/lib/id'
import { vaultLocal } from '@/lib/storage/vaultLocal'
import { vaultKey } from '@/lib/storage/vaultScope'
import { hostOf } from '../editor/commands'
import type { FluxEditor } from '../editor/editor'

/**
 * Films and pictures being made by MiniMax for one project (30.13).
 *
 * A film takes minutes and is paid for when it is begun, so what is remembered is
 * its task: a page that is closed meanwhile, or a project opened somewhere else in
 * between, takes it up again and brings in what was made. MiniMax keeps one for a
 * week. What comes is a file like any other taken in, in the project's library.
 */

export type MakingState = 'sending' | 'queued' | 'running' | 'fetching' | 'done' | 'failed'
export interface Making {
  id: string
  kind: 'film' | 'picture'
  name: string
  /** What it was said to cost. */
  price: number
  at: number
  state: MakingState
  taskId?: string
  /** Why not, in the words of the AI taxonomy. */
  reason?: string
  /** The source it is in the project. */
  mediaId?: string
}

/** Refused, or not reached: `reason` is one of the AI taxonomy's, or `too-large`. */
export class MakingError extends Error {
  constructor(readonly reason: string) {
    super(reason)
  }
}

const URL = '/api/ai/minimax'
const KEPT_MS = 7 * 86_400_000
const WAITS_MS = [4_000, 6_000, 10_000]
/** Kept as text beside the project, in this account's slot: no key and no picture is in it. */
const slot = () => vaultKey('lattice-flux-making')

type Kept = Pick<Making, 'id' | 'name' | 'price' | 'at'> & { taskId: string; documentId: string }
const isKept = (v: unknown): v is Kept => {
  const k = v as Kept | null
  return !!k && typeof k.taskId === 'string' && TASK_ID.test(k.taskId) && typeof k.documentId === 'string' && typeof k.id === 'string' && typeof k.name === 'string' && Number.isFinite(k.at) && Number.isFinite(k.price)
}
function kept(): Kept[] {
  try {
    const all: unknown = JSON.parse(vaultLocal.getItem(slot()) ?? '[]')
    return Array.isArray(all) ? all.filter((k): k is Kept => isKept(k) && Date.now() - k.at < KEPT_MS) : []
  } catch {
    return []
  }
}
function keep(all: Kept[]): void {
  try {
    vaultLocal.setItem(slot(), JSON.stringify(all))
  } catch {
    // no storage: it is made all the same, while the page is open
  }
}
export const hasWaiting = (documentId: string): boolean => kept().some((k) => k.documentId === documentId)

export class Makings {
  jobs: readonly Making[] = []
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly e: FluxEditor,
    private readonly wait: (ms: number) => Promise<void> = (ms) => new Promise((go) => setTimeout(go, ms)),
  ) {
    for (const k of kept()) {
      if (k.documentId !== e.documentId) continue
      this.jobs = [...this.jobs, { id: k.id, kind: 'film', name: k.name, price: k.price, at: k.at, taskId: k.taskId, state: 'queued' }]
      void this.follow(k.id)
    }
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn)
    return () => this.listeners.delete(fn)
  }

  film(ask: FilmAsk, name: string): Promise<void> {
    return this.make('film', name, filmPrice(ask), async (id) => {
      const { taskId } = (await (await this.post({ do: 'film', ask })).json()) as { taskId: string }
      this.put(id, { taskId, state: 'queued' })
      const { at, price } = this.job(id)!
      if (this.e.documentId) keep([...kept(), { id, taskId, name, at, price, documentId: this.e.documentId }])
      await this.follow(id)
    })
  }

  picture(ask: PictureAsk, name: string): Promise<void> {
    return this.make('picture', name, picturePrice(ask), async (id) => {
      const res = await this.post({ do: 'picture', ask })
      this.put(id, { state: 'fetching' })
      await this.take(id, res)
    })
  }

  /** Try again to have what is made already: nothing is asked for twice. */
  retry(id: string): void {
    if (this.job(id)?.taskId) void this.follow(id)
  }

  dismiss(id: string): void {
    this.jobs = this.jobs.filter((j) => j.id !== id)
    this.forget(id)
    this.say()
  }

  private job = (id: string) => this.jobs.find((j) => j.id === id)
  private say = () => this.listeners.forEach((fn) => fn())
  private forget = (id: string) => keep(kept().filter((k) => k.id !== id))
  private put(id: string, to: Partial<Making>): void {
    if (this.e.isDisposed) return
    this.jobs = this.jobs.map((j) => (j.id === id ? { ...j, ...to } : j))
    this.say()
  }
  private failed = (id: string, error: unknown) => this.put(id, { state: 'failed', reason: error instanceof MakingError ? error.reason : 'upstream-error' })

  private async make(kind: Making['kind'], name: string, price: number, run: (id: string) => Promise<void>): Promise<void> {
    const id = nid('mk')
    this.jobs = [{ id, kind, name, price, at: Date.now(), state: 'sending' }, ...this.jobs]
    this.say()
    await run(id).catch((error) => this.failed(id, error))
  }

  /** Until it is made, and then until it is here. */
  private async follow(id: string): Promise<void> {
    const taskId = this.job(id)?.taskId
    this.put(id, { state: 'queued', reason: undefined })
    let misses = 0
    try {
      for (let n = 0; ; n++) {
        if (this.e.isDisposed || !this.job(id)) return
        let now: { status: string; reason?: string }
        try {
          now = (await (await this.post({ do: 'look', taskId })).json()) as typeof now
          misses = 0
        } catch (error) {
          // the line drops, a service is busy: what is being made goes on
          if (!(error instanceof MakingError) || !['network-lost', 'rate-limited', 'no-capacity', 'upstream-error'].includes(error.reason) || ++misses > 10) throw error
          await this.wait(WAITS_MS[2])
          continue
        }
        if (now.status === 'succeeded') break
        if (now.reason) {
          this.forget(id)
          throw new MakingError(now.reason)
        }
        this.put(id, { state: now.status === 'running' ? 'running' : 'queued' })
        await this.wait(WAITS_MS[Math.min(n, WAITS_MS.length - 1)])
      }
      this.put(id, { state: 'fetching' })
      await this.take(id, await this.post({ do: 'take', taskId }))
      this.forget(id)
    } catch (error) {
      this.failed(id, error)
    }
  }

  private async take(id: string, res: Response): Promise<void> {
    const job = this.job(id)
    const blob = await res.blob().catch(() => null)
    const due = Number(res.headers.get('content-length') ?? 0)
    if (!blob?.size || (due && blob.size < due)) throw new MakingError('network-lost')
    if (!job || this.e.isDisposed) return
    const type = blob.type || (job.kind === 'film' ? 'video/mp4' : 'image/png')
    const end = { 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/png': 'png', 'video/webm': 'webm', 'video/quicktime': 'mov' }[type] ?? 'mp4'
    const [mediaId] = (await hostOf(this.e)?.takeFiles([new File([blob], `${job.name}.${end}`, { type })])) ?? []
    if (!mediaId) throw new MakingError('result-pending')
    this.put(id, { state: 'done', mediaId })
  }

  private async post(body: Record<string, unknown>): Promise<Response> {
    let res: Response
    try {
      res = await sessionClient.post(URL, { ...body, projectId: this.e.projectId, vendorKey: byokKey('minimax') }, () => authService.getAccessToken())
    } catch (error) {
      throw new MakingError(error instanceof NotAuthenticatedError ? 'unauthorized' : 'network-lost')
    }
    if (res.ok) return res
    const said = aiErrorOf(await res.json().catch(() => null))
    throw new MakingError(said?.reason ?? (res.status === 413 ? 'too-large' : 'upstream-error'))
  }
}

const all = new WeakMap<FluxEditor, Makings>()
/** What is being made for an editor's project; begun when it is first asked for. */
export function makingsOf(e: FluxEditor): Makings {
  let m = all.get(e)
  if (!m) all.set(e, (m = new Makings(e)))
  return m
}
