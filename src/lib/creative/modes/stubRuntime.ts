import type {
  CreativeExportFormat,
  CreativeModeRuntime,
  CreativeSelection,
} from '../core/capabilities'
import type { CreativeDocumentSeed } from '../core/document'
import type { ObjectBounds } from '../object/bounds'
import type { CreativeObject, DomainPayload } from '../object/node'
import { migrateObjects } from '../object/objectVersion'
import { compose, type Matrix } from '../object/transform'
import { childrenOf, effectiveFlags, insert, remove, type CreativeTree } from '../object/tree'
import { collectRefs, emptyPayload, type StubPayload } from './stubPayload'

/**
 * The runtime both stub environments share (25.1, 25.4, 25.8).
 *
 * One implementation over two structurally different domains, which is the
 * point: if the same forty lines can drive rectangles in a plane and clips on
 * a timeline, the shared object model is carrying its weight rather than being
 * a geometric model with a time-shaped hole in it.
 *
 * The patch format below is also the answer to "what is a mode patch". It is
 * the mode's, not the Core's — but a mode that has objects, a hierarchy and
 * transforms will want roughly these five operations, and writing them once
 * here means the phase ships a worked example rather than an interface.
 */

export type StubPatch<D extends DomainPayload> =
  | { op: 'insert'; objects: CreativeObject<D>[] }
  | { op: 'remove'; ids: string[] }
  | { op: 'setTransform'; entries: { id: string; transform: Matrix }[] }
  | { op: 'setDomain'; entries: { id: string; domain: D }[] }
  | { op: 'reparent'; entries: { id: string; parentId: string | null; order: string }[] }

/** The serialised form. Unknown fields ride along untouched — see below. */
interface StoredStub {
  revision: number
  objects: unknown[]
  /** Anything a later build wrote that this one does not know about. */
  [key: string]: unknown
}

function objectsOf<D extends DomainPayload>(tree: CreativeTree<D>): CreativeObject<D>[] {
  return Object.values(tree.objects)
}

function subtreeOf<D extends DomainPayload>(
  tree: CreativeTree<D>,
  id: string,
): CreativeObject<D>[] {
  const object = tree.objects[id]
  if (!object) return []
  return [object, ...childrenOf(tree, id).flatMap((c) => subtreeOf(tree, c.id))]
}

export function applyStubPatch<D extends DomainPayload>(
  payload: StubPayload<D>,
  patch: StubPatch<D>,
): StubPayload<D> {
  let tree = payload.tree
  switch (patch.op) {
    case 'insert': {
      // Parents before children, so an inserted subtree never names a parent
      // that has not landed yet. Depth is computed within the patch rather
      // than assumed from its order: undoing a delete replays a subtree, and
      // "the array happened to be in the right order" is not an invariant.
      const byId = new Map(patch.objects.map((o) => [o.id, o]))
      const depth = (o: CreativeObject<D>): number => {
        let d = 0
        let cur = o.parentId
        while (cur && byId.has(cur)) {
          d++
          cur = byId.get(cur)?.parentId ?? null
        }
        return d
      }
      for (const object of [...patch.objects].sort((a, b) => depth(a) - depth(b))) {
        tree = insert(tree, object)
      }
      break
    }
    case 'remove': {
      for (const id of patch.ids) tree = remove(tree, id).tree
      break
    }
    case 'setTransform': {
      const objects = { ...tree.objects }
      for (const e of patch.entries) {
        const o = objects[e.id]
        if (o) objects[e.id] = { ...o, transform: e.transform }
      }
      tree = { objects }
      break
    }
    case 'setDomain': {
      const objects = { ...tree.objects }
      for (const e of patch.entries) {
        const o = objects[e.id]
        if (o) objects[e.id] = { ...o, domain: e.domain }
      }
      tree = { objects }
      break
    }
    case 'reparent': {
      const objects = { ...tree.objects }
      for (const e of patch.entries) {
        const o = objects[e.id]
        if (o) objects[e.id] = { ...o, parentId: e.parentId, order: e.order }
      }
      tree = { objects }
      break
    }
  }
  return { tree, revision: payload.revision + 1 }
}

export function invertStubPatch<D extends DomainPayload>(
  payload: StubPayload<D>,
  patch: StubPatch<D>,
): StubPatch<D> {
  switch (patch.op) {
    case 'insert':
      return { op: 'remove', ids: patch.objects.map((o) => o.id) }
    case 'remove':
      return {
        op: 'insert',
        objects: patch.ids.flatMap((id) => subtreeOf(payload.tree, id)),
      }
    case 'setTransform':
      return {
        op: 'setTransform',
        entries: patch.entries.map((e) => ({
          id: e.id,
          transform: payload.tree.objects[e.id]?.transform ?? e.transform,
        })),
      }
    case 'setDomain':
      return {
        op: 'setDomain',
        entries: patch.entries.map((e) => ({
          id: e.id,
          domain: payload.tree.objects[e.id]?.domain ?? e.domain,
        })),
      }
    case 'reparent':
      return {
        op: 'reparent',
        entries: patch.entries.map((e) => {
          const o = payload.tree.objects[e.id]
          return { id: e.id, parentId: o?.parentId ?? null, order: o?.order ?? e.order }
        }),
      }
  }
}

export interface StubRuntimeConfig<D extends DomainPayload> {
  modeId: string
  payloadSchema: number
  measure: (o: CreativeObject<D>) => ObjectBounds
  /** What `create` puts in a brand-new document, if anything. */
  seedObjects?: (seed: CreativeDocumentSeed) => CreativeObject<D>[]
  extra?: Partial<CreativeModeRuntime<StubPayload<D>>>
}

export function createStubRuntime<D extends DomainPayload>(
  config: StubRuntimeConfig<D>,
): CreativeModeRuntime<StubPayload<D>> {
  const exportFormat: CreativeExportFormat<StubPayload<D>> = {
    id: `${config.modeId}.json`,
    labelKey: 'creative.export.stubJson',
    extension: 'json',
    mimeType: 'application/json',
    async run(payload, _options, signal) {
      if (signal.aborted) throw new DOMException('aborted', 'AbortError')
      return new Blob([JSON.stringify(objectsOf(payload.tree))], {
        type: 'application/json',
      })
    },
  }

  return {
    modeId: config.modeId,
    payloadSchema: config.payloadSchema,

    create(seed) {
      const base = emptyPayload<D>()
      const seeded = config.seedObjects?.(seed) ?? []
      return seeded.length ? applyStubPatch(base, { op: 'insert', objects: seeded }) : base
    },

    load(raw, storedSchema) {
      if (!raw || typeof raw !== 'object') return emptyPayload<D>()
      const stored = raw as StoredStub
      const objects = Array.isArray(stored.objects)
        ? (stored.objects as CreativeObject<D>[])
        : []
      const { objects: migrated, ahead } = migrateObjects(objects)
      if (ahead.length) {
        throw new Error(
          `${config.modeId}: ${ahead.length} object(s) were written by a newer build`,
        )
      }
      if (storedSchema > config.payloadSchema) {
        throw new Error(`${config.modeId}: payload schema v${storedSchema} is newer`)
      }
      // every field this build does not know about is carried on the payload
      // so the next save writes it back — see `objectVersion` on why
      const unknown: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(stored)) {
        if (k !== 'objects' && k !== 'revision') unknown[k] = v
      }
      const tree: CreativeTree<D> = {
        objects: Object.fromEntries(migrated.map((o) => [o.id, o])),
      }
      return {
        tree,
        revision: typeof stored.revision === 'number' ? stored.revision : 0,
        ...(Object.keys(unknown).length ? { unknown } : {}),
      } as StubPayload<D>
    },

    save(payload) {
      const carried = (payload as StubPayload<D> & { unknown?: Record<string, unknown> })
        .unknown
      return {
        raw: {
          revision: payload.revision,
          objects: objectsOf(payload.tree),
          ...(carried ?? {}),
        } satisfies StoredStub,
        ...collectRefs(payload),
      }
    },

    dispose() {
      // a stub holds no GPU texture, no worker and no object URL; the method
      // exists so the lifecycle has something to call and the MUST set is real
    },

    applyPatch(payload, patch) {
      return applyStubPatch(payload, patch as StubPatch<D>)
    },

    invertPatch(payload, patch) {
      return invertStubPatch(payload, patch as StubPatch<D>)
    },

    select(payload, objectIds): CreativeSelection {
      return {
        objectIds: objectIds.filter((id) => {
          const flags = effectiveFlags(payload.tree, id)
          // locked objects stay selectable so they can be inspected and
          // unlocked; hidden ones do not, because there is nothing to point at
          return !!payload.tree.objects[id] && !flags.hidden
        }),
      }
    },

    transformPatch(payload, selection, matrix) {
      const m = matrix as Matrix
      return {
        op: 'setTransform',
        entries: selection.objectIds
          .filter((id) => payload.tree.objects[id] && !effectiveFlags(payload.tree, id).locked)
          .map((id) => ({
            id,
            transform: compose(m, payload.tree.objects[id].transform),
          })),
      } satisfies StubPatch<D>
    },

    canAnchorComment(payload, objectId) {
      return !!payload.tree.objects[objectId]
    },

    exportFormats() {
      return [exportFormat]
    },

    ...config.extra,
  }
}

export { objectsOf as stubObjects }
export type { ObjectBounds }
