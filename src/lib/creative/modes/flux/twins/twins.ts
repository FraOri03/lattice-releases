import { orderBetween } from '../../../object/node'
import { creativeDocuments, type CreativeDocumentStore } from '../../../core/persistence'
import { creativeModes } from '../../../core/modeRegistry'
import { copyDocument, sweepCopies } from '../../../interop/documentCopies'
import { ensureProvider } from '../../../interop/liveRenders'
import { renderContract, type SourceDescription } from '../../../interop/renderContract'
import type { FluxEditor } from '../editor/editor'
import { lastIn, makeClip, makeSequence, makeTrack, makeTwin, sequenceAt, sourceOf, twinsOf } from '../model/document'
import { scaleTo } from '../model/evaluate'
import { batch, insertPatch, updateIn } from '../model/patch'
import { FLUX_DOCUMENT_KIND, isBin, isClip, isTwin, type ClipObject, type FluxObject, type TwinDomain, type TwinObject } from '../model/types'

/**
 * Drawings of Trace, pictures of Forge and pages of Folio, brought in to be
 * animated (30.11, 30.12). The document is the **mother** and is never written to;
 * what is brought in is a **twin**, a copy whole and by itself. Nothing is
 * exported: the twin is drawn by the environment that made its mother, at the
 * size it is seen at.
 *
 * A twin remembers its mother. When she has changed it says so, and can be made
 * again from her — every clip, key and effect stays — or does so by itself.
 */

export interface Placeable {
  id: string
  title: string
  kind: string
  modifiedAt: number
}

/** What of the project can be brought in: whatever an environment knows how to draw. */
export async function placeable(projectId: string, store: Pick<CreativeDocumentStore, 'listProject'> = creativeDocuments): Promise<Placeable[]> {
  const metas = await store.listProject(projectId)
  return metas
    .filter((m) => m.kind !== FLUX_DOCUMENT_KIND && (renderContract.has(m.kind) || creativeModes.ownerOf(m.kind)?.kind === 'implemented'))
    .map(({ id, title, kind, modifiedAt }) => ({ id, title, kind, modifiedAt }))
    .sort((a, b) => b.modifiedAt - a.modifiedAt)
}

export async function describe(kind: string, documentId: string): Promise<SourceDescription | null> {
  if (!(await ensureProvider(kind))) return null
  return renderContract.describe(kind, documentId).catch(() => null)
}

/** The mother as she is now, copied, and what the twin says of itself. */
async function conceive(e: FluxEditor, from: Pick<TwinDomain, 'documentId' | 'documentKind' | 'view'>, store: CreativeDocumentStore): Promise<Omit<TwinDomain, 'type' | 'follows'> | { failed: 'missing' | 'empty' }> {
  const { documentId, documentKind, view } = from
  const d = await describe(documentKind, documentId)
  if (!d || !e.documentId) return { failed: 'missing' }
  const shown = view ? d.views.find((v) => v.id === view) : null
  if (view && !shown) return { failed: 'missing' }
  const { x, y, width, height } = shown?.bounds ?? d.bounds
  if (!(width > 0 && height > 0)) return { failed: 'empty' }
  const copy = await copyDocument(documentKind, documentId, e.projectId, e.documentId, store)
  if (!copy) return { failed: 'missing' }
  return { documentId, documentKind, view, viewName: shown?.name ?? '', ...copy, vector: d.vector, x, y, width, height, layers: d.layers.filter((l) => !l.hidden).map(({ id, name }) => ({ id, name })) }
}

/** Bring a document in, or one of its views. The twin's id, or null with the reason said. */
export async function bringIn(e: FluxEditor, from: { id: string; kind: string; title: string }, options: { view?: string | null; store?: CreativeDocumentStore } = {}): Promise<string | null> {
  const made = await conceive(e, { documentId: from.id, documentKind: from.kind, view: options.view ?? null }, options.store ?? creativeDocuments)
  const p = e.payload
  if ('failed' in made) return e.say(made.failed === 'empty' ? 'twinEmpty' : 'twinMissing', from.title), null
  if (!p || e.isDisposed) return null
  const [chosen] = e.chosen
  const bin = isBin(p.tree.objects[chosen]) ? chosen : null
  const twin = makeTwin(made.viewName ? `${from.title} — ${made.viewName}` : from.title, { ...made, follows: false }, lastIn(p.tree, bin), bin)
  return e.apply(insertPatch([twin]), 'twin') ? twin.id : null
}

/**
 * A twin asked for where nothing can be drawn — an agent's, over MCP — is made
 * here, by the first Lattice that opens its project (30.15). Until then its size
 * is not known and it stood for a picture as large as the frame, so its clips keep
 * the part of the frame they were given.
 */
async function deliver(e: FluxEditor, twinId: string, store: CreativeDocumentStore): Promise<void> {
  const was = e.payload?.tree.objects[twinId]
  if (!isTwin(was)) return
  const made = await conceive(e, was.domain, store)
  const p = e.payload
  const now = p?.tree.objects[twinId]
  // somebody else's Lattice may have been quicker
  if ('failed' in made || !p || !isTwin(now) || now.domain.copyId || e.isDisposed) return
  const next: TwinObject = { ...now, domain: { ...now.domain, ...made } }
  const clips = Object.values(p.tree.objects).filter(isClip).flatMap((c): ClipObject[] => {
    const s = c.domain.source.kind === 'twin' && c.domain.source.twinId === twinId ? sequenceAt(p.tree, p.tree.objects[c.parentId!]?.parentId) : null
    if (!s) return []
    const whole = (t: TwinObject) => scaleTo('contain', { width: t.domain.width, height: t.domain.height, pixelAspect: 1 }, s.domain)
    const k = whole(next) / whole(now)
    const { keys, placement } = c.domain
    return [{ ...c, domain: { ...c.domain, placement: { ...placement, scale: placement.scale * k }, ...(keys?.scale ? { keys: { ...keys, scale: keys.scale.map((x) => ({ ...x, v: x.v * k })) } } : {}) } }]
  })
  e.absorb(updateIn(p.tree, [next, ...clips]))
}

/** Make a twin again from its mother as she is now. What it was goes with an undo. */
export async function renew(e: FluxEditor, twinId: string, store: CreativeDocumentStore = creativeDocuments): Promise<boolean> {
  const was = e.payload?.tree.objects[twinId]
  if (!isTwin(was)) return false
  const made = await conceive(e, was.domain, store)
  if ('failed' in made) return e.say(made.failed === 'empty' ? 'twinEmpty' : 'twinMissing', was.name), false
  const p = e.payload
  const now = p?.tree.objects[twinId]
  if (!p || !isTwin(now) || e.isDisposed) return false
  if (!e.apply(updateIn(p.tree, [{ ...now, domain: { ...now.domain, ...made } }]), 'twin')) return false
  markStale(e, twinId, false)
  return true
}

export function setFollows(e: FluxEditor, twinId: string, follows: boolean): boolean {
  const o = e.payload?.tree.objects[twinId]
  if (!isTwin(o) || !e.apply(updateIn(e.payload!.tree, [{ ...o, domain: { ...o.domain, follows } }]), 'twin')) return false
  if (follows && e.staleTwins.has(twinId)) void renew(e, twinId)
  return true
}

/**
 * A clip of a twin as a sequence with a track for each of its layers: each is
 * then moved, masked and timed by itself. The clip stays where it is, and shows
 * the sequence.
 */
export function splitLayers(e: FluxEditor, clip: ClipObject): boolean {
  const p = e.payload
  const s = e.sequence
  const twin = p && sourceOf(p.tree, clip.domain.source)
  if (!p || !s || !isTwin(twin)) return false
  // the ones it shows, when it shows only some
  const some = clip.domain.source.kind === 'twin' ? clip.domain.source.layers : null
  const layers = twin.domain.layers.filter((l) => !some || some.includes(l.id))
  if (layers.length < 2) return false
  if (e.isLocked(clip.parentId!)) return e.say('refused.locked'), false
  const { width, height } = twin.domain
  const { start: _start, in: at, duration, speed } = clip.domain
  // as long as what is shown of it, at the speed it goes by
  const length = Math.max(1, Math.ceil((at + duration * speed.num) / speed.den))
  const { rate, dropFrame, sampleRate } = s.domain
  const sequence = makeSequence(clip.name, { width: Math.max(2, Math.ceil(width)), height: Math.max(2, Math.ceil(height)), rate, dropFrame, sampleRate }, lastIn(p.tree, null))
  const objects: FluxObject[] = [sequence]
  let order: string | null = null
  // said from the one in front to the one behind; tracks go the other way
  for (const layer of [...layers].reverse()) {
    order = orderBetween(order, null)
    const track = makeTrack(sequence.id, 'video', order, layer.name)
    objects.push(track, makeClip(track.id, layer.name, { kind: 'twin', twinId: twin.id, layers: [layer.id] }, { start: 0, duration: length, in: 0 }))
  }
  objects.push(makeTrack(sequence.id, 'audio', orderBetween(order, null)))
  const next = updateIn(p.tree, [{ ...clip, domain: { ...clip.domain, source: { kind: 'sequence', sequenceId: sequence.id } } }])
  return e.apply(batch([insertPatch(objects), next]), 'nest')
}

function markStale(e: FluxEditor, id: string, stale: boolean): void {
  if (e.staleTwins.has(id) === stale) return
  const next = new Set(e.staleTwins)
  if (stale) next.add(id)
  else next.delete(id)
  e.staleTwins = next
  e.touch()
}

/**
 * Watch the mothers while the project is on screen: a twin that follows hers is
 * made again when she is saved, the others are marked. Copies no twin names any
 * more are cleared away first, while there is no undo that could ask for one.
 */
export function watchMothers(e: FluxEditor, mayChange: () => boolean, store: CreativeDocumentStore = creativeDocuments): () => void {
  const p = e.payload
  if (p && e.documentId && !e.history.past.length && !e.history.future.length) void sweepCopies(e.projectId, e.documentId, new Set(twinsOf(p.tree).map((t) => t.domain.copyId)), store).catch(() => undefined)
  const renewing = new Set<string>()
  const asked = new Set<string>()
  /** Twins nobody has copied yet: tried once, and again when their mother is saved. */
  const awaited = () => {
    if (!mayChange()) return
    for (const t of twins()) {
      if (t.domain.copyId || asked.has(t.id)) continue
      asked.add(t.id)
      void deliver(e, t.id, store).catch(() => undefined)
    }
  }
  const compare = (t: TwinObject, modifiedAt: number) => {
    if (!t.domain.copyId) return
    if (modifiedAt <= t.domain.seenAt) return markStale(e, t.id, false)
    if (!t.domain.follows || !mayChange()) return markStale(e, t.id, true)
    if (renewing.has(t.id)) return
    renewing.add(t.id)
    void renew(e, t.id, store).finally(() => renewing.delete(t.id))
  }
  const look = async (t: TwinObject) => {
    const meta = await store.meta(t.domain.documentId).catch(() => null)
    if (meta && !e.isDisposed) compare(t, meta.modifiedAt)
  }
  const twins = () => (e.payload ? twinsOf(e.payload.tree) : [])
  for (const t of twins()) void look(t)
  awaited()
  let seen = e.payload
  const off = e.subscribe(() => {
    if (e.payload === seen) return
    seen = e.payload
    awaited()
  })
  const offStore = store.subscribe((change) => {
    if (change.kind !== 'put') return
    for (const t of twins()) if (t.domain.documentId === change.meta.id) asked.delete(t.id)
    awaited()
    for (const t of twins()) if (t.domain.documentId === change.meta.id) compare(t, change.meta.modifiedAt)
  })
  return () => {
    off()
    offStore()
  }
}
