import type { CreativeReference } from '../core/document'
import { boundsWithOverflow, type ObjectBounds } from '../object/bounds'
import { createObject, firstOrder, type CreativeObject, type DomainPayload } from '../object/node'
import { EMPTY_TREE, insert, nextOrderIn, type CreativeTree } from '../object/tree'

/**
 * The two stub environments the Creative Core is proven against (25.1, 25.4,
 * 25.8).
 *
 * They are not demos and they are not a fifth product. They exist because
 * every acceptance criterion in this phase is of the form "…for two stub
 * modes", and because the phase's definition of done — *an environment can be
 * added without touching the Core* — is only checkable if an environment can
 * be added. The Core is written against these and against nothing else, which
 * is what stops it acquiring a Trace-shaped bias before Trace exists.
 *
 * They are deliberately **structurally different**, because two similar stubs
 * would prove nothing:
 *
 * | | `stub.geo` | `stub.time` |
 * |---|---|---|
 * | domain | rectangles in a plane | clips on tracks |
 * | extent | width × height | a start and a duration |
 * | surface | DOM-backed | not DOM-backed |
 * | hierarchy | nested groups | tracks holding clips |
 *
 * `stub.time` is the one that matters. `docs/architecture/creative-suite.md`
 * warns that Flux "must not be forced into a spatial-only object model", and
 * a Core validated only against a geometric stub is a Core that will be. The
 * time stub projects its clips onto the x axis as their extent and leaves y
 * to the track — which is exactly how a timeline is a spatial layout of a
 * non-spatial fact, and it round-trips through the same object model without
 * a special case anywhere in `src/lib/creative/core`.
 */

export interface StubRect extends DomainPayload {
  readonly type: 'stub.rect'
  width: number
  height: number
  /** Paint that escapes the geometry — a shadow, in the rendered bounds sense. */
  overflow: number
  fill: string
}

export interface StubGroup extends DomainPayload {
  readonly type: 'stub.group'
}

export interface StubClip extends DomainPayload {
  readonly type: 'stub.clip'
  startMs: number
  durationMs: number
  assetId?: string
}

export interface StubTrack extends DomainPayload {
  readonly type: 'stub.track'
  height: number
}

export type StubGeoDomain = StubRect | StubGroup
export type StubTimeDomain = StubClip | StubTrack

/** Both stubs store the same shape: a tree, a title and nothing else. */
export interface StubPayload<D extends DomainPayload> {
  tree: CreativeTree<D>
  /** Bumped on every committed transaction, so undo has something to observe. */
  revision: number
}

export function emptyPayload<D extends DomainPayload>(): StubPayload<D> {
  return { tree: EMPTY_TREE as CreativeTree<D>, revision: 0 }
}

/** Milliseconds per document-space unit on the time stub timeline. */
export const MS_PER_UNIT = 10

export function measureGeo(o: CreativeObject<StubGeoDomain>): ObjectBounds {
  if (o.domain.type === 'stub.group') {
    return boundsWithOverflow({ x: 0, y: 0, width: 0, height: 0 }, 0)
  }
  return boundsWithOverflow(
    { x: 0, y: 0, width: o.domain.width, height: o.domain.height },
    o.domain.overflow,
  )
}

export function measureTime(o: CreativeObject<StubTimeDomain>): ObjectBounds {
  if (o.domain.type === 'stub.track') {
    return boundsWithOverflow({ x: 0, y: 0, width: 0, height: o.domain.height }, 0)
  }
  // a clip occupies the stretch of the x axis its time occupies: the object
  // model never learns what a millisecond is, and the timeline never has to
  // invent a second coordinate system to lay one out
  return boundsWithOverflow(
    {
      x: o.domain.startMs / MS_PER_UNIT,
      y: 0,
      width: o.domain.durationMs / MS_PER_UNIT,
      height: 1,
    },
    0,
  )
}

export function addRect(
  payload: StubPayload<StubGeoDomain>,
  rect: Omit<StubRect, 'type' | 'overflow'> & { overflow?: number },
  parentId: string | null = null,
): { payload: StubPayload<StubGeoDomain>; id: string } {
  const object = createObject<StubGeoDomain>({
    name: 'Rectangle',
    parentId,
    order: nextOrderIn(payload.tree, parentId),
    domain: { type: 'stub.rect', overflow: 0, ...rect },
  })
  return {
    payload: { ...payload, tree: insert(payload.tree, object) },
    id: object.id,
  }
}

export function addClip(
  payload: StubPayload<StubTimeDomain>,
  clip: Omit<StubClip, 'type'>,
  trackId: string,
): { payload: StubPayload<StubTimeDomain>; id: string } {
  const object = createObject<StubTimeDomain>({
    name: 'Clip',
    parentId: trackId,
    order: nextOrderIn(payload.tree, trackId),
    domain: { type: 'stub.clip', ...clip },
  })
  return { payload: { ...payload, tree: insert(payload.tree, object) }, id: object.id }
}

export function addTrack(
  payload: StubPayload<StubTimeDomain>,
  name = 'Track',
): { payload: StubPayload<StubTimeDomain>; id: string } {
  const object = createObject<StubTimeDomain>({
    name,
    order: payload.tree.objects && Object.keys(payload.tree.objects).length
      ? nextOrderIn(payload.tree, null)
      : firstOrder(),
    domain: { type: 'stub.track', height: 48 },
  })
  return { payload: { ...payload, tree: insert(payload.tree, object) }, id: object.id }
}

/** The asset ids and references a stub payload currently holds. */
export function collectRefs<D extends DomainPayload>(payload: StubPayload<D>): {
  assets: string[]
  references: CreativeReference[]
} {
  const assets = new Set<string>()
  const references: CreativeReference[] = []
  for (const object of Object.values(payload.tree.objects)) {
    const domain = object.domain as DomainPayload & { assetId?: string }
    if (domain.assetId) assets.add(domain.assetId)
    for (const ref of object.references) {
      if (ref.kind === 'asset') {
        assets.add(ref.assetId)
        continue
      }
      references.push({
        id: ref.refId,
        target:
          ref.kind === 'object'
            ? { type: 'object', documentId: ref.documentId, objectId: ref.objectId }
            : { type: 'document', documentId: ref.documentId },
        seenAt: 0,
        mode: 'link',
      })
    }
  }
  return { assets: [...assets], references }
}
