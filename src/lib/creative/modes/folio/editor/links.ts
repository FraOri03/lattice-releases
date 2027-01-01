import type { CreativeReference } from '../../../core/document'
import { creativeAssets } from '../../../services/assets'
import { creativeImages } from '../../../services/images'
import { readImageInfo } from '../../../services/imageInfo'
import { linkStatus, type LinkRow } from '../../../services/links'
import { digest } from '../../../services/projectFonts'
import { masterName, resolveFrame } from '../model/masters'
import { editDomains } from '../model/overrides'
import { batch, type FolioPatch } from '../model/patch'
import { paginate } from '../model/spreads'
import { isFrame, isMaster, isPage, type DocumentSource, type FolioPayload, type FolioSetup, type FolioTree, type FrameImage } from '../model/types'
import type { FolioEditor } from './editor'
import { inPlaceOf, printedPpi } from './images'
import { documentPicture, documentPixels, followsOriginal, type LiveChoice } from './live'
import { libraryPicture, linkFile, outlineAgain, readPicture, type PictureFile } from './pictures'

/**
 * What a publication's pictures come from (29.8), in the shared presentation of
 * 25.6: a row for every file at every version placed, with where it is printed,
 * how finely, and what can be done about it.
 *
 * A picture on a master is one placement, however many pages show it. A page's
 * version of a master's item that has not changed the picture is measured — it
 * may be printed larger — and never edited: it follows the master.
 */

export interface PlacedPicture {
  frameId: string
  image: FrameImage
  /** The frame has this picture itself, and not through its master. */
  own: boolean
  ppi: number
  pageId: string
  /** The page's number, or the master's name. */
  page: string
  masterId: string | null
}

export interface FolioLink {
  row: LinkRow
  assetId: string | null
  /** The document of the project it is, placed live (29.9); null for a file. */
  document: DocumentSource | null
  blobId: string
  placed: number
  /** The library's newest version; 0 when it has none. */
  latest: number
  pictures: PlacedPicture[]
  /** The lowest resolution it is printed at. */
  ppi: number
}

const PLACED = new WeakMap<FolioTree, { setup: FolioSetup; list: readonly PlacedPicture[] }>()

/** Every picture there is on a page or a master, in the order the pages are read in; pages that have not changed answer from what they were. */
export function placedPictures(p: FolioPayload): readonly PlacedPicture[] {
  const have = PLACED.get(p.tree)
  if (have?.setup === p.setup) return have.list
  const { byId } = paginate(p)
  const out: (PlacedPicture & { at: number })[] = []
  for (const o of Object.values(p.tree.objects)) {
    if (!isFrame(o) || o.domain.override?.removed || !o.parentId) continue
    const f = resolveFrame(p.tree, o)
    const { image } = f.domain
    if (!image || f.domain.content !== 'image') continue
    const placed = byId.get(o.parentId)
    const page = p.tree.objects[o.parentId]
    const master = isPage(page) && page.parentId ? p.tree.objects[page.parentId] : undefined
    const { override } = o.domain
    // a master's pages come after the document's
    out.push({ frameId: o.id, image, own: !override || override.keys.includes('image'), ppi: printedPpi(image, f.transform), pageId: o.parentId, page: placed ? placed.label : isMaster(master) ? masterName(p.tree, master.id) : '', masterId: isMaster(master) ? master.id : null, at: placed?.index ?? Infinity })
  }
  out.sort((a, b) => (a.at === b.at ? (a.frameId < b.frameId ? -1 : 1) : a.at - b.at))
  PLACED.set(p.tree, { setup: p.setup, list: out })
  return out
}

/** What is known of the documents a publication places. One of another project is not this one's to show: it is there, and not readable from here. Null: looked for, and not there. */
export type DocumentFacts = ReadonlyMap<string, { title: string; modifiedAt: number; readable: boolean } | null>

const documentKey = (s: DocumentSource) => `document:${s.documentId}/${s.view ?? ''}/${s.layers?.join(',') ?? '*'}@${s.seenAt}`

/**
 * Every file and document placed, by version: what is wrong first, then by name.
 * While the project's library, or a document, is still being looked for, it is
 * not called missing.
 */
export function folioFiles(p: FolioPayload, libraryRead = true, documents: DocumentFacts = new Map()): FolioLink[] {
  const groups = new Map<string, PlacedPicture[]>()
  for (const q of placedPictures(p)) {
    const { source } = q.image
    const key = source.kind === 'linked' ? `asset:${source.assetId}@${source.version}` : source.kind === 'document' ? documentKey(source) : `embedded:${source.blobId}`
    const list = groups.get(key)
    if (list) list.push(q)
    else groups.set(key, [q])
  }
  const out = [...groups].map(([id, pictures]): FolioLink => {
    const { source, name } = pictures[0].image
    const ppi = Math.min(...pictures.map((q) => q.ppi))
    const gone = creativeImages.info(source.blobId) === null
    const refused = gone && creativeImages.refused(source.blobId)
    if (source.kind === 'document') {
      const facts = documents?.get(source.documentId)
      const reference: CreativeReference = { id, target: { type: 'document', documentId: source.documentId }, seenAt: source.seenAt, mode: 'link' }
      const status = linkStatus(reference, facts !== undefined ? facts && { exists: true, readable: facts.readable, modifiedAt: facts.modifiedAt } || undefined : { exists: true, readable: true, modifiedAt: source.seenAt })
      const title = facts?.title && source.viewName ? `${facts.title} — ${source.viewName}` : facts?.title
      return { row: { reference, status, name: status === 'forbidden' ? null : (title ?? name) }, assetId: null, document: source, blobId: source.blobId, placed: 0, latest: 0, pictures, ppi }
    }
    if (source.kind === 'embedded') {
      const reference: CreativeReference = { id, target: { type: 'object', documentId: '', objectId: pictures[0].frameId }, seenAt: 0, mode: 'flattened' }
      return { row: { reference, status: refused ? 'forbidden' : gone ? 'missing' : 'flattened', name }, assetId: null, document: null, blobId: source.blobId, placed: 0, latest: 0, pictures, ppi }
    }
    const asset = creativeAssets.get(source.assetId)
    const latest = creativeAssets.latestVersion(source.assetId)?.version ?? 0
    const reference: CreativeReference = { id, target: { type: 'asset', assetId: source.assetId }, seenAt: source.version, mode: 'link' }
    // a file the library no longer lists is still whole here while its bytes are, but nothing will ever update it
    const status = linkStatus(reference, gone && !refused ? undefined : asset || refused || !libraryRead ? { exists: true, readable: !refused, modifiedAt: latest || source.version } : undefined)
    return { row: { reference, status, name: asset?.name ?? name }, assetId: source.assetId, document: null, blobId: source.blobId, placed: source.version, latest, pictures, ppi }
  })
  const rank = { missing: 0, forbidden: 1, stale: 2, current: 3, flattened: 3 }
  return out.sort((a, b) => rank[a.row.status] - rank[b.row.status] || (a.row.name ?? '').localeCompare(b.row.name ?? '') || a.placed - b.placed)
}

/** Another picture where a file is placed, in every frame that has it itself. */
async function replaced(p: FolioPayload, link: FolioLink, next: FrameImage): Promise<FolioPatch | null> {
  const own = link.pictures.filter((q) => q.own)
  // the outline is the picture's, and frames that show it alike share it
  const outlines = new Map<unknown, FrameImage>()
  for (const q of own) if (!outlines.has(q.image.outline)) outlines.set(q.image.outline, await outlineAgain(q.image, next))
  return editDomains(p, own.map((q) => q.frameId), (d) => (d.image ? { image: inPlaceOf(d.image, outlines.get(d.image.outline) ?? next, d) } : {}))
}

/** Several files' changes as one step. The document may have moved on while they were read: each is found again in what it is now. */
async function change(editor: FolioEditor, links: readonly FolioLink[], label: string, next: (link: FolioLink) => Promise<FrameImage | null>): Promise<string[]> {
  const read: { id: string; image: FrameImage }[] = []
  for (const link of links) {
    const image = await next(link)
    if (image) read.push({ id: link.row.reference.id, image })
  }
  const p = editor.payload
  if (!p || !editor.canEdit || !read.length) return []
  const now = new Map(folioFiles(p).map((l) => [l.row.reference.id, l]))
  const patches: FolioPatch[] = []
  const done: string[] = []
  for (const { id, image } of read) {
    const link = now.get(id)
    // files are of different frames, so their patches do not meet
    const patch = link ? await replaced(p, link, image) : null
    if (!patch) continue
    patches.push(patch)
    done.push(id)
  }
  if (editor.payload !== p) return change(editor, links, label, next)
  return editor.apply(batch(patches), label) ? done : []
}

/** A document placed, as it is now: the same part of it, the same layers. Null when it cannot be drawn. */
async function drawnAgain(source: LiveChoice): Promise<FrameImage | null> {
  const made = await documentPicture(source)
  return 'image' in made ? made.image : null
}

/** Bring files to the library's newest version, and documents to what they are now. Returns how many were. */
export async function updateLinks(editor: FolioEditor, links: readonly FolioLink[]): Promise<number> {
  const stale = links.filter((l) => l.row.status === 'stale' && (l.assetId || l.document))
  const done = await change(editor, stale, editor.text.updateLinks, (l) => (l.document ? drawnAgain(l.document) : libraryPicture(l.assetId!)))
  if (done.length < stale.length) editor.say('notUpdated', String(stale.length - done.length))
  return done.length
}

/** Point a file's placements at another of the library's. */
export const relinkTo = async (editor: FolioEditor, link: FolioLink, assetId: string): Promise<boolean> => (await change(editor, [link], editor.text.relink, () => libraryPicture(assetId))).length > 0

/** Point placements at another document of the project, or at another part of the one they show. */
export async function relinkToDocument(editor: FolioEditor, link: FolioLink, choice: LiveChoice): Promise<boolean> {
  return (await change(editor, [link], editor.text.relink, () => drawnAgain(choice))).length > 0
}

/** What was opened from here to be edited is taken in as it became, without being asked for: the round trip needs no re-import. */
export async function followOriginals(editor: FolioEditor, now = Date.now()): Promise<number> {
  const { documentId } = editor
  if (!documentId || !editor.canEdit) return 0
  const back = editor.files().filter((l) => l.document && l.row.status === 'stale' && followsOriginal(documentId, l.document.documentId, now))
  return back.length ? updateLinks(editor, back) : 0
}

/** Point a file's placements at a file chosen from the machine. The very same file is put back where it was missing, and nothing else changes. */
export async function relinkFile(editor: FolioEditor, link: FolioLink, file: PictureFile): Promise<boolean> {
  if (await restored(link, file)) return true
  return (await change(editor, [link], editor.text.relink, () => readPicture(editor.projectId, file, link.assetId || link.document ? 'link' : 'embed'))).length > 0
}

/** The bytes a placement was missing, kept again. */
async function restored(link: FolioLink, file: PictureFile): Promise<boolean> {
  // one the library does not list has to be listed again, which is relinking it
  if (link.assetId && !creativeAssets.get(link.assetId)) return false
  if (link.document || link.blobId !== `image-${await digest(file.bytes.slice().buffer as ArrayBuffer)}`) return false
  await creativeImages.put(file.bytes, file.type, { keepPixels: false })
  return true
}

const plain = (name: string) => name.normalize('NFC').toLowerCase()
const stem = (name: string) => plain(name).replace(/\.[^.]+$/, '')

export interface FolderResult {
  relinked: number
  notFound: string[]
}

/**
 * Relink to a folder: every missing file is looked for in it by name. One that
 * is the same file is put back; one that is not is a new version of it, since
 * it is what goes by that name now — for every document that places it.
 */
export async function relinkFolder(editor: FolioEditor, links: readonly FolioLink[], files: readonly { name: string; read: () => Promise<PictureFile> }[]): Promise<FolderResult> {
  const byName = new Map<string, (typeof files)[number]>()
  const byStem = new Map<string, (typeof files)[number]>()
  for (const f of files) {
    if (!byName.has(plain(f.name))) byName.set(plain(f.name), f)
    if (!byStem.has(stem(f.name))) byStem.set(stem(f.name), f)
  }
  const missing = links.filter((l) => l.row.status === 'missing')
  const notFound: string[] = []
  const change_: FolioLink[] = []
  const found = new Map<string, PictureFile>()
  let relinked = 0
  for (const link of missing) {
    // what it was called when it was placed, or what the library calls it now
    const names = [link.pictures[0].image.name, link.row.name ?? ''].filter(Boolean)
    const hit = names.map((n) => byName.get(plain(n))).find(Boolean) ?? names.map((n) => byStem.get(stem(n))).find(Boolean)
    const file = await hit?.read()
    if (!file) notFound.push(link.row.name ?? names[0] ?? '')
    else if (await restored(link, file)) relinked++
    else {
      change_.push(link)
      found.set(link.row.reference.id, file)
    }
  }
  const done = await change(editor, change_, editor.text.relink, async (link) => {
    const file = found.get(link.row.reference.id)!
    try {
      if (link.assetId && creativeAssets.get(link.assetId)) {
        await newVersion(link.assetId, file)
        return await libraryPicture(link.assetId)
      }
      return await readPicture(editor.projectId, file, link.assetId ? 'link' : 'embed')
    } catch {
      // the name was right and the file is not a picture
      return null
    }
  })
  relinked += done.length
  for (const l of change_) if (!done.includes(l.row.reference.id)) notFound.push(l.row.name ?? '')
  return { relinked, notFound }
}

/** A newer version of a file of the library: every placement of it, here and in every other document, says it is modified until it is updated. Throws `ImageError`. */
export async function newVersion(assetId: string, file: PictureFile, now = Date.now()): Promise<number | null> {
  const stored = await creativeImages.put(file.bytes, file.type, { keepPixels: false })
  // the same file again is no new version
  const latest = creativeAssets.latestVersion(assetId)
  if (latest?.hash === stored.hash) return latest.version
  return creativeAssets.addVersion(assetId, { hash: stored.hash, bytes: stored.bytes, createdAt: now })?.version ?? null
}

/** The resolution a document is embedded at: what a printer asks of a picture. */
const EMBED_PPI = 300

/**
 * A live document kept as the pixels it prints with, linked to nothing from now
 * on. Its lines are not kept, nor its spot inks: the panel says so before it is
 * asked for. One that is not here to be drawn keeps the picture it last showed.
 */
async function embedDocument(editor: FolioEditor, link: FolioLink): Promise<boolean> {
  const own = link.pictures.filter((q) => q.own)
  const p = editor.payload
  if (!p || !own.length) return false
  // the largest it is printed anywhere: every placement of it shares the pixels
  const printed = Math.max(...own.map((q) => 72 / Math.max(printedPpi({ scaleX: q.image.scaleX, scaleY: q.image.scaleY }, p.tree.objects[q.frameId].transform), 1e-6)))
  const png = link.row.status === 'current' ? await documentPixels(own[0].image, EMBED_PPI, printed).catch(() => null) : null
  const blobId = png ? (await creativeImages.put(png, 'image/png', { keepPixels: false })).blobId : link.blobId
  const info = png ? readImageInfo(png) : creativeImages.info(link.blobId)
  if (!info?.width || !info.height) return false
  const image: FrameImage = { ...own[0].image, source: { kind: 'embedded', blobId }, width: info.width, height: info.height }
  return (await change(editor, [link], editor.text.embed, async () => image)).length > 0
}

/** Keep a linked picture in the publication, linked to nothing from now on. */
export function embedLink(editor: FolioEditor, link: FolioLink): boolean | Promise<boolean> {
  if (link.document) return embedDocument(editor, link)
  const p = editor.payload
  return !!p && !!link.assetId && editor.apply(editDomains(p, link.pictures.filter((q) => q.own).map((q) => q.frameId), (d) => (d.image ? { image: { ...d.image, source: { kind: 'embedded', blobId: d.image.source.blobId } } } : {})), editor.text.embed)
}

/** Put an embedded picture in the project's library, and link to it there. */
export async function linkEmbedded(editor: FolioEditor, link: FolioLink): Promise<boolean> {
  const file = link.assetId || link.document ? null : await creativeImages.original(link.blobId)
  const p = editor.payload
  const { image } = link.pictures[0]
  if (!file || !p) return false
  const hash = link.blobId.replace(/^image-/, '')
  const source = linkFile(editor.projectId, { hash, blobId: link.blobId, mimeType: file.mimeType, bytes: file.bytes.length, width: image.width, height: image.height }, image.name, readImageInfo(file.bytes), Date.now())
  return editor.apply(editDomains(p, link.pictures.filter((q) => q.own).map((q) => q.frameId), (d) => (d.image ? { image: { ...d.image, source } } : {})), editor.text.linkFile)
}

/** Show a placement: its page in view, its frame selected — on its master, when that is where it is. */
export function goToPicture(editor: FolioEditor, picture: Pick<PlacedPicture, 'frameId' | 'pageId' | 'masterId'>): void {
  const at = editor.scope.kind === 'master' ? editor.scope.masterId : null
  if (at !== picture.masterId) editor.editMaster(picture.masterId)
  editor.select([picture.frameId])
  editor.revealPage(picture.pageId)
}

/** The file a frame shows. */
export function linkOf(editor: FolioEditor, frameId: string): FolioLink | null {
  return editor.files().find((l) => l.pictures.some((q) => q.frameId === frameId)) ?? null
}
