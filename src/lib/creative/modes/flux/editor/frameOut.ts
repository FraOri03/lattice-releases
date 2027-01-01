import type { CreativeDocumentStore } from '../../../core/persistence'
import { pictureIntake } from '../../../interop/pictureIntake'
import { orderBetween } from '../../../object/node'
import { makeClip, makeTrack, NO_PLACEMENT, tracksOf } from '../model/document'
import { scaleTo } from '../model/evaluate'
import type { EffectKind } from '../model/look'
import { batch, updateIn } from '../model/patch'
import { isSequence, isTwin } from '../model/types'
import { originOf, stillOf, type Still } from '../render/still'
import { bringIn } from '../twins/twins'
import type { FluxEditor } from './editor'

/**
 * The frame looked at, handed to another environment (30.12, 30.13): to Forge as
 * an image, to Folio on a page. What is made of it says which film, which moment
 * and which clips it came from.
 *
 * `retouch` is the way there and back, and nothing in it is magic: the image is
 * brought in again as any drawing of the project is, a linked copy, on a track of
 * its own over the one frame it is of. The film under it stays as it was, and
 * taking the clip away takes the retouch away.
 */
export interface FrameWords {
  effect: (kind: EffectKind) => string
  title: (film: string, at: string) => string
  note: (origin: NonNullable<ReturnType<typeof originOf>>) => string
}

type Drawn = (e: FluxEditor) => Promise<Still | null>

export async function sendFrame(e: FluxEditor, kind: string, words: FrameWords, draw: Drawn = stillOf): Promise<{ id: string; title: string } | null> {
  const still = await draw(e).catch(() => null)
  const origin = still && originOf(e, still, words)
  if (!still || !origin) return e.say('frameFailed'), null
  const title = words.title(origin.part ?? origin.shows[0] ?? origin.title, still.moment)
  const bytes = new Uint8Array(await still.blob.arrayBuffer())
  const id = await pictureIntake.give(kind, { projectId: e.projectId, bytes, mimeType: 'image/png', name: still.name, title, origin, note: words.note(origin) }).catch(() => null)
  if (!id) return e.say('frameFailed'), null
  return { id, title }
}

/** The frame as an image of Forge's, and that image over the frame. Its id, for whoever opens it. */
export async function retouch(e: FluxEditor, kind: string, words: FrameWords, options: { draw?: Drawn; store?: CreativeDocumentStore } = {}): Promise<string | null> {
  const [sequenceId, at] = [e.sequenceId, e.frame]
  e.focus = 'program'
  const made = await sendFrame(e, kind, words, options.draw)
  if (!made || !sequenceId) return null
  const twinId = await bringIn(e, { id: made.id, kind, title: made.title }, options.store ? { store: options.store } : {})
  const tree = e.payload?.tree
  const [twin, s] = [twinId ? tree?.objects[twinId] : undefined, tree?.objects[sequenceId]]
  if (!tree || !isTwin(twin) || !isSequence(s)) return made.id
  const top = tracksOf(tree, sequenceId).reduce<string | null>((m, t) => (m === null || t.order > m ? t.order : m), null)
  const track = makeTrack(sequenceId, 'video', orderBetween(top, null), made.title)
  const clip = makeClip(track.id, made.title, { kind: 'twin', twinId: twin.id, layers: null }, { start: at, duration: 1 }, { placement: { ...NO_PLACEMENT, scale: scaleTo('contain', { width: twin.domain.width, height: twin.domain.height, pixelAspect: 1 }, s.domain) } })
  // what is painted there is what is wanted here
  e.apply(batch([updateIn(tree, [{ ...twin, domain: { ...twin.domain, follows: true } }]), { op: 'insert', objects: [track, clip] }]), 'twin')
  return made.id
}
