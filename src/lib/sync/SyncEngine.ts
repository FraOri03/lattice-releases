import type { JSONContent } from '@tiptap/core'
import { useStore } from '@/store/useStore'
import { storage } from '@/lib/storage/StorageProvider'
import { announceAssetBytes } from '@/lib/assets/AssetRegistry'
import { LEGACY_STARTER_ID, rekeyJson } from '@/lib/storage/starterRekey'
import { claimOf, rememberClaim } from '@/lib/collab/claimStore'
import { isStarterProject } from '@/store/seed'
import { dropUntouchedStarter } from '@/store/untouchedStarter'
import { vaultLocal } from '@/lib/storage/vaultLocal'
import { openFrom } from '@/lib/storage/fileBytes'
import { starterId, vaultKey } from '@/lib/storage/vaultScope'
import {
  GoogleDriveStorageProvider,
  DriveApiError,
  describeDriveError,
  FOLDER_MIME,
  type TransferProgress,
} from '@/lib/storage/GoogleDriveStorageProvider'
import { PROJECT_ID_PROPERTY } from '@/lib/storage/driveProjectFolder'
import { authService } from '@/lib/auth/AuthService'
import { buildStandaloneHtml, companionFileName } from '@/lib/export/ExportService'
import { useSyncStore } from './syncStore'
import { syncQueue, type SyncJobKind, type SyncSkipReason } from './syncQueue'
import type { SceneSummary, SceneSyncHooks } from './sceneSync'
import { messages } from '@/lib/i18n/catalogs'
import { preferredLocale } from '@/lib/i18n/localePreference'
import type { DrawingSummary } from '@/lib/creative/modes/drawingIndex'
import {
  describeConflict,
  hasUnpushedBody,
  isConflict,
  mergeProjectRecord,
  projectRecordChanged,
  resolveVersions,
} from './ConflictResolver'
import type {
  AssetDoc,
  Board,
  CodeDocMeta,
  NoteDoc,
  Project,
  RichDocMeta,
  SpreadsheetDocMeta,
  SyncConflict,
} from '@/types/model'
import { detached } from '@/lib/async/detached'

/**
 * SyncEngine — single-user cloud sync between the local vault (Zustand +
 * IndexedDB, always the working copy: the app is offline-first) and
 * Google Drive.
 *
 * Layout on Drive (see GoogleDriveStorageProvider):
 *   /Lattice/projects/<name>/project.json           project + all entity metadata
 *   /Lattice/projects/<name>/documents/…            rich doc bodies (JSON, source of truth)
 *   /Lattice/projects/<name>/documents-readable/…   human-readable HTML mirror of each doc
 *   /Lattice/projects/<name>/code/…                 code sources
 *   /Lattice/projects/<name>/spreadsheets/…         workbook bodies
 *   /Lattice/projects/<name>/assets/…               binaries
 *
 * The engine still addresses every path by project ID; the provider maps
 * that id to a folder NAMED after the project (identity pinned in
 * appProperties). Only the folder name has to be pushed explicitly, in
 * pushInner — see syncProjectFolder.
 *
 * Behavior:
 *  - push: debounced after local changes; only entities newer than their
 *    last pushed timestamp are uploaded
 *  - pull: on start/sign-in; per-entity newest-wins (ConflictResolver);
 *    when remote wins over unpushed local changes, the local body is
 *    backed up to Drive as <id>.conflict-<ts>.json before being replaced
 *  - deletions NEVER propagate automatically in either direction
 *  - offline: engine idles and resumes on the browser 'online' event
 *
 * Readable companions (documents-readable/<title>.html): every rich
 * document JSON push also updates a plain-HTML mirror, so Drive's own
 * file list shows something a human can actually open — the JSON stays
 * the one internal source of truth, this is purely derived. It rides the
 * SAME dirty check as the JSON body (only writes when the doc actually
 * changed), is found by a persistent Drive file id — never by name, so a
 * Lattice-side rename updates it in place instead of duplicating it — and
 * pull() never reads this folder, so it cannot itself trigger a sync.
 *
 * Phase 7 (realtime collaboration) will replace timestamps with an
 * operation log; the store subscription + provider seams stay.
 */

interface ProjectSnapshot {
  app: 'lattice-project'
  version: 1
  savedAt: number
  project: Project
  /** The secret the project's id commits to (#654), in the account's own Drive only. */
  claim?: string
  notes: Record<string, NoteDoc>
  boards: Record<string, Board>
  boardOrder: string[]
  docs: Record<string, RichDocMeta>
  codeDocs: Record<string, CodeDocMeta>
  sheetDocs: Record<string, SpreadsheetDocMeta>
  assets: Record<string, AssetDoc>
  /**
   * The project's 3D scenes (28.16.3): id, title and modification time, what
   * the pull compares. Their records and mesh blobs are files of their own
   * (`sceneSync.ts`). Absent in a snapshot from before 28.16.3.
   */
  scenes?: Record<string, SceneSummary>
}

interface SyncMeta {
  lastSyncAt: number | null
  /** project id → updatedAt of the last uploaded snapshot */
  projectPush: Record<string, number>
  /** entity id → updatedAt of the last uploaded body */
  bodyPush: Record<string, number>
  /** asset ids whose binaries are already on Drive */
  uploadedAssets: string[]
  /** content ids of the 3D mesh blobs already on Drive (28.16.3): each is uploaded once */
  uploadedMeshes: string[]
  /**
   * rich-doc id → Drive file id of its readable HTML companion. A local
   * fast-path cache only — findFileByAppProperty is the cross-device
   * source of truth for a fresh browser that has never pushed this doc.
   */
  docCompanions: Record<string, string>
  /**
   * Projects purged locally whose Drive folder is not confirmed gone yet.
   *
   * A purge can happen with the engine stopped, offline, or signed out, and
   * the Drive copy outlives it by definition — so the id is written down and
   * the pull refuses to restore it, whether or not the folder has actually
   * been trashed yet. Without this, "delete forever" while offline meant
   * "delete until the next sync".
   *
   * Entries leave as soon as the folder is confirmed trashed (or confirmed
   * absent), so this stays a handful of ids rather than a growing ledger.
   */
  purgedProjects: string[]
}

/** One entity the pull is about to replace, and what it was worth locally. */
interface PulledEntity {
  id: string
  /** Its local `updatedAt` BEFORE the remote copy overwrote it; 0 if new here. */
  localUpdatedAt: number
}

/**
 * Scoped per account (see `lib/storage/vaultScope`). This is the record of
 * what has already been pushed to *a* Drive, so an unscoped one told the
 * next account to sign in that their empty Drive was up to date — and the
 * projects it thought were pushed were the previous account's.
 */
const META_KEY = vaultKey('lattice-sync-meta')
const PUSH_DEBOUNCE_MS = 10_000

/**
 * `lastSyncAt` is listed among the defaults, not only in the fallback below.
 *
 * Stored meta is spread over these, and `JSON.parse` is `any` — so a payload
 * without the key produced `undefined` rather than `null`, which slips past
 * the `lastSyncAt === null` guard in `isConflict` and makes every comparison
 * against it quietly false. `JSON.stringify` then drops the key again on the
 * next save, so the state persists once reached.
 */
const EMPTY_META: SyncMeta = {
  lastSyncAt: null,
  projectPush: {},
  bodyPush: {},
  uploadedAssets: [],
  uploadedMeshes: [],
  docCompanions: {},
  purgedProjects: [],
}

function loadMeta(): SyncMeta {
  try {
    const raw = vaultLocal.getItem(META_KEY)
    if (raw) return { ...EMPTY_META, ...JSON.parse(raw) }
  } catch {
    /* corrupted meta → resync from scratch (uploads are idempotent) */
  }
  return { ...EMPTY_META }
}

class SyncEngine {
  private drive: GoogleDriveStorageProvider | null = null
  private meta: SyncMeta = loadMeta()
  private unsubscribe: (() => void) | null = null
  private unsubscribeAuth: (() => void) | null = null
  private pushTimer: ReturnType<typeof setTimeout> | null = null
  private running = false
  private busy = false

  private saveMeta() {
    vaultLocal.setItem(META_KEY, JSON.stringify(this.meta))
  }

  private connecting = false

  /**
   * Begin syncing (called after Google sign-in / session restore, or from
   * "Reconnect Drive"). The engine only flips to "connected" after a real
   * verification round-trip (valid token → Drive API reachable → app
   * folder exists). If any step fails, sync stays off with a precise
   * error and the local IndexedDB vault keeps working untouched.
   */
  async start(): Promise<void> {
    if (this.running || this.connecting) return
    if (authService.kind !== 'google') {
      // mock accounts are local-only — never pretend to sync
      useSyncStore.getState().setProvider('none')
      useSyncStore.getState().setStatus('disabled')
      return
    }

    // a token can arrive later (silent renewal on the next user gesture,
    // "Reconnect Drive"): resume then instead of staying dead until reload
    this.watchAuth()


    // offline: don't fail verification on a dead network — wait and retry
    if (!navigator.onLine) {
      useSyncStore.getState().setStatus('offline')
      window.addEventListener('online', this.retryStart, { once: true })
      return
    }

    this.connecting = true
    useSyncStore.getState().setStatus('connecting')
    const drive = new GoogleDriveStorageProvider(
      () => authService.getAccessToken(),
      (projectId) => useStore.getState().projects[projectId]?.name,
    )
    try {
      const token = await authService.getAccessToken()
      if (!token) {
        // An account that never connected Drive is local, not broken (#796):
        // failing here painted "Drive error" on Home. Connecting Drive lands
        // a token, which `watchAuth` above turns into a start.
        if (authService.tokenState() === 'not-connected') {
          this.connecting = false
          useSyncStore.getState().setProvider('none')
          useSyncStore.getState().setStatus('disabled')
          return
        }
        /**
         * No token *yet* is not a broken session (22.1).
         *
         * Since 17.2 the Google token lives in memory, so every page load
         * — and a deploy forces one — starts without one. This branch used
         * to throw a 401 unconditionally, which painted the connection
         * broken and put "Reconnect Drive" on screen before the app had
         * made a single attempt it was permitted to make. `watchAuth()` is
         * already armed above and resumes the moment a token lands, so the
         * honest state here is "connecting", and it is a state that ends
         * on its own.
         */
        if (authService.tokenState() === 'renewing') {
          this.connecting = false
          useSyncStore.getState().setProvider('google-drive')
          useSyncStore
            .getState()
            .setStatus('connecting', 'Restoring your Google session…')
          this.startedAndWaiting = true
          return
        }
        throw new DriveApiError(401, 'No valid Google Drive token')
      }
      await drive.about() // token valid + scope granted + Drive API enabled
      await drive.ensureAppFolder() // /Lattice exists (find-or-create)
    } catch (err) {
      this.connecting = false
      useSyncStore.getState().setProvider('none')
      useSyncStore.getState().setStatus('error', describeDriveError(err))
      console.error('[sync] Drive connection failed', err)
      return
    }
    this.connecting = false

    this.running = true
    this.drive = drive
    useSyncStore.getState().setProvider('google-drive')
    useSyncStore.getState().setStatus(navigator.onLine ? 'idle' : 'offline')

    this.unsubscribe = useStore.subscribe((state, prev) => {
      if (
        state.projects !== prev.projects ||
        state.boards !== prev.boards ||
        state.notes !== prev.notes ||
        state.docs !== prev.docs ||
        state.codeDocs !== prev.codeDocs ||
        state.sheetDocs !== prev.sheetDocs ||
        state.assets !== prev.assets ||
        // 28.16.3: a 3D scene written moves its summary in the documents' mirror
        state.drawings !== prev.drawings ||
        state.trashedDrawings !== prev.trashedDrawings
      ) {
        this.schedulePush()
      }
    })
    window.addEventListener('online', this.onOnline)
    window.addEventListener('offline', this.onOffline)

    void this.syncNow()
  }

  /**
   * True while `start()` has parked in the "connecting" state waiting for a
   * renewal it cannot force (22.1). Cleared the moment the wait ends, so a
   * later failure of some other kind does not inherit the message.
   */
  private startedAndWaiting = false

  private retryStart = () => void this.start()

  /** Resume once a fresh Google token lands, if we're not already syncing. */
  private watchAuth(): void {
    if (this.unsubscribeAuth) return
    this.unsubscribeAuth = authService.subscribe(() => {
      if (this.running || this.connecting) return
      if (!authService.restore()) return
      // A token landing is the resume signal. A renewal *failing* is the
      // other thing worth hearing about: the "connecting" state above ends
      // when the state stops being `renewing`, one way or the other, and
      // without this it would sit there for ever (22.1).
      if (authService.peekToken()) {
        void this.start()
        return
      }
      if (authService.tokenState() === 'reauth' && this.startedAndWaiting) {
        this.startedAndWaiting = false
        useSyncStore
          .getState()
          .setStatus('error', messages[preferredLocale()].connection.driveErrors.ended)
      }
    })
  }

  stop(): void {
    this.running = false
    this.unsubscribeAuth?.()
    this.unsubscribeAuth = null
    this.unsubscribe?.()
    this.unsubscribe = null
    if (this.pushTimer) clearTimeout(this.pushTimer)
    window.removeEventListener('online', this.retryStart)
    window.removeEventListener('online', this.onOnline)
    window.removeEventListener('offline', this.onOffline)
    this.drive = null
    useSyncStore.getState().setProvider('none')
    useSyncStore.getState().setStatus('disabled')
  }

  private onOnline = () => {
    useSyncStore.getState().setStatus('idle')
    this.schedulePush(1000)
  }

  private onOffline = () => {
    useSyncStore.getState().setStatus('offline')
  }

  private schedulePush(delay = PUSH_DEBOUNCE_MS) {
    if (!this.running) return
    useSyncStore.getState().setPending(this.countPending())
    if (this.pushTimer) clearTimeout(this.pushTimer)
    this.pushTimer = setTimeout(() => void this.push(), delay)
  }

  /** Entities changed since their last upload. */
  private countPending(): number {
    const s = useStore.getState()
    let n = 0
    for (const p of Object.values(s.projects)) {
      if (this.projectDirtyAt(p.id) > (this.meta.projectPush[p.id] ?? 0)) n++
    }
    for (const d of [
      ...Object.values(s.docs),
      ...Object.values(s.codeDocs),
      ...Object.values(s.sheetDocs),
    ]) {
      if (d.updatedAt > (this.meta.bodyPush[d.id] ?? 0)) n++
    }
    for (const a of Object.values(s.assets)) {
      if (!this.meta.uploadedAssets.includes(a.id)) n++
    }
    for (const [id, scene] of scenesOf(s)) {
      if (scene.modifiedAt > (this.meta.bodyPush[id] ?? 0)) n++
    }
    return n
  }

  /** Newest change inside a project (its meta or any of its entities). */
  private projectDirtyAt(projectId: string): number {
    const s = useStore.getState()
    let latest = s.projects[projectId]?.updatedAt ?? 0
    const consider = (t: number) => {
      if (t > latest) latest = t
    }
    for (const n of Object.values(s.notes))
      if (n.projectId === projectId) consider(n.updatedAt)
    for (const d of Object.values(s.docs))
      if (d.projectId === projectId) consider(d.updatedAt)
    for (const c of Object.values(s.codeDocs))
      if (c.projectId === projectId) consider(c.updatedAt)
    for (const sh of Object.values(s.sheetDocs))
      if (sh.projectId === projectId) consider(sh.updatedAt)
    for (const a of Object.values(s.assets))
      if (a.projectId === projectId) consider(a.importedAt)
    // 28.16.3: the snapshot lists the scenes with their times, so a scene written re-sends it
    for (const [, scene] of scenesOf(s))
      if (scene.projectId === projectId) consider(scene.modifiedAt)
    // board edits don't carry timestamps — hash-free heuristic: boards are
    // pushed whenever anything else in the project moved, plus on demand
    return latest
  }

  /** Full round-trip: pull remote changes, then push local ones. */
  /**
   * Re-measure what the mirror holds on Drive. Never allowed to fail a
   * sync: this is a reading for the status panel, so a rate-limited or
   * flaky listing just leaves the previous measurement in place rather than
   * blanking it or surfacing an error the user can do nothing about.
   */
  private async refreshDriveUsage(): Promise<void> {
    if (!this.drive) return
    try {
      useSyncStore.getState().setDriveUsage(await this.drive.usage())
    } catch (err) {
      console.warn('[sync] could not measure Drive usage', err)
    }
  }

  async syncNow(): Promise<void> {
    if (!this.drive || this.busy) return
    if (!navigator.onLine) {
      useSyncStore.getState().setStatus('offline')
      return
    }
    this.busy = true
    useSyncStore.getState().setStatus('syncing')
    syncQueue.beginRun()
    try {
      await this.pull()
      await this.pushInner()
      this.meta.lastSyncAt = Date.now()
      this.saveMeta()
      useSyncStore.getState().markSynced(this.meta.lastSyncAt)
      void this.refreshDriveUsage()
      // activity trail (deduped there); dynamic import avoids a static cycle
      void import('@/lib/collab/ActivityLogService').then(({ activityLog }) =>
        activityLog.log(
          useStore.getState().activeProjectId,
          'drive.sync',
          'Synced with Google Drive',
        ),
      ).catch(detached('ActivityLogService'))
    } catch (err) {
      this.reportError(err)
    } finally {
      this.busy = false
      syncQueue.endRun()
    }
  }

  private async push(): Promise<void> {
    if (!this.drive) return
    // a sync is under way and may have passed this change by: ask again after it
    if (this.busy) return this.schedulePush()
    if (!navigator.onLine) {
      useSyncStore.getState().setStatus('offline')
      return
    }
    this.busy = true
    useSyncStore.getState().setStatus('syncing')
    syncQueue.beginRun()
    try {
      await this.pushInner()
      this.meta.lastSyncAt = Date.now()
      this.saveMeta()
      useSyncStore.getState().markSynced(this.meta.lastSyncAt)
    } catch (err) {
      this.reportError(err)
    } finally {
      this.busy = false
      syncQueue.endRun()
    }
  }

  /**
   * Run one transfer as a queue row: the row goes active, the callback handed
   * to the provider meters the actual bytes, and the outcome is recorded
   * whichever way it goes.
   *
   * Failures are re-thrown. The queue is a view of the sync, never a place
   * errors go to be swallowed — the status chip, the error banner and the
   * "could not pull N projects" report all still happen exactly as before.
   */
  private async tracked<T>(
    key: string,
    run: (onProgress: TransferProgress) => Promise<T>,
  ): Promise<T> {
    syncQueue.start(key)
    try {
      const result = await run(syncQueue.track(key))
      syncQueue.done(key)
      return result
    } catch (err) {
      syncQueue.fail(key, describeDriveError(err))
      throw err
    }
  }

  private reportError(err: unknown) {
    console.error('[sync]', err)
    useSyncStore.getState().setStatus('error', describeDriveError(err))
  }

  /** True once start() verified the Drive connection and sync is live. */
  get isRunning(): boolean {
    return this.running
  }

  /** Tear down and re-verify — used by "Reconnect Drive". */
  async restart(): Promise<void> {
    this.stop()
    await this.start()
  }

  /* ---------------- push ---------------- */

  private snapshotOf(projectId: string): ProjectSnapshot {
    const s = useStore.getState()
    const pick = <T extends { projectId?: string }>(rec: Record<string, T>) =>
      Object.fromEntries(
        Object.entries(rec).filter(([, e]) => e.projectId === projectId),
      )
    return {
      app: 'lattice-project',
      version: 1,
      savedAt: Date.now(),
      project: s.projects[projectId],
      claim: claimOf(projectId),
      notes: pick(s.notes),
      boards: pick(s.boards),
      boardOrder: s.boardOrder.filter((id) => s.boards[id]?.projectId === projectId),
      docs: pick(s.docs),
      codeDocs: pick(s.codeDocs),
      sheetDocs: pick(s.sheetDocs),
      assets: pick(s.assets),
      scenes: Object.fromEntries(
        scenesOf(s)
          .filter(([, scene]) => scene.projectId === projectId)
          .map(([id, scene]) => [id, { id, title: scene.title, updatedAt: scene.modifiedAt, ...(scene.trash ? { trash: scene.trash } : {}) }]),
      ),
    }
  }

  /** What the scenes' module needs of the engine: its queue rows, its ledger, the person's words (28.16.3). */
  private sceneHooks(): SceneSyncHooks {
    return {
      track: (job, work) => {
        syncQueue.add(job)
        return this.tracked(job.key, work)
      },
      skip: (key, reason) => syncQueue.skip(key, reason as SyncSkipReason),
      saved: () => this.saveMeta(),
      copyTitle: (title) => messages[useStore.getState().locale].syncQueue.conflictCopy(title),
    }
  }

  private async pushInner(): Promise<void> {
    const drive = this.drive!
    const s = useStore.getState()

    /**
     * What to push is decided in full BEFORE the first byte leaves, so the
     * overlay can show the whole queue from the start instead of growing a
     * row at a time. The dirty checks are the same ones that used to sit
     * inside the loops as `continue` guards — only their position moved.
     */
    const projects = Object.values(s.projects).filter(
      (p) => this.projectDirtyAt(p.id) > (this.meta.projectPush[p.id] ?? 0),
    )
    // bodies — only entities that changed since their last upload
    const bodyJobs: {
      id: string
      kind: Extract<SyncJobKind, 'doc' | 'sheet' | 'code'>
      title: string
      updatedAt: number
      projectId?: string
      folder: string
      name: string
      json: boolean
    }[] = [
      ...Object.values(s.docs).map((d) => ({
        id: d.id, kind: 'doc' as const, title: d.title, updatedAt: d.updatedAt, projectId: d.projectId,
        folder: 'documents', name: `${d.id}.json`, json: true,
      })),
      ...Object.values(s.sheetDocs).map((sh) => ({
        id: sh.id, kind: 'sheet' as const, title: sh.title, updatedAt: sh.updatedAt, projectId: sh.projectId,
        folder: 'spreadsheets', name: `${sh.id}.json`, json: true,
      })),
      ...Object.values(s.codeDocs).map((c) => ({
        id: c.id, kind: 'code' as const, title: c.title, updatedAt: c.updatedAt, projectId: c.projectId,
        folder: 'code', name: `${c.id}.${c.extension || 'txt'}`, json: false,
      })),
    ].filter((job) => job.updatedAt > (this.meta.bodyPush[job.id] ?? 0))
    // asset binaries — immutable after import, so one upload each
    const assets = Object.values(s.assets).filter(
      (a) => !this.meta.uploadedAssets.includes(a.id),
    )
    // 3D scenes (28.16.3) — the record when it changed; its mesh blobs once each, inside the job
    const sceneJobs = scenesOf(s).filter(([id, scene]) => scene.modifiedAt > (this.meta.bodyPush[id] ?? 0))

    for (const project of projects) {
      syncQueue.add({
        key: `upload:project:${project.id}`,
        kind: 'project',
        direction: 'upload',
        label: project.name,
        file: 'project.json',
      })
    }
    for (const job of bodyJobs) {
      syncQueue.add({
        key: `upload:${job.kind}:${job.id}`,
        kind: job.kind,
        direction: 'upload',
        label: job.title,
        file: job.name,
      })
      // the companion is its own file on Drive and its own row here: it can
      // fail on its own, and on a slow link it is the second half of the wait
      if (job.kind === 'doc') {
        syncQueue.add({
          key: `upload:companion:${job.id}`,
          kind: 'companion',
          direction: 'upload',
          label: job.title,
          file: companionFileName(job.title),
        })
      }
    }
    for (const [id, scene] of sceneJobs) {
      syncQueue.add({ key: `upload:scene:${id}`, kind: 'scene', direction: 'upload', label: scene.title, file: `${id}.json` })
    }
    for (const asset of assets) {
      syncQueue.add({
        key: `upload:asset:${asset.id}`,
        kind: 'asset',
        direction: 'upload',
        label: asset.name,
        file: `${asset.id}${asset.ext ? `.${asset.ext}` : ''}`,
        total: asset.size,
      })
    }

    for (const project of projects) {
      const dirtyAt = this.projectDirtyAt(project.id)
      // a rename touches nothing but the project's own metadata, so this
      // is the one place that also pushes the folder name to Drive
      await drive.syncProjectFolder(project.id)
      const snapshot = this.snapshotOf(project.id)
      await this.tracked(`upload:project:${project.id}`, (onProgress) =>
        drive.putFile(
          ['projects', project.id],
          'project.json',
          JSON.stringify(snapshot),
          'application/json',
          { latticeUpdatedAt: String(dirtyAt) },
          onProgress,
        ),
      )
      this.meta.projectPush[project.id] = dirtyAt
      this.saveMeta()
    }

    for (const job of bodyJobs) {
      const body = await storage.getDocument(job.id)
      if (body === undefined) {
        syncQueue.skip(`upload:${job.kind}:${job.id}`, 'no-local-copy')
        if (job.kind === 'doc') syncQueue.skip(`upload:companion:${job.id}`, 'no-local-copy')
        continue
      }
      const projectId = job.projectId ?? 'unassigned'
      await this.tracked(`upload:${job.kind}:${job.id}`, (onProgress) =>
        drive.putFile(
          ['projects', projectId, job.folder],
          job.name,
          job.json ? JSON.stringify(body) : String(body),
          job.json ? 'application/json' : 'text/plain',
          { latticeUpdatedAt: String(job.updatedAt) },
          onProgress,
        ),
      )
      this.meta.bodyPush[job.id] = job.updatedAt
      this.saveMeta()

      // readable companion — rich documents only; rides this same dirty
      // check, so it re-syncs exactly when (and only when) the doc did
      if (job.kind === 'doc') {
        const docMeta = s.docs[job.id]
        if (docMeta) await this.syncCompanion(projectId, docMeta, body as JSONContent)
        else syncQueue.skip(`upload:companion:${job.id}`, 'no-local-copy')
      }
    }

    if (sceneJobs.length) {
      const { pushScene } = await import('./sceneSync')
      for (const [id, scene] of sceneJobs) await pushScene(drive, scene.projectId, id, this.meta, this.sceneHooks())
    }

    for (const asset of assets) {
      const blob = await storage.getBlob(asset.id)
      if (!blob) {
        syncQueue.skip(`upload:asset:${asset.id}`, 'no-local-copy')
        // MCP places the verified binary in this account's Drive *before*
        // the realtime board introduces its metadata. A push-only run must
        // also hydrate that file, rather than waiting for another sign-in.
        if (asset.driveImported && asset.projectId && !asset.deletedAt) await this.pullAsset(drive, asset.projectId, asset.id, asset)
        continue
      }
      const projectId = asset.projectId ?? 'unassigned'
      await this.tracked(`upload:asset:${asset.id}`, (onProgress) =>
        drive.putFile(
          ['projects', projectId, 'assets'],
          `${asset.id}${asset.ext ? `.${asset.ext}` : ''}`,
          blob,
          asset.mime || 'application/octet-stream',
          undefined,
          onProgress,
        ),
      )
      this.meta.uploadedAssets.push(asset.id)
      this.saveMeta()
    }
  }

  /**
   * Write or update a rich document's readable HTML companion so Drive's
   * own file list shows something a human can open — the JSON under
   * documents/ stays the one internal source of truth this only mirrors.
   *
   * Identity, in order: the local fast-path cache, then the doc's own
   * synced driveExport (a companion another device already created),
   * then a Drive-side search by app property (a fresh browser with
   * neither of the above still finds — and updates, never duplicates —
   * a companion created elsewhere). Only once none of those hit does this
   * create a new file.
   */
  private async syncCompanion(
    projectId: string,
    meta: RichDocMeta,
    body: JSONContent,
  ): Promise<void> {
    const drive = this.drive!
    const path = ['projects', projectId, 'documents-readable']
    const name = companionFileName(meta.title)
    const html = await buildStandaloneHtml(meta, body)
    const appProperties = { latticeDocId: meta.id, latticeCompanion: 'true' }

    let fileId: string | undefined = this.meta.docCompanions[meta.id] ?? meta.driveExport?.fileId
    if (!fileId) {
      const found = await drive.findFileByAppProperty(path, 'latticeDocId', meta.id)
      fileId = found?.id
    }
    const key = `upload:companion:${meta.id}`
    fileId = await this.tracked(key, async (onProgress) => {
      if (fileId) {
        await drive.updateFileById(fileId, name, html, 'text/html', appProperties, onProgress)
        return fileId
      }
      return drive.createFile(path, name, html, 'text/html', appProperties, onProgress)
    })

    this.meta.docCompanions[meta.id] = fileId
    this.saveMeta()
    useStore.getState().setDocDriveExport(meta.id, {
      fileId,
      format: 'html',
      syncedAt: meta.updatedAt,
    })
  }

  /* ---------------- purges ---------------- */

  /**
   * A project was deleted for good here; take its mirror with it.
   *
   * Called by `purgeProject`, and the reason the trash's "delete forever"
   * means anything on a synced vault. It used to mean nothing: the store
   * dropped the project and every entity it owned, `/Lattice/projects/<name>`
   * stayed exactly as it was, and the next pull found a snapshot with no
   * local counterpart — which is indistinguishable from a project this
   * device has simply never seen. So it was downloaded, adopted into a
   * workspace, and put back on Home.
   *
   * The id is written down BEFORE the folder is touched, and survives a
   * reload, because a purge does not wait for the network: it can be done
   * offline, signed out, or with the engine stopped, and the pull that
   * eventually runs must already know not to trust what it finds on Drive.
   */
  async forgetProject(projectId: string): Promise<void> {
    delete this.meta.projectPush[projectId]
    if (!this.meta.purgedProjects.includes(projectId)) {
      this.meta.purgedProjects.push(projectId)
    }
    this.saveMeta()
    if (!this.running || !this.drive) return
    await this.applyPurges()
  }

  /**
   * Trash the folders of every project purged since the last chance we had.
   *
   * A failure keeps the id on the list rather than dropping it: the folder
   * is still there, and forgetting that it should not be would let the very
   * next pull restore the project. Success and "there was no folder" are the
   * same outcome — nothing left to resurrect from.
   */
  private async applyPurges(): Promise<void> {
    const drive = this.drive
    if (!drive || !this.meta.purgedProjects.length) return
    const remaining: string[] = []
    for (const projectId of this.meta.purgedProjects) {
      try {
        await drive.trashProjectFolder(projectId)
      } catch (err) {
        if (err instanceof DriveApiError && err.status === 401) throw err
        console.error(`[sync] could not remove purged project ${projectId} from Drive`, err)
        remaining.push(projectId)
      }
    }
    this.meta.purgedProjects = remaining
    this.saveMeta()
  }

  /* ---------------- pull ---------------- */

  private async pull(): Promise<void> {
    const drive = this.drive!
    // before anything is read: a mirror we are about to delete must not be
    // merged back in on the way out
    await this.applyPurges()
    const projectFolders = await drive.listFolder(['projects'])
    const conflicts: SyncConflict[] = []
    const failed: string[] = []

    for (const folder of projectFolders) {
      if (folder.mimeType !== FOLDER_MIME) continue
      // the folder is named after the project, so its id comes from the
      // app property. Untagged folders predate naming — their name still
      // IS the id, and resolveProjectFolder adopts (and tags) them.
      const taggedId = folder.appProperties?.[PROJECT_ID_PROPERTY]
      let projectId = taggedId ?? folder.name
      // 40.4: this vault's `proj_default` has its own id now, and its folder
      // follows. One made under the old id by a device that had not changed
      // yet, beside a folder that has, is left where it is.
      const starter = starterId()
      const renamed = !!starter && projectId === LEGACY_STARTER_ID
      if (renamed) {
        if (projectFolders.some((f) => f.appProperties?.[PROJECT_ID_PROPERTY] === starter)) continue
        try {
          await drive.retagProjectFolder(folder, starter)
        } catch (err) {
          if (err instanceof DriveApiError && err.status === 401) throw err
          failed.push(folder.name)
          continue
        }
        projectId = starter
      }
      /**
       * A project purged on this device is not restored by the fact that its
       * mirror is still on Drive — that IS the resurrection the purge exists
       * to prevent, and `applyPurges` above has just failed to remove it (or
       * it would not still be listed).
       */
      if (this.meta.purgedProjects.includes(projectId)) continue
      if (taggedId) drive.bindProjectFolder(projectId, folder)

      // One project must not be able to hide the others. This loop used to
      // let any single failure — a rate-limited body fetch, one unreadable
      // file — abort the whole pull, so every project after it in Drive's
      // listing simply never arrived. On a vault that has no local copy to
      // fall back on (a new browser, or a new ORIGIN: localStorage and
      // IndexedDB are per-origin, so moving the app to its own domain
      // starts an empty one) that reads exactly like the project is gone.
      try {
        const snapMeta = await drive.findFile(['projects', projectId], 'project.json')
        if (!snapMeta) continue
        const key = `download:project:${projectId}`
        syncQueue.add({
          key,
          kind: 'project',
          direction: 'download',
          // the folder is named after the project, so it is the best label
          // available for a project this device has never seen
          label: useStore.getState().projects[projectId]?.name ?? folder.name,
          file: 'project.json',
        })
        let snapshot = await this.tracked(key, (onProgress) =>
          drive.downloadJson<ProjectSnapshot>(snapMeta.id, onProgress),
        )
        // the file can still be the one a previous load wrote under the old id
        if (starter && projectId === starter) {
          snapshot = JSON.parse(rekeyJson(JSON.stringify(snapshot), starter)) as ProjectSnapshot
        }
        if (snapshot?.app !== 'lattice-project' || !snapshot.project) continue
        rememberClaim(snapshot.project.id, snapshot.claim)
        await this.mergeSnapshot(snapshot, conflicts)
        // the starter this device made for itself goes once the account's own
        // arrives, provided nobody has touched it (40.4)
        if (isStarterProject(snapshot.project) && !snapshot.project.deletedAt) dropUntouchedStarter(projectId)
      } catch (err) {
        // an expired token fails every remaining project too: stop rather
        // than spend the rest of the listing proving it
        if (err instanceof DriveApiError && err.status === 401) throw err
        console.error(`[sync] could not pull project ${folder.name}`, err)
        failed.push(folder.name)
      }
    }
    if (conflicts.length) useSyncStore.getState().addConflicts(conflicts)
    // report AFTER merging everything that did work, and report it as a
    // failure: pull is the only reader of Drive, and a push marking the
    // sync "synced" afterwards would paint over the missing projects.
    if (failed.length) {
      throw new Error(messages[preferredLocale()].connection.driveErrors.pullFailed(failed))
    }
  }

  /**
   * Keep the local project record before a remote one displaces it (22.17).
   *
   * The same `.conflict-<ts>` shape a document body gets, in the project's
   * own folder, so the promise `ConflictResolver` makes — "the losing
   * version is never destroyed" — is true of the record as well as of the
   * bodies. Written before the store is updated, because after it there is
   * nothing left to write.
   *
   * A failed backup does not abort the merge: refusing to converge because
   * Drive would not take a rescue copy leaves the two devices disagreeing
   * for ever. It is logged, and the conflict entry still appears.
   */
  private async backUpProjectRecord(projectId: string, local: Project): Promise<void> {
    const drive = this.drive
    if (!drive) return
    const backupName = `project.conflict-${Date.now()}.json`
    const backupKey = `upload:backup:project:${projectId}`
    syncQueue.add({
      key: backupKey,
      kind: 'backup',
      direction: 'upload',
      label: local.name,
      file: backupName,
    })
    try {
      await this.tracked(backupKey, (onProgress) =>
        drive.putFile(
          ['projects', projectId],
          backupName,
          JSON.stringify(local),
          'application/json',
          undefined,
          onProgress,
        ),
      )
    } catch (err) {
      if (err instanceof DriveApiError && err.status === 401) throw err
      console.error(`[sync] could not back up the project record for ${projectId}`, err)
    }
  }

  /** Merge one remote project snapshot into the local vault, newest-wins. */
  private async mergeSnapshot(
    snapshot: ProjectSnapshot,
    conflicts: SyncConflict[],
  ): Promise<void> {
    const drive = this.drive!
    const s = useStore.getState()
    const projectId = snapshot.project.id
    const lastSyncAt = this.meta.lastSyncAt

    /**
     * The project record itself, through the same promise every other
     * entity gets: the losing version is never destroyed, and the decision
     * is visible (22.17).
     *
     * This branch used to replace the local object outright whenever the
     * remote one carried a newer `updatedAt` — no backup, no conflict
     * entry, no trace. That record is not decoration: it carries
     * `archived`, `starred` and the soft-delete state, so newest-wins over
     * it means a restore performed on one device can be undone by a stale
     * trashed copy on another, silently, with a thirty-day timer already
     * running.
     */
    const localProject = s.projects[projectId]
    let projects = s.projects
    if (localProject) {
      const merged = mergeProjectRecord(localProject, snapshot.project)
      if (projectRecordChanged(localProject, merged)) {
        projects = { ...s.projects, [projectId]: merged }
        await this.backUpProjectRecord(projectId, localProject)
        conflicts.push(
          describeConflict(
            'project',
            { id: projectId, title: localProject.name, updatedAt: localProject.updatedAt },
            snapshot.project,
            'remote',
          ),
        )
      }
    } else if (resolveVersions(localProject, snapshot.project) === 'remote') {
      // nothing local to lose: a project arriving for the first time
      projects = { ...s.projects, [projectId]: snapshot.project }
    }

    // plain-metadata merges (notes carry their content inline)
    const mergeRecord = <T extends { id: string; updatedAt: number; title?: string }>(
      kind: string,
      local: Record<string, T>,
      remote: Record<string, T>,
    ): { next: Record<string, T>; pulled: PulledEntity[] } => {
      const next = { ...local }
      const pulled: PulledEntity[] = []
      for (const [id, remoteEntity] of Object.entries(remote)) {
        const localEntity = local[id]
        const res = resolveVersions(localEntity, remoteEntity)
        if (res !== 'remote') continue
        if (isConflict(localEntity, remoteEntity, lastSyncAt)) {
          conflicts.push(describeConflict(kind, localEntity!, remoteEntity, 'remote'))
        }
        next[id] = remoteEntity
        /**
         * The local timestamp is carried out of this loop because it is about
         * to stop existing: `setState` below replaces the entity with the
         * remote one, so anything reading the store afterwards — `pullBody`
         * included — sees the remote `updatedAt` for both sides.
         *
         * 0 for an entity this device has never held: there is no local body
         * to lose, so there is nothing to back up either.
         */
        pulled.push({ id, localUpdatedAt: localEntity?.updatedAt ?? 0 })
      }
      return { next, pulled }
    }

    const notes = mergeRecord('note', s.notes, snapshot.notes)
    const docs = mergeRecord('doc', s.docs, snapshot.docs)
    const codeDocs = mergeRecord('code', s.codeDocs, snapshot.codeDocs)
    const sheetDocs = mergeRecord('sheet', s.sheetDocs, snapshot.sheetDocs)

    // boards have no updatedAt: apply remote boards only for ids we don't
    // have locally (never clobber local board layouts silently)
    const boards = { ...s.boards }
    let boardOrder = s.boardOrder
    for (const [id, board] of Object.entries(snapshot.boards)) {
      if (!boards[id]) {
        boards[id] = board
        boardOrder = [...boardOrder, id]
      }
    }

    // asset metadata: add unknown assets (binaries fetched below)
    const assets = { ...s.assets }
    for (const [id, asset] of Object.entries(snapshot.assets)) {
      if (!assets[id]) assets[id] = asset
    }

    useStore.setState({
      projects,
      notes: notes.next,
      docs: docs.next,
      codeDocs: codeDocs.next,
      sheetDocs: sheetDocs.next,
      boards,
      boardOrder,
      assets,
    })
    // a pulled project is in `projects` but in no workspace — and the
    // project lists all filter on workspace membership, so without this it
    // stays invisible on this device however healthy the sync looks
    useStore.getState().adoptOrphanProjects()

    // fetch bodies for entities where remote won; back up local first when
    // the local copy had unpushed edits (conflict case)
    const pullBody = async (
      id: string,
      kind: Extract<SyncJobKind, 'doc' | 'sheet' | 'code'>,
      title: string,
      folder: string,
      name: string,
      json: boolean,
      remoteUpdatedAt: number,
      localUpdatedAt: number,
    ) => {
      const key = `download:${kind}:${id}`
      syncQueue.add({ key, kind, direction: 'download', label: title, file: name })
      /**
       * The backup fires when this device holds body edits Drive has never
       * seen — `hasUnpushedBody` says what that means and why it is measured
       * against `bodyPush` rather than against `lastSyncAt`.
       *
       * The test used to be `isConflict(bodyPush[id], remote, lastSyncAt)`,
       * which asks whether the body HAD been pushed since the last sync —
       * that is, whether Drive already has it. So the backup was written
       * exactly when it was pointless and skipped exactly when it mattered,
       * and the overwrite below destroyed the only copy of an offline edit.
       */
      const localBody = hasUnpushedBody(localUpdatedAt, this.meta.bodyPush[id] ?? 0)
        ? await storage.getDocument(id)
        : undefined
      if (localBody !== undefined) {
        // the rescue copy is a real file landing on Drive, so it gets a row
        // of its own rather than hiding inside the download that displaced it
        const backupName = `${id}.conflict-${Date.now()}.json`
        const backupKey = `upload:backup:${id}`
        syncQueue.add({
          key: backupKey,
          kind: 'backup',
          direction: 'upload',
          label: title,
          file: backupName,
        })
        await this.tracked(backupKey, (onProgress) =>
          drive.putFile(
            ['projects', projectId, folder],
            backupName,
            JSON.stringify(localBody),
            'application/json',
            undefined,
            onProgress,
          ),
        )
      }
      const meta = await drive.findFile(['projects', projectId, folder], name)
      if (!meta) {
        syncQueue.skip(key, 'missing-on-drive')
        return
      }
      const body = await this.tracked(key, (onProgress) =>
        json ? drive.downloadJson(meta.id, onProgress) : drive.downloadText(meta.id, onProgress),
      )
      await storage.putDocument(id, body)
      this.meta.bodyPush[id] = remoteUpdatedAt
      this.saveMeta()
    }

    for (const { id, localUpdatedAt } of docs.pulled) {
      const d = snapshot.docs[id]
      await pullBody(id, 'doc', d.title, 'documents', `${id}.json`, true, d.updatedAt, localUpdatedAt)
    }
    for (const { id, localUpdatedAt } of sheetDocs.pulled) {
      const sh = snapshot.sheetDocs[id]
      const name = `${id}.json`
      await pullBody(id, 'sheet', sh.title, 'spreadsheets', name, true, sh.updatedAt, localUpdatedAt)
    }
    for (const { id, localUpdatedAt } of codeDocs.pulled) {
      const c = snapshot.codeDocs[id]
      const name = `${id}.${c.extension || 'txt'}`
      await pullBody(id, 'code', c.title, 'code', name, false, c.updatedAt, localUpdatedAt)
    }

    // 3D scenes (28.16.3): newest wins, the losing side kept as a scene of its own
    if (snapshot.scenes && Object.keys(snapshot.scenes).length) {
      const { pullScenes } = await import('./sceneSync')
      const scenes = await pullScenes(drive, projectId, snapshot.scenes, this.meta, this.sceneHooks())
      for (const c of scenes) {
        conflicts.push(describeConflict('scene', { id: c.id, title: c.title, updatedAt: c.localUpdatedAt }, { id: c.id, updatedAt: c.remoteUpdatedAt }, c.resolution))
      }
    }

    // asset binaries we reference but don't have locally
    for (const [id, asset] of Object.entries(snapshot.assets)) {
      if (await openFrom(storage, id)) {
        if (!this.meta.uploadedAssets.includes(id)) this.meta.uploadedAssets.push(id)
        continue
      }
      await this.pullAsset(drive, projectId, id, asset)
    }
  }

  private async pullAsset(drive: GoogleDriveStorageProvider, projectId: string, id: string, asset: AssetDoc): Promise<void> {
    const file = `${id}${asset.ext ? `.${asset.ext}` : ''}`
    const key = `download:asset:${id}`
    syncQueue.add({ key, kind: 'asset', direction: 'download', label: asset.name, file, total: asset.size })
    const meta = await drive.findFile(['projects', projectId, 'assets'], file)
    if (!meta) { syncQueue.skip(key, 'missing-on-drive'); return }
    const blob = await this.tracked(key, (onProgress) => drive.downloadBlob(meta.id, onProgress))
    // The digest, not a Drive filename or a CRDT record, identifies the bytes.
    if (asset.sha256) {
      const { sha256OfBlob } = await import('@/lib/assets/contentHash')
      if ((asset.driveImported && blob.size !== asset.size) || (await sha256OfBlob(blob)) !== asset.sha256) {
        syncQueue.skip(key, 'not-the-recorded-file'); return
      }
    } else if (asset.driveImported) { syncQueue.skip(key, 'not-the-recorded-file'); return }
    await storage.putBlob(id, blob)
    announceAssetBytes(id)
    if (!this.meta.uploadedAssets.includes(id)) this.meta.uploadedAssets.push(id)
    this.saveMeta()
  }
}

/** The 3D scenes in the documents' mirror, with their project (28.16.3) — those in the trash too, as every other kind's record is sent. */
function scenesOf(s: Record<'drawings' | 'trashedDrawings', Record<string, DrawingSummary>>): [string, DrawingSummary][] {
  return Object.entries({ ...s.drawings, ...s.trashedDrawings }).filter(([, d]) => d.kind === 'scene')
}

/** App-wide singleton; started by AccountProvider after Google sign-in. */
export const syncEngine = new SyncEngine()
