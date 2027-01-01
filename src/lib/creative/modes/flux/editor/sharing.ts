import { creativePresence, peersIn, stateVectorOf, type CollaborationStatus, type CreativePeer } from '../../../services/collaboration'
import { beforeWork, onWork, readWork, swapWork, type AgentWork } from '../../../services/agentRecords'
import { SharedDocument } from '../../../services/sharedDocument'
import { carryOver, changedKeys } from '../../../services/sharedRecords'
import { buildFlux, FLUX_RECORDS, flattenFlux, objectOfRecord } from '../model/shared'
import { applyFluxPatch, rebuilt, type FluxPatch } from '../model/patch'
import { settleOverlaps } from '../model/settle'
import { FLUX_MODE_ID, isClip, type FluxObject, type FluxPayload } from '../model/types'

/**
 * The project open in the editor, shared (30.1): Flux's side of `SharedDocument`.
 * The structure goes to everybody. No file does: a record names a film by its
 * hash, and where the film is not, it is offline — so nothing is ever waited for.
 */
export interface SharedProjectHost {
  projectId: string
  documentId: string
  /** What is on screen, or null while a gesture is deciding what it becomes. */
  current(): FluxPayload | null
  selection(): readonly string[]
  take(next: FluxPayload): void
  onPeers(): void
  /** An agent has written what is now taken in; `before` is what was on screen. */
  onAgent(work: AgentWork, before: FluxPayload): void
}

/** How long a change may wait to be told: less than anybody sees. */
const WRITE_MS = 100

const markOf = (w: AgentWork | null) => (w ? `${w.id}:${w.lastAt}` : '')

export class SharedProject {
  peers: readonly CreativePeer[] = []
  /** What carries a change made here to the others, and how many it has not carried yet. */
  status: CollaborationStatus | null = null
  private readonly shared: SharedDocument<FluxPayload>
  private readonly channel = creativePresence()
  private readonly offPeers: (() => void) | undefined
  private last: FluxPayload | null
  private said = ''
  private shown = true
  private offWork: (() => void) | undefined
  /** Something was changed here that the shared state has not. */
  private unwritten = false
  private writing: ReturnType<typeof setTimeout> | null = null
  /** The agent's write last seen. */
  private agentSeen = ''

  constructor(
    private readonly host: SharedProjectHost,
    opened: FluxPayload,
    seen?: string,
  ) {
    this.last = opened
    this.shared = new SharedDocument<FluxPayload>(
      {
        projectId: host.projectId,
        documentId: host.documentId,
        name: FLUX_RECORDS,
        // whoever asks what is here is about to put it beside what is shared: this side's own is in it first
        current: () => (this.write(), host.current()),
        flatten: flattenFlux,
        build: (records, before, changed) => buildFlux(records, before, changed),
        take: (next) => {
          const before = host.current()
          host.take((this.last = next))
          const { work } = this
          if (!work || work.undone || !before || markOf(work) === this.agentSeen) return
          this.agentSeen = markOf(work)
          host.onAgent(work, before)
        },
        onDoc: (doc) => {
          this.offWork?.()
          this.offWork = onWork(doc, () => host.onPeers())
          this.agentSeen = markOf(readWork(doc))
          host.onPeers()
        },
        onStatus: (status) => {
          const said = this.status?.state !== status.state
          this.status = status
          if (said) host.onPeers()
        },
        contentOf: () => [],
        has: async () => true,
        local: async () => null,
        keep: async () => undefined,
      },
      opened,
      seen,
    )
    this.offPeers = this.channel?.subscribe(() => this.look())
    this.say()
    this.look()
    void this.shared.start().catch(() => undefined)
  }

  /** The document may have changed, a gesture ended, or something else been selected. */
  notice(): void {
    const now = this.host.current()
    if (now && now !== this.last) this.unwritten = true
    this.last = now
    if (now && this.shared.behind) {
      this.unwritten = true
      this.write()
    } else if (now && this.unwritten)
      this.writing ??= setTimeout(() => {
        this.writing = null
        // in the middle of a gesture it waits for its end
        this.write()
      }, WRITE_MS)
    this.say()
  }

  /** Put what was changed in the shared state: all of a film is gone through for it, so not at every move of a hand. */
  private write(): void {
    if (!this.unwritten || !this.host.current()) return
    this.unwritten = false
    if (this.writing) clearTimeout(this.writing)
    this.writing = null
    this.shared.changed()
  }

  /** What the shared state has seen, for the envelope a save writes. */
  get stateVector(): string | null {
    this.write()
    return this.shared.doc && stateVectorOf(this.shared.doc)
  }

  /** What an agent did in this project, last. */
  get work(): AgentWork | null {
    const { doc } = this.shared
    return doc && readWork(doc)
  }

  /** The project as it would be without what the agent did. */
  beforeAgent(): FluxPayload | null {
    this.write()
    const { doc } = this.shared
    return doc && buildFlux(beforeWork(doc, FLUX_RECORDS))
  }

  /** Take back what the agent did, or bring it back: for everybody, as any change is. */
  swapAgent(): number {
    this.write()
    const { doc } = this.shared
    return doc ? swapWork(doc, FLUX_RECORDS, objectOfRecord, {}) : 0
  }

  present(here: boolean): void {
    this.shown = here
    this.say()
  }

  release(): void {
    this.write()
    if (this.writing) clearTimeout(this.writing)
    this.writing = null
    this.offPeers?.()
    this.offWork?.()
    this.channel?.publish(null)
    this.shared.release()
  }

  private say(): void {
    const ids = this.host.selection().slice(0, 50)
    const said = this.shown ? ids.join() : 'away'
    if (said === this.said && said !== '') return
    if (said === '' && this.said === 'none') return
    this.said = said || 'none'
    this.channel?.publish(this.shown ? { modeId: FLUX_MODE_ID, documentId: this.host.documentId, selection: ids, selectionCount: ids.length } : null)
  }

  private look(): void {
    const next = this.channel ? peersIn(this.channel.peers(), this.host.documentId) : []
    if (next.map((p) => p.sessionId + p.name).join() === this.peers.map((p) => p.sessionId + p.name).join()) return
    this.peers = next
    this.host.onPeers()
  }
}

const recordsOf = (objects: readonly FluxObject[]) => flattenFlux({ tree: rebuilt(objects.map((o) => ({ ...o, parentId: null }))), extra: {} })

/** Whether nobody has done anything to the clips of a step since: then it is taken back as it was made, and not field by field. */
function untouched(payload: FluxPayload, patch: Exclude<FluxPatch, { op: 'batch' }>): boolean {
  const { objects } = payload.tree
  const as = (o: FluxObject) => isClip(o) && objects[o.id] === o
  const roomFor = (o: FluxObject) => isClip(o) && !!objects[o.parentId!]
  if (patch.op === 'update') return patch.before.every(as) && patch.after.every(roomFor)
  return patch.op === 'remove' ? patch.objects.every(as) : patch.objects.every((o) => roomFor(o) && !objects[o.id])
}

const partsOf = (patch: FluxPatch): Exclude<FluxPatch, { op: 'batch' }>[] => (patch.op === 'batch' ? patch.patches.flatMap(partsOf) : [patch])

/**
 * An undo step on a project others change too: only what the step changed is
 * changed back, and not what somebody did to the same clips since. Clips that end
 * up one on the other are put right when all of it is done: half-way they may
 * well be, and that is nobody's doing.
 */
export function applyShared(payload: FluxPayload, patch: FluxPatch): FluxPayload {
  const parts = partsOf(patch)
  let quick: FluxPayload | null = payload
  for (const p of parts) quick = quick && untouched(quick, p) ? applyFluxPatch(quick, p) : null
  if (quick) {
    const tree = settleOverlaps(quick.tree)
    return tree === quick.tree ? quick : { ...quick, tree }
  }
  const withPlace = (objects: readonly FluxObject[]) => {
    const out = new Map(recordsOf(objects))
    for (const o of objects) if (o.parentId) out.set(`o|${o.id}|parentId`, o.parentId)
    return out
  }
  const was = flattenFlux(payload)
  let now = was
  for (const p of parts) {
    // a clip somebody deleted stays deleted
    const there = (o: FluxObject) => now.has(`d|${o.id}|type`)
    const from = withPlace(p.op === 'insert' ? [] : p.op === 'remove' ? p.objects : p.before.filter(there))
    const to = withPlace(p.op === 'remove' ? [] : p.op === 'insert' ? p.objects : p.after.filter(there))
    now = carryOver(now, from, to)
  }
  return buildFlux(now, payload, new Set(changedKeys(was, now)))
}
