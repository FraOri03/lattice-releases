import { creativeDocuments, isCopyScope, type CreativeDocumentStore } from '@/lib/creative/core/persistence'
import type { CreativeDocumentMeta } from '@/lib/creative/core/document'
import { env } from '@/lib/env'
import { foldersOf } from '@/lib/dashboard/projectFolders'
import { cutOf, openFrom, type FileBytes } from '@/lib/storage/fileBytes'
import { storage, type LocalStorageProvider } from '@/lib/storage/StorageProvider'
import { usePhotoStore } from '@/store/photoStore'
import { useStore } from '@/store/useStore'
import type { AppState } from '@/store/appState'
import type { AssetDoc } from '@/types/model'
import type { PhotoSceneSnapshot } from '@/types/photo'
import { OCS_FORMAT, OCS_MIME, OCS_VERSION, type OcsManifest, type OcsProject, type OcsRecords } from './format'
import { ZipWriter, type Sink, type Source } from './zip'

/**
 * A project, into an `.ocs` file.
 *
 * What goes in is found by what the project **refers to**, and not by a list of
 * the tools: its records first, then the text of its files and drawings, then
 * every stored thing whose name appears in those. A tool that starts keeping a
 * new kind of thing is in the file without this being told.
 */

const META = 'creative:meta:'
const PAYLOAD = 'creative:payload:'
/** Never in the file: the envelopes and payloads are written by name, the rest belongs to the device. */
const NOT_BY_REFERENCE = /^(?:creative:(?:meta|payload|index)|version:|crdt-)/
/** Made again from the film. */
const MADE_OF_A_FILM = /^media-(?:poster|peaks|strip|proxy)-/
/** The last word of a stored name: an id or a digest, and what is looked for in the texts. */
const LAST_WORD = /[A-Za-z0-9_]+$/
const WORDS = /[A-Za-z0-9_]{6,}/g
/** A file named in full by what uses it: the ones it can be said are missing. */
const NAMED_FILE = /\b(?:image|font|icc)-[0-9a-f]{32,}\b/g
const DRAWING = /cdoc_[A-Za-z0-9]+/

export interface Shelves {
  state: AppState
  photo: (projectId: string) => PhotoSceneSnapshot | undefined
  storage: LocalStorageProvider
  drawings: CreativeDocumentStore
  /** The bytes of an asset that is not on this device; `null` when they cannot be had. */
  fetch: (asset: AssetDoc) => Promise<FileBytes | null>
}

/** The scene of the Photo Planner: the one on screen is ahead of the ones put away. */
export function photoSceneOf(projectId: string): PhotoSceneSnapshot | undefined {
  const s = usePhotoStore.getState()
  if (s.projectId !== projectId) return s.scenes[projectId]
  return { shots: s.shots, activeShotId: s.activeShotId, room: s.room, customAssets: s.customAssets }
}

async function fromTheBucket(asset: AssetDoc): Promise<FileBytes | null> {
  if (!asset.remote) return null
  const { copyFromBucket } = await import('@/lib/assets/remoteCopy')
  const copy = await copyFromBucket(asset.id, asset, null)
  return 'blob' in copy ? copy.blob : null
}

export const shelves = (): Shelves => ({ state: useStore.getState(), photo: photoSceneOf, storage, drawings: creativeDocuments, fetch: fromTheBucket })

const without = <T extends object>(record: T, ...fields: string[]): T => Object.fromEntries(Object.entries(record).filter(([k]) => !fields.includes(k))) as T

/** What is the project's in the store, without what belongs to the people and to the device. */
export function recordsOf(projectId: string, { state, photo }: Pick<Shelves, 'state' | 'photo'>): OcsRecords {
  const mine = <T extends { projectId?: string; deletedAt?: number }>(list: Record<string, T>, kept: (record: T) => boolean = (r) => !r.deletedAt) =>
    Object.values(list)
      .filter((r) => r.projectId === projectId && kept(r))
      .map((r) => without(r, 'deletedBy'))
  const project = state.projects[projectId]
  const records: OcsRecords = {
    project: {
      ...without(project, 'createdBy', 'deletedBy', 'deletedAt', 'lifecycleAt', 'pendingBootstrap', 'starter', 'storageRoot'),
      settings: without(project.settings ?? {}, 'github'),
    },
    folders: mine(state.folders),
    boards: [],
    notes: mine(state.notes),
    docs: mine(state.docs).map((d) => ({ ...without(d, 'driveExport'), ...(d.lastEdit ? { lastEdit: without(d.lastEdit, 'by') } : {}) })),
    sheetDocs: mine(state.sheetDocs),
    presentDocs: mine(state.presentDocs),
    codeDocs: mine(state.codeDocs),
    // in the trash too, for now: one that is still used somewhere goes in (`writeProject`)
    assets: mine(state.assets, () => true).map((a) => without(a, 'remote', 'driveImported')),
  }
  const order = new Map(state.boardOrder.map((id, at) => [id, at]))
  records.boards = mine(state.boards).sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
  const scene = photo(projectId)
  if (scene?.shots.length) records.photo = scene
  return records
}

/** The project's drawings, and the copies they keep of others (`copyScope`), and of those. */
export async function drawingsOf(projectId: string, drawings: CreativeDocumentStore): Promise<CreativeDocumentMeta[]> {
  const all = (await drawings.listAll()).filter((m) => !m.trash?.in)
  const mine = all.filter((m) => m.projectId === projectId)
  const copies = all.filter((m) => isCopyScope(m.projectId) && m.projectId.startsWith(`${projectId}~`))
  const ids = new Set(mine.map((m) => m.id))
  for (let found = true; found; ) {
    found = false
    for (const copy of copies) {
      if (ids.has(copy.id) || !ids.has(copy.projectId.slice(copy.projectId.lastIndexOf('~') + 1))) continue
      ids.add(copy.id)
      mine.push(copy)
      found = true
    }
  }
  return mine
}

/** Names as they are written in the archive: nothing a file system refuses, and no two the same on a disk that does not tell case. */
function pathsIn(folder: string) {
  const taken = new Set<string>()
  return (key: string, ext: string) => {
    const name = key.replace(/:/g, '/').replace(/[^\w./-]+/g, '-').replace(/(^|\/)\.+/g, '$1')
    let path = `${folder}/${name}${ext}`
    for (let n = 2; taken.has(path.toLowerCase()); n++) path = `${folder}/${name}-${n}${ext}`
    taken.add(path.toLowerCase())
    return path
  }
}

const EXT: Record<string, string> = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg', 'image/avif': '.avif',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov', 'audio/mpeg': '.mp3', 'audio/wav': '.wav', 'audio/mp4': '.m4a',
  'application/pdf': '.pdf', 'font/ttf': '.ttf', 'application/vnd.iccprofile': '.icc',
}
const extOf = (type: string, asset?: AssetDoc) => (asset && /^\w{1,8}$/.test(asset.ext) ? `.${asset.ext}` : (EXT[type.split(';')[0]] ?? ''))

const sourceOf = (file: FileBytes): Source => ({
  size: file.size,
  read: async (start, end) => new Uint8Array(await (await cutOf(file, start, end)).arrayBuffer()),
})

/** One project into the archive. Returns what the manifest says of it. */
async function writeProject(zip: ZipWriter, projectId: string, from: Shelves): Promise<OcsProject> {
  const { state, storage, drawings } = from
  const root = `projects/${projectId.replace(/[^\w-]/g, '-')}`
  const docPath = pathsIn(`${root}/docs`)
  const filePath = pathsIn(`${root}/files`)
  const records = recordsOf(projectId, from)
  const out: OcsProject = { id: projectId, name: records.project.name, records: `${root}/project.json`, docs: [], files: [], missing: [] }
  const workspace = Object.values(state.workspaces).find((ws) => ws.projectIds.includes(projectId))
  if (workspace) out.workspace = workspace.name
  const folder = foldersOf(workspace).find((f) => f.projectIds.includes(projectId))
  if (folder) out.folder = folder.name

  /* what is looked for in the texts, by its last word */
  const byWord = new Map<string, string[]>()
  const docKeys = (await storage.keys('docs')).filter((key) => !NOT_BY_REFERENCE.test(key))
  const fileKeys = (await storage.keys('blobs')).filter((key) => !NOT_BY_REFERENCE.test(key) && !MADE_OF_A_FILM.test(key))
  for (const key of [...docKeys, ...fileKeys, ...records.assets.map((a) => a.id)]) {
    const word = LAST_WORD.exec(key)?.[0]
    if (word && word.length >= 6) byWord.set(word, [...(byWord.get(word) ?? []), key])
  }
  const seen = new Set<string>()
  const named = new Set<string>()
  const look = (text: string) => {
    for (const [word] of text.matchAll(WORDS)) if (byWord.has(word)) seen.add(word)
    for (const [file] of text.matchAll(NAMED_FILE)) named.add(file)
  }

  const written = new Set<string>()
  const writeDoc = async (key: string, text: string) => {
    written.add(key)
    look(text)
    const path = docPath(key, '.json')
    await zip.text(path, text)
    out.docs.push({ key, path })
  }

  const live = { ...records, assets: records.assets.filter((a) => !a.deletedAt) }
  look(JSON.stringify(live))

  const metas = await drawingsOf(projectId, drawings)
  const drawingIds = new Set(metas.map((m) => m.id))
  for (const meta of metas) {
    await writeDoc(META + meta.id, JSON.stringify(without(meta, 'sync', 'trash')))
    const payload = await drawings.payload(meta.id)
    if (payload) await writeDoc(PAYLOAD + meta.id, JSON.stringify(payload))
    else out.missing.push(PAYLOAD + meta.id)
  }
  for (const { id } of [...records.docs, ...records.sheetDocs, ...records.presentDocs, ...records.codeDocs]) {
    const body = await storage.getDocument(id)
    if (body === undefined) out.missing.push(id)
    else await writeDoc(id, JSON.stringify(body))
  }

  /** A name with a drawing's in it is that drawing's: two of them can have the same tile. */
  const ours = (key: string) => {
    const drawing = DRAWING.exec(key)?.[0]
    return !drawing || drawingIds.has(drawing)
  }
  const referred = (key: string) => key.endsWith(`:${projectId}`) || (seen.has(LAST_WORD.exec(key)?.[0] ?? '') && ours(key))
  // what is found refers to more in its turn, until nothing new is
  for (let found = true; found; ) {
    found = false
    for (const key of docKeys) {
      if (written.has(key) || !referred(key)) continue
      written.add(key)
      const body = await storage.getDocument(key)
      // a file of another project that this one only mentions stays there
      if (body === undefined || (key in state.docs || key in state.sheetDocs || key in state.presentDocs || key in state.codeDocs)) continue
      await writeDoc(key, JSON.stringify(body))
      found = true
    }
  }

  /* the files */
  const assets = new Map(records.assets.map((a) => [a.id, a]))
  const used = new Set(fileKeys.filter(referred))
  // an asset of another project that something here uses comes along, as one of this project's
  for (const id of used) if (!assets.has(id) && state.assets[id]) assets.set(id, without(state.assets[id], 'remote', 'driveImported', 'deletedBy', 'folderId'))
  records.assets = [...assets.values()].filter((a) => !a.deletedAt || seen.has(a.id)).map((a) => ({ ...a, projectId }))
  for (const key of new Set([...records.assets.map((a) => a.id), ...used])) {
    const asset = assets.get(key)
    const file = (await openFrom(storage, key)) ?? (asset && state.assets[key] ? await from.fetch(state.assets[key]) : null)
    if (!file) {
      out.missing.push(asset?.name ?? key)
      continue
    }
    const type = file.type || asset?.mime || ''
    const path = filePath(key, extOf(type, asset))
    await zip.file(path, sourceOf(file))
    out.files.push({ key, path, type, size: file.size })
  }
  const here = new Set(fileKeys)
  for (const file of named) if (!here.has(file)) out.missing.push(file)

  await zip.text(out.records, JSON.stringify(records))
  return out
}

/** Every project that is not in the trash, in the order of their workspaces. */
export function allProjects(state: AppState = useStore.getState()): string[] {
  const ids = [...new Set([...Object.values(state.workspaces).flatMap((ws) => ws.projectIds), ...Object.keys(state.projects)])]
  return ids.filter((id) => state.projects[id] && !state.projects[id].deletedAt && !state.projects[id].pendingBootstrap)
}

export interface Written {
  manifest: OcsManifest
  size: number
}

/** The whole file, handed to `sink` from the first byte to the last. */
export async function writeOcs(projectIds: readonly string[], sink: Sink, from: Shelves = shelves()): Promise<Written> {
  const zip = new ZipWriter(sink)
  await zip.text('mimetype', OCS_MIME, false)
  const manifest: OcsManifest = { format: OCS_FORMAT, version: OCS_VERSION, savedAt: Date.now(), app: env.appVersion, projects: [] }
  for (const id of projectIds) if (from.state.projects[id]) manifest.projects.push(await writeProject(zip, id, from))
  await zip.text('manifest.json', JSON.stringify(manifest))
  return { manifest, size: await zip.close() }
}
