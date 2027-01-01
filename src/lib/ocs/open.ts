import { newProjectId } from '@/lib/collab/claimStore'
import { currentIdentity } from '@/lib/collab/localIdentity'
import { creativeDocuments, type CreativeDocumentStore } from '@/lib/creative/core/persistence'
import type { CreativeDocumentMeta } from '@/lib/creative/core/document'
import { foldersOf } from '@/lib/dashboard/projectFolders'
import { nid } from '@/lib/id'
import { storage, type LocalStorageProvider } from '@/lib/storage/StorageProvider'
import { usePhotoStore } from '@/store/photoStore'
import { useStore } from '@/store/useStore'
import type { Board, Project } from '@/types/model'
import { ID, LISTS, OCS_FORMAT, OCS_VERSION, OcsError, type OcsManifest, type OcsProject, type OcsRecords } from './format'
import { DamagedZip, ZipReader, type Source } from './zip'

/**
 * An `.ocs` file, into this vault, as a new project: nothing that is here is
 * written over, and the same file can be opened twice (docs/ocs-format.md).
 */

const META = 'creative:meta:'
const PAYLOAD = 'creative:payload:'
const MOST_MANIFEST = 64 * 1024 * 1024
/** A text becomes one string, and a browser holds none longer than this. */
const MOST_TEXT = 512 * 1024 * 1024

export interface Opened {
  projects: string[]
  /** What arrived, and what the file says was not in it. */
  documents: number
  files: number
  missing: string[]
}

interface Places {
  storage: LocalStorageProvider
  drawings: CreativeDocumentStore
}

const isFull = (error: unknown) => typeof error === 'object' && error !== null && 'name' in error && /quota/i.test(String(error.name))

function asOcsError(error: unknown): unknown {
  if (error instanceof OcsError) return error
  if (isFull(error)) return new OcsError('full', error)
  if (error instanceof DamagedZip || error instanceof SyntaxError) return new OcsError('damaged', error)
  return error
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isText = (value: unknown): value is string => typeof value === 'string'

/** What is in the file, read and checked. Nothing is changed by it. */
export async function readManifest(source: Source): Promise<{ zip: ZipReader; manifest: OcsManifest }> {
  let zip: ZipReader
  try {
    zip = await ZipReader.open(source)
  } catch (error) {
    // one that begins as a zip and has no end was cut short; anything else is another kind of file
    const head = await source.read(0, Math.min(4, source.size)).catch(() => new Uint8Array())
    throw new OcsError(head[0] === 0x50 && head[1] === 0x4b ? 'damaged' : 'not-ocs', error)
  }
  if (!zip.has('manifest.json')) throw new OcsError('not-ocs')
  try {
    const manifest = JSON.parse(await zip.text('manifest.json', MOST_MANIFEST)) as OcsManifest
    if (!isObject(manifest) || manifest.format !== OCS_FORMAT) throw new OcsError('not-ocs')
    if (typeof manifest.version !== 'number' || manifest.version > OCS_VERSION) throw new OcsError('newer')
    const sound =
      Array.isArray(manifest.projects) &&
      manifest.projects.every(
        (p) =>
          isText(p?.id) && isText(p.records) && Array.isArray(p.docs) && Array.isArray(p.files) && Array.isArray(p.missing) &&
          [...p.docs, ...p.files].every((e) => isText(e?.key) && isText(e.path)),
      )
    if (!sound) throw new OcsError('damaged')
    return { zip, manifest }
  } catch (error) {
    throw asOcsError(error)
  }
}

/* ---------------- new ids ---------------- */

const isId = (text: string) => text.match(ID)?.[0] === text

class Ids {
  private readonly made = new Map<string, string>()
  /** Ids from before `nid`, like a seed's: one could be a word, so only a whole JSON string is one. */
  private readonly odd = new Map<string, string>()

  set(from: string, to: string): void {
    if (this.made.has(from) || this.odd.has(from)) return
    ;(isId(from) ? this.made : this.odd).set(from, to)
  }

  mint(from: string, prefix?: string): void {
    this.set(from, nid(prefix ?? (/^[a-z]+(?=_)/i.exec(from)?.[0] || 'id')))
  }

  /** Every id in a text, by its new name. */
  in(text: string): string {
    return text.replace(ID, (id) => this.made.get(id) ?? id)
  }

  inRecords(text: string): string {
    let out = this.in(text)
    for (const [from, to] of this.odd) out = out.replaceAll(JSON.stringify(from), JSON.stringify(to))
    return out
  }

  of(id: string): string {
    return this.odd.get(id) ?? this.in(id)
  }
}

/** The records of a project from a file, which could be anybody's: what is not a record is left out. */
function soundRecords(value: unknown): OcsRecords {
  if (!isObject(value) || !isObject(value.project) || !isText(value.project.id)) throw new OcsError('damaged')
  const records = value as unknown as OcsRecords
  for (const list of LISTS) {
    const found: unknown = records[list]
    ;(records as unknown as Record<string, unknown>)[list] = Array.isArray(found) ? found.filter((r) => isObject(r) && isText(r.id)) : []
  }
  records.boards = records.boards.map((b) => ({
    ...b,
    nodes: Array.isArray(b.nodes) ? b.nodes.filter((n) => isObject(n) && isText(n.id) && isObject(n.data) && isObject(n.position)) : [],
    edges: Array.isArray(b.edges) ? b.edges.filter((e) => isObject(e) && isText(e.id)) : [],
  }))
  return records
}

/* ---------------- one project ---------------- */

interface Ready {
  from: OcsProject
  records: OcsRecords
  documents: number
  files: number
}

/** Everything of a project but its records, which are what make it appear. `undo` takes it away again. */
async function bring(zip: ZipReader, from: OcsProject, to: Places, undo: (() => Promise<unknown>)[]): Promise<Ready> {
  const text = await zip.text(from.records, MOST_TEXT)
  const was = soundRecords(JSON.parse(text))
  const ids = new Ids()
  ids.set(was.project.id, newProjectId())
  for (const list of LISTS) for (const { id } of was[list]) ids.mint(id)
  for (const board of was.boards) for (const { id } of [...board.nodes, ...board.edges]) if (isId(id)) ids.mint(id)
  for (const { key } of from.docs) if (key.startsWith(META)) ids.mint(key.slice(META.length), 'cdoc')

  const records = soundRecords(JSON.parse(ids.inRecords(text)))
  const code = new Set(was.codeDocs.map((c) => c.id))
  const own = new Set([...was.docs, ...was.sheetDocs, ...was.presentDocs, ...was.codeDocs].map((d) => d.id))

  const drawings = new Map<string, { meta?: CreativeDocumentMeta; payload?: { schema: number; raw: unknown } }>()
  let documents = was.notes.length + was.boards.length
  for (const { key, path } of from.docs) {
    const stored = await zip.text(path, MOST_TEXT)
    // the text of a code file is its author's: an id in it may be one of theirs
    const body = JSON.parse(code.has(key) ? stored : own.has(key) ? ids.inRecords(stored) : ids.in(stored)) as unknown
    const [kind] = [META, PAYLOAD].filter((prefix) => key.startsWith(prefix))
    if (!kind) {
      const name = own.has(key) ? ids.of(key) : ids.in(key)
      undo.push(() => to.storage.deleteDocument(name))
      await to.storage.putDocument(name, body)
      if (own.has(key)) documents++
      continue
    }
    // the two halves of a drawing are written together
    const id = ids.in(key.slice(kind.length))
    const drawing = { ...drawings.get(id), ...(kind === META ? { meta: body as CreativeDocumentMeta } : { payload: body as { schema: number; raw: unknown } }) }
    drawings.set(id, drawing)
    if (!drawing.meta || !drawing.payload) continue
    drawings.delete(id)
    undo.push(() => to.drawings.delete(id))
    await to.drawings.put({ meta: { ...drawing.meta, id, payloadSchema: drawing.payload.schema }, payload: drawing.payload.raw })
    documents++
  }
  for (const { key, path, type } of from.files) {
    const name = ids.of(key)
    const already = name === key && (await to.storage.getBlob(name))
    const file = await zip.file(path, isText(type) ? type : '')
    // named by its content, and here already: it is another project's too, and not this one's to take away
    if (already) continue
    undo.push(() => to.storage.deleteBlob(name))
    await to.storage.putBlob(name, file)
  }
  return { from, records, documents, files: from.files.length }
}

/* ---------------- into the lists ---------------- */

function appear(ready: readonly Ready[]): string[] {
  const creator = currentIdentity()
  const now = Date.now()
  const made: string[] = []
  for (const { from, records } of ready) {
    const id = records.project.id
    made.push(id)
    const project: Project = {
      ...records.project,
      name: isText(records.project.name) && records.project.name.trim() ? records.project.name : 'Lattice',
      description: isText(records.project.description) ? records.project.description : '',
      icon: isText(records.project.icon) ? records.project.icon : '📁',
      color: records.project.color ?? 'blue',
      createdAt: records.project.createdAt || now,
      updatedAt: now,
      archived: !!records.project.archived,
      starred: !!records.project.starred,
      createdBy: { userId: creator.userId, email: creator.email.trim().toLowerCase(), name: creator.name, avatarUrl: creator.avatarUrl },
      storageRoot: `projects/${id}`,
      settings: isObject(records.project.settings) ? records.project.settings : {},
    }
    if (records.photo) usePhotoStore.setState((s) => ({ scenes: { ...s.scenes, [id]: records.photo! } }))
    const mine = <T extends { id: string }>(list: readonly T[]) => Object.fromEntries(list.map((r) => [r.id, { ...r, projectId: id }]))
    useStore.setState((s) => {
      // several projects go back where they were; one goes where the person is
      const several = ready.length > 1
      const wanted = several && from.workspace ? Object.values(s.workspaces).find((ws) => ws.name === from.workspace) : undefined
      const target = wanted ?? s.workspaces[s.activeWorkspaceId] ?? Object.values(s.workspaces)[0]
      const folders = foldersOf(target)
      const folder = several && from.folder ? folders.find((f) => f.name === from.folder) : undefined
      const filed = folder
        ? folders.map((f) => (f === folder ? { ...f, projectIds: [...f.projectIds, id] } : f))
        : several && from.folder
          ? [...folders, { id: nid('pfold'), name: from.folder, projectIds: [id], createdAt: now }]
          : folders
      return {
        projects: { ...s.projects, [id]: project },
        folders: { ...s.folders, ...mine(records.folders) },
        boards: { ...s.boards, ...(mine(records.boards) as Record<string, Board>) },
        boardOrder: [...s.boardOrder, ...records.boards.map((b) => b.id)],
        notes: { ...s.notes, ...mine(records.notes) },
        docs: { ...s.docs, ...mine(records.docs) },
        sheetDocs: { ...s.sheetDocs, ...mine(records.sheetDocs) },
        presentDocs: { ...s.presentDocs, ...mine(records.presentDocs) },
        codeDocs: { ...s.codeDocs, ...mine(records.codeDocs) },
        assets: { ...s.assets, ...mine(records.assets) },
        workspaces: target
          ? { ...s.workspaces, [target.id]: { ...target, projectIds: [...target.projectIds, id], ...(filed.length ? { folders: filed } : {}), updatedAt: now } }
          : s.workspaces,
      }
    })
  }
  return made
}

/** Workspaces the file names and this vault has not. */
function makeWorkspaces(projects: readonly OcsProject[]): void {
  if (projects.length < 2) return
  for (const name of new Set(projects.map((p) => p.workspace).filter(isText))) {
    const s = useStore.getState()
    if (!Object.values(s.workspaces).some((ws) => ws.name === name)) s.createWorkspace({ name })
  }
}

/** Open the file. Refused whole when any of it does not read: what had arrived is taken away again. */
export async function openOcs(source: Source, to: Places = { storage, drawings: creativeDocuments }): Promise<Opened> {
  const { zip, manifest } = await readManifest(source)
  const undo: (() => Promise<unknown>)[] = []
  try {
    const ready: Ready[] = []
    for (const project of manifest.projects) ready.push(await bring(zip, project, to, undo))
    makeWorkspaces(manifest.projects)
    return {
      projects: appear(ready),
      documents: ready.reduce((n, r) => n + r.documents, 0),
      files: ready.reduce((n, r) => n + r.files, 0),
      missing: manifest.projects.flatMap((p) => p.missing.filter(isText)),
    }
  } catch (error) {
    for (const back of undo.reverse()) await back().catch(() => {})
    throw asOcsError(error)
  }
}

export const fromFile = (file: Blob): Source => ({
  size: file.size,
  read: async (start, end) => new Uint8Array(await file.slice(start, end).arrayBuffer()),
})
