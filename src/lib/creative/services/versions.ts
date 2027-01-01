import type { VersionEntry } from '@/types/collab'

/**
 * Versions of a creative document (26.13) — the Core's half.
 *
 * `serviceMatrix.ts` records versioning as **specialised**: the snapshot API
 * and the version list are shared — Lattice's `VersionHistoryService`, with
 * `AutoSnapshot` taking the automatic ones — and the *policy* for when a
 * version is worth taking is each environment's, "because a vector snapshot
 * and a 4K composite snapshot have different cost profiles". So this module
 * is three small things:
 *
 *  - {@link VersionPolicy}: the environment's answer to "is a version due",
 *    from how much has changed, how long ago the last was and how large the
 *    document is;
 *  - {@link VersionSource}: what an *open* document hands the version service
 *    — its current state with a preview, and a way to restore a version over
 *    it as one undoable step that goes through the shared state, so every
 *    collaborator lands on the restored document;
 *  - {@link CreativeVersionChannel}: the version service as an environment
 *    sees it — the app's in the app, memory in a test.
 */

/** The labels the version service gives its own versions; a list says them in the reader's words. */
export const AUTO_VERSION_LABEL = 'Auto snapshot'
export const BEFORE_RESTORE_LABEL = 'Before restore'

export interface VersionStats {
  /** Committed steps since the last version. */
  edits: number
  /** Milliseconds since the last version — or since the document opened, when none was taken since. */
  sinceMs: number
  /** How large the document is, in the environment's own measure. */
  size: number
}

export interface VersionPolicy {
  due(stats: VersionStats): boolean
}

export interface CapturedVersion {
  data: unknown
  title: string
  /** A small image of the document, as a data URL — absent when the document is too large to draw one cheaply. */
  preview?: string
  /** What changed since the last version, in words. */
  summary?: string
}

export interface VersionSource {
  capture(): Promise<CapturedVersion | null>
  /** Put `data` back over the document as it is now, as one step. */
  restore(data: unknown, label: string): Promise<boolean>
  /** A line inventory, for a diff between two versions. */
  text?(data: unknown): string
}

const sources = new Map<string, VersionSource>()

/** An open document offers itself to the version service; the returned function withdraws it. */
export function provideVersionSource(documentId: string, source: VersionSource): () => void {
  sources.set(documentId, source)
  return () => {
    if (sources.get(documentId) === source) sources.delete(documentId)
  }
}

export function versionSourceFor(documentId: string): VersionSource | undefined {
  return sources.get(documentId)
}

export interface CreativeVersionChannel {
  /** Newest first. */
  list(projectId: string, documentId: string): VersionEntry[]
  save(projectId: string, documentId: string, label: string): Promise<VersionEntry | null>
  /** The current state is kept as a version first, as the service always does. */
  restore(entry: VersionEntry): Promise<boolean>
  preview(entry: VersionEntry): Promise<string | null>
  /** A version's body — what the next version counts its changes against. */
  data(entry: VersionEntry): Promise<unknown>
  /** The policy says a version is due: the next automatic snapshot takes it. */
  due(projectId: string, documentId: string): void
  canSave(projectId: string): boolean
  canRestore(projectId: string): boolean
  subscribe(fn: () => void): () => void
}

let versionChannel: CreativeVersionChannel | null = null

export function creativeVersions(): CreativeVersionChannel | null {
  return versionChannel
}

export function setCreativeVersions(channel: CreativeVersionChannel | null): void {
  versionChannel = channel
}

/** Versions in memory, through the open documents' sources — the service's contract, without storage. */
export function memoryVersions(): CreativeVersionChannel & { dueCount: number } {
  const entries: VersionEntry[] = []
  const bodies = new Map<string, CapturedVersion>()
  const listeners = new Set<() => void>()
  let n = 0
  const notify = () => {
    for (const fn of [...listeners]) fn()
  }
  const channel = {
    dueCount: 0,
    list: (projectId: string, documentId: string) => entries.filter((e) => e.projectId === projectId && e.targetId === documentId),
    async save(projectId: string, documentId: string, label: string) {
      const captured = await versionSourceFor(documentId)?.capture()
      if (!captured) return null
      const entry: VersionEntry = {
        id: `ver-${++n}`,
        projectId,
        targetType: 'creative',
        targetId: documentId,
        targetTitle: captured.title,
        createdAt: Date.now() + n,
        createdBy: 'me',
        createdByName: 'Me',
        label: label || 'Snapshot',
        changeSummary: captured.summary ?? '',
        snapshotRef: `version:${n}`,
      }
      bodies.set(entry.id, captured)
      entries.unshift(entry)
      notify()
      return entry
    },
    async restore(entry: VersionEntry) {
      const source = versionSourceFor(entry.targetId)
      const body = bodies.get(entry.id)
      if (!source || !body) return false
      await channel.save(entry.projectId, entry.targetId, BEFORE_RESTORE_LABEL)
      return source.restore(body.data, entry.label)
    },
    preview: async (entry: VersionEntry) => bodies.get(entry.id)?.preview ?? null,
    data: async (entry: VersionEntry) => bodies.get(entry.id)?.data ?? null,
    due() {
      channel.dueCount++
    },
    canSave: () => true,
    canRestore: () => true,
    subscribe(fn: () => void) {
      listeners.add(fn)
      return () => listeners.delete(fn)
    },
  }
  return channel
}
