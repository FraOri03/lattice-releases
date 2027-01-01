import type { JSONContent } from '@tiptap/core'
import { nid } from '@/lib/id'
import { storage } from '@/lib/storage/StorageProvider'
import { useStore } from '@/store/useStore'
import { plainText } from '@/lib/richdoc/docjson'
import type { Board } from '@/types/model'
import type { VersionEntry, VersionTargetType } from '@/types/collab'
import { useCollabStore } from './collabStore'
import { currentIdentity } from './CollaborationProvider'
import { activityLog } from './ActivityLogService'
import { collabHub } from './hub'
import { yjsManager } from '@/lib/crdt/YjsManager'

/**
 * VersionHistoryService — point-in-time snapshots for boards, rich
 * documents, code files and project metadata.
 *
 * The index (VersionEntry[]) lives in the collab store and syncs like the
 * rest of the durable collab state; snapshot payloads live in the
 * StorageProvider under "version:<id>" keys (IndexedDB — local to this
 * device unless Drive sync is on for bodies, which is a documented
 * limitation). Restoring always snapshots the current state first, so a
 * restore can itself be undone from the history.
 */

const MAX_VERSIONS_PER_TARGET = 30
/** Bodies up to this many characters ride the collab room; larger ones stay on the device. */
const MIRROR_LIMIT = 200_000

function bodySize(payload: SnapshotPayload): number {
  try {
    return JSON.stringify(payload).length
  } catch {
    return Infinity
  }
}

interface SnapshotPayload {
  targetType: VersionTargetType
  /** board object / Tiptap JSON / code text / project meta */
  data: unknown
  title: string
  /** a small image of it, when its kind draws one (26.13: creative documents) */
  preview?: string
}

/**
 * A target type whose capture and restore belong to another part of the app
 * (26.13: a creative document is captured and restored by its environment —
 * the versioning *policy* is per environment, the API is this one).
 */
export interface VersionTargetHandler {
  capture(targetId: string): Promise<{ data: unknown; title: string; preview?: string; summary?: string } | null>
  restore(targetId: string, data: unknown, label: string): Promise<boolean>
  /** The text of a body kept in another form (44.5: the server compresses its own); null when it is not. */
  unpack?(raw: string): Promise<string | null>
  /** A line inventory for the diff view. */
  text?(data: unknown, targetId: string): string
}

const handlers = new Map<VersionTargetType, VersionTargetHandler>()

export function registerVersionTarget(type: VersionTargetType, handler: VersionTargetHandler): void {
  handlers.set(type, handler)
}

function refFor(id: string): string {
  return `version:${id}`
}

/**
 * The room has the content of a file that has been opened, and an editor shows
 * that: a version put back in this device's storage alone was gone again the
 * next time the file was opened (45.1).
 */
async function intoRoom(version: VersionEntry, body: unknown): Promise<void> {
  const { replaceBody } = await import('@/lib/crdt/fileBodies')
  await replaceBody(yjsManager.room(version.projectId), version.targetType as 'doc' | 'code' | 'sheet', version.targetId, body)
}

class VersionHistoryService {
  versionsOf(projectId: string): VersionEntry[] {
    return useCollabStore.getState().versions[projectId] ?? []
  }

  versionsForTarget(projectId: string, targetId: string): VersionEntry[] {
    return this.versionsOf(projectId).filter((v) => v.targetId === targetId)
  }

  /** Create a snapshot of the target's CURRENT state. */
  async create(
    projectId: string,
    targetType: VersionTargetType,
    targetId: string,
    label: string,
    changeSummary = '',
  ): Promise<VersionEntry | null> {
    const captured = await this.capture(targetType, targetId)
    if (!captured) return null

    const identity = currentIdentity()
    const payload: SnapshotPayload = {
      targetType,
      data: captured.data,
      title: captured.title,
      ...(captured.preview ? { preview: captured.preview } : {}),
    }
    const entry: VersionEntry = {
      id: nid('ver'),
      projectId,
      targetType,
      targetId,
      targetTitle: captured.title,
      createdAt: Date.now(),
      createdBy: identity.userId,
      createdByName: identity.name,
      label: label || 'Snapshot',
      // what the environment says changed is more than a generic phrase can (26.13)
      changeSummary: captured.summary || changeSummary || '',
      snapshotRef: refFor(nid('snap')),
      ...(bodySize(payload) > MIRROR_LIMIT ? { deviceOnly: true } : {}),
    }
    await storage.putDocument(entry.snapshotRef, payload)
    // durability (Phase 8): mirror the body into the project's collab
    // CRDT doc so versions are restorable from OTHER devices too, not
    // just indexed remotely with the payload stranded here
    this.mirrorPayload(projectId, entry.snapshotRef, payload)

    const s = useCollabStore.getState()
    const forTarget = this.versionsForTarget(projectId, targetId)
    // cap history per target; drop (and clean up) the oldest
    const overflow = forTarget.slice(MAX_VERSIONS_PER_TARGET - 1)
    for (const v of overflow) {
      void storage.deleteDocument(v.snapshotRef)
      this.dropMirroredPayload(projectId, v.snapshotRef)
    }
    const overflowIds = new Set(overflow.map((v) => v.id))
    s.setVersions(projectId, [
      entry,
      ...this.versionsOf(projectId).filter((v) => !overflowIds.has(v.id)),
    ])
    activityLog.log(
      projectId,
      'version.created',
      `Version “${entry.label}” of ${captured.title}`,
      targetId,
    )
    collabHub.broadcastState(projectId)
    return entry
  }

  /* ---------------- durable payloads (Phase 8) ---------------- */

  /** Bodies ≤ 200 KB ride the collab CRDT doc (synced across devices). */
  private mirrorPayload(projectId: string, ref: string, payload: SnapshotPayload): void {
    try {
      const json = JSON.stringify(payload)
      if (json.length > MIRROR_LIMIT) return // large bodies stay device-local
      const room = yjsManager.room(projectId)
      room.transactCollab(() => room.collab.getMap('versionBodies').set(ref, json))
    } catch {
      // mirroring is best-effort; the local snapshot always exists
    }
  }

  private dropMirroredPayload(projectId: string, ref: string): void {
    try {
      const room = yjsManager.room(projectId)
      room.transactCollab(() => room.collab.getMap('versionBodies').delete(ref))
    } catch {
      // best-effort
    }
  }

  /** Local snapshot first; falls back to the CRDT-synced body. */
  private async loadPayload(version: VersionEntry): Promise<SnapshotPayload | undefined> {
    const local = (await storage.getDocument(version.snapshotRef)) as
      | SnapshotPayload
      | undefined
    if (local) return local
    try {
      const room = yjsManager.room(version.projectId)
      await room.loaded
      const raw = room.collab.getMap('versionBodies').get(version.snapshotRef)
      if (typeof raw !== 'string') return undefined
      const payload = JSON.parse((await handlers.get(version.targetType)?.unpack?.(raw)) ?? raw) as SnapshotPayload
      void storage.putDocument(version.snapshotRef, payload) // cache locally
      return payload
    } catch {
      return undefined
    }
  }

  /** A version's body, as it was captured. */
  async dataOf(version: VersionEntry): Promise<unknown> {
    return (await this.loadPayload(version))?.data ?? null
  }

  /** The small image a version was taken with, when its kind draws one. */
  async previewOf(version: VersionEntry): Promise<string | null> {
    const payload = await this.loadPayload(version)
    return typeof payload?.preview === 'string' ? payload.preview : null
  }

  /** Restore a snapshot over the current state (current state is snapshotted first). */
  async restore(version: VersionEntry): Promise<boolean> {
    const payload = await this.loadPayload(version)
    if (!payload) return false

    // safety net: capture what we are about to overwrite
    await this.create(
      version.projectId,
      version.targetType,
      version.targetId,
      'Before restore',
      `Automatic snapshot before restoring “${version.label}”`,
    )

    const s = useStore.getState()
    switch (version.targetType) {
      case 'board': {
        const board = payload.data as Board
        if (!s.boards[version.targetId]) return false
        useStore.setState({
          boards: { ...s.boards, [version.targetId]: { ...board, id: version.targetId } },
        })
        break
      }
      case 'doc': {
        if (!s.docs[version.targetId]) return false
        s.persistDocContent(version.targetId, payload.data as JSONContent)
        await intoRoom(version, payload.data)
        break
      }
      case 'code': {
        if (!s.codeDocs[version.targetId]) return false
        s.persistCodeContent(version.targetId, String(payload.data))
        await intoRoom(version, String(payload.data))
        break
      }
      case 'sheet': {
        if (!s.sheetDocs[version.targetId] || !payload.data) return false
        const { normalizeBody } = await import('@/lib/sheet/sheetModel')
        s.persistSheetBody(version.targetId, normalizeBody(payload.data))
        await intoRoom(version, normalizeBody(payload.data))
        break
      }
      case 'project': {
        const meta = payload.data as { name: string; description: string; icon: string }
        s.updateProject(version.targetId, {
          name: meta.name,
          description: meta.description,
          icon: meta.icon,
        })
        break
      }
      default: {
        const handler = handlers.get(version.targetType)
        if (!handler || !(await handler.restore(version.targetId, payload.data, version.label))) return false
      }
    }
    activityLog.log(
      version.projectId,
      'version.restored',
      `Restored “${version.label}” of ${version.targetTitle}`,
      version.targetId,
    )
    return true
  }

  /** Materialize a snapshot as a NEW entity next to the original. */
  async duplicate(version: VersionEntry): Promise<boolean> {
    const payload = await this.loadPayload(version)
    if (!payload) return false
    const s = useStore.getState()
    switch (version.targetType) {
      case 'board': {
        const src = payload.data as Board
        const id = nid('board')
        const copy: Board = {
          ...src,
          id,
          name: `${src.name} (from version)`,
          projectId: version.projectId,
        }
        useStore.setState((st) => ({
          boards: { ...st.boards, [id]: copy },
          boardOrder: [...st.boardOrder, id],
        }))
        return true
      }
      case 'doc': {
        const id = s.createDoc({
          title: `${payload.title} (from version)`,
          projectId: version.projectId,
        })
        s.persistDocContent(id, payload.data as JSONContent)
        return true
      }
      case 'code': {
        const src = s.codeDocs[version.targetId]
        const id = s.createCode({
          title: `${payload.title.replace(/\.[^.]*$/, '')}-copy`,
          language: src?.language,
          extension: src?.extension,
          projectId: version.projectId,
        })
        s.persistCodeContent(id, String(payload.data))
        return true
      }
      default:
        return false
    }
  }

  /**
   * Plain-text rendering of a snapshot for the diff view. Boards render
   * as a stable card inventory (id · type · title · position) so two
   * board versions can still be compared line-by-line.
   */
  async textOf(version: VersionEntry): Promise<string | null> {
    const payload = await this.loadPayload(version)
    if (!payload) return null
    switch (payload.targetType) {
      case 'code':
        return String(payload.data)
      case 'doc':
        return plainText(payload.data as JSONContent)
      case 'board': {
        const board = payload.data as Board
        return board.nodes
          .map(
            (n) =>
              `${n.type ?? 'card'} · ${String(n.data.title ?? n.data.section?.title ?? n.id)} @ ${Math.round(n.position.x)},${Math.round(n.position.y)}`,
          )
          .sort()
          .join('\n')
      }
      case 'sheet':
        return sheetInventory(payload.data)
      case 'present':
        return presentInventory(payload.data)
      case 'project':
        return JSON.stringify(payload.data, null, 2)
      default:
        return handlers.get(payload.targetType)?.text?.(payload.data, version.targetId) ?? null
    }
  }

  /** Current live text of a target, for "version vs now" diffs. */
  async currentTextOf(version: VersionEntry): Promise<string | null> {
    const s = useStore.getState()
    switch (version.targetType) {
      case 'code': {
        const body = await storage.getDocument(version.targetId)
        return typeof body === 'string' ? body : ''
      }
      case 'doc': {
        const body = (await storage.getDocument(version.targetId)) as
          | JSONContent
          | undefined
        return body ? plainText(body) : ''
      }
      case 'board': {
        const board = s.boards[version.targetId]
        if (!board) return null
        return board.nodes
          .map(
            (n) =>
              `${n.type ?? 'card'} · ${String(n.data.title ?? n.data.section?.title ?? n.id)} @ ${Math.round(n.position.x)},${Math.round(n.position.y)}`,
          )
          .sort()
          .join('\n')
      }
      case 'sheet': {
        const body = await storage.getDocument(version.targetId)
        return body ? sheetInventory(body) : ''
      }
      case 'present': {
        const body = await storage.getDocument(version.targetId)
        return body ? presentInventory(body) : ''
      }
      case 'project': {
        const p = s.projects[version.targetId]
        return p ? JSON.stringify({ name: p.name, description: p.description, icon: p.icon }, null, 2) : null
      }
      default: {
        const handler = handlers.get(version.targetType)
        const now = handler ? await handler.capture(version.targetId) : null
        return now ? (handler?.text?.(now.data, version.targetId) ?? null) : null
      }
    }
  }

  private async capture(
    targetType: VersionTargetType,
    targetId: string,
  ): Promise<{ data: unknown; title: string; preview?: string; summary?: string } | null> {
    const s = useStore.getState()
    switch (targetType) {
      case 'board': {
        const board = s.boards[targetId]
        return board ? { data: board, title: board.name } : null
      }
      case 'doc': {
        const meta = s.docs[targetId]
        if (!meta) return null
        const body = await storage.getDocument(targetId)
        return { data: body ?? { type: 'doc', content: [] }, title: meta.title }
      }
      case 'code': {
        const meta = s.codeDocs[targetId]
        if (!meta) return null
        const body = await storage.getDocument(targetId)
        return {
          data: typeof body === 'string' ? body : '',
          title: `${meta.title}.${meta.extension}`,
        }
      }
      case 'sheet': {
        const meta = s.sheetDocs[targetId]
        if (!meta) return null
        const body = await storage.getDocument(targetId)
        return { data: body ?? null, title: meta.title }
      }
      case 'project': {
        const p = s.projects[targetId]
        return p
          ? {
              data: { name: p.name, description: p.description, icon: p.icon },
              title: p.name,
            }
          : null
      }
      default:
        return (await handlers.get(targetType)?.capture(targetId)) ?? null
    }
  }
}

/**
 * Stable line inventory of a workbook (one line per non-empty cell) —
 * diffing two versions yields exactly the changed-cell summary.
 */
function sheetInventory(raw: unknown): string {
  const body = raw as {
    sheets?: { name?: string; cells?: Record<string, { v?: unknown; f?: string }> }[]
  }
  if (!Array.isArray(body?.sheets)) return ''
  const lines: string[] = []
  for (const sheet of body.sheets) {
    for (const [key, cell] of Object.entries(sheet.cells ?? {})) {
      const value = cell?.f ? `=${cell.f}` : String(cell?.v ?? '')
      if (value !== '') lines.push(`${sheet.name ?? 'Sheet'}!${key}: ${value}`)
    }
  }
  return lines.sort().join('\n')
}

/**
 * Stable line inventory of a deck (43.17): a line per component, with its
 * type, position and words, and the scene's script. A snapshot taken before
 * the deck moved to Pitch is read through the same migration that opens it,
 * so the two sides of a diff are written the same way.
 */
async function presentInventory(raw: unknown): Promise<string> {
  if (!raw || typeof raw !== 'object') return ''
  const [{ loadPitchBody }, { pitchInventory }] = await Promise.all([import('@/lib/pitch/load'), import('@/lib/pitch/text')])
  return pitchInventory(loadPitchBody(raw))
}

export const versionHistory = new VersionHistoryService()
