import type {
  CreativeExportFormat,
  CreativeModeRuntime,
  CreativeSelection,
} from '../../../core/capabilities'
import { compose, invert, type Matrix } from '../../../object/transform'
import { ancestorsOf, effectiveFlags, worldTransform } from '../../../object/tree'
import { emptyPayload } from './document'
import { applyTracePatch, invertTracePatch, type TracePatch } from './patch'
import { loadTrace, registerTraceObjectVersions, saveTrace } from './serialize'
import { symbolReferences } from './symbols'
import { assetReferences } from './references'
import {
  TRACE_MODE_ID,
  TRACE_PAYLOAD_SCHEMA,
  type TracePayload,
} from './types'

/**
 * The Trace runtime (26.1) — the object the Creative Core loads through the
 * mode registry and talks to through the 25.1 capability matrix.
 *
 * Every MUST in `CreativeModeMust` is here, and every one of them is the real
 * thing: `load` refuses a malformed document with a sentence rather than an
 * empty canvas, `save` writes a stable byte order, `applyPatch`/`invertPatch`
 * are what undo, the 25.8 property harness and the CRDT binding all run on.
 * Rendering, tools and the React workbench are deliberately *not* here: the
 * Core refuses to own them (creative-core.md §1), and this module is what a
 * test, a worker or another environment's placement can load without pulling
 * WebGL or React into its chunk.
 */

const nativeExport: CreativeExportFormat<TracePayload> = {
  id: 'trace.native',
  labelKey: 'trace.export.native',
  extension: 'trace.json',
  mimeType: 'application/json',
  async run(payload, _options, signal) {
    if (signal.aborted) throw new DOMException('aborted', 'AbortError')
    return new Blob([JSON.stringify(saveTrace(payload))], { type: 'application/json' })
  },
}

/** The export formats, registered by later subphases (26.12) on top of the native one. */
const exportFormats: CreativeExportFormat<TracePayload>[] = [nativeExport]

export function registerTraceExportFormat(format: CreativeExportFormat<TracePayload>): void {
  if (!exportFormats.some((f) => f.id === format.id)) exportFormats.push(format)
}

export function transformSelectionPatch(
  payload: TracePayload,
  objectIds: readonly string[],
  matrix: Matrix,
): TracePatch {
  const tree = payload.tree
  // a layer does not transform, so a selected layer does not carry its
  // contents along: they are moved individually or not at all
  const selected = new Set(objectIds.filter((id) => tree.objects[id]?.domain.type !== 'trace.layer'))
  const entries: { id: string; transform: Matrix }[] = []
  for (const id of objectIds) {
    const object = tree.objects[id]
    if (!object || object.domain.type === 'trace.layer') continue
    if (effectiveFlags(tree, id).locked) continue
    // an object inside a selected group moves with the group, once
    if (ancestorsOf(tree, id).some((a) => selected.has(a.id))) continue
    // `matrix` is in document space; the object's transform is in its parent's
    const parentWorld = object.parentId ? worldTransform(tree, object.parentId) : null
    const inverse = parentWorld ? invert(parentWorld) : null
    const local =
      parentWorld && inverse
        ? compose(compose(inverse, matrix), compose(parentWorld, object.transform))
        : compose(matrix, object.transform)
    entries.push({ id, transform: local })
  }
  return { op: 'setTransform', entries }
}

export const traceRuntime: CreativeModeRuntime<TracePayload> = {
  modeId: TRACE_MODE_ID,
  payloadSchema: TRACE_PAYLOAD_SCHEMA,

  create() {
    registerTraceObjectVersions()
    return emptyPayload()
  },

  load(raw, storedSchema) {
    return loadTrace(raw, storedSchema)
  },

  save(payload) {
    // the project symbols it draws (26.9) and the library files it links to (26.13), for the graph and Find Usages
    const linked = assetReferences(payload)
    return { raw: saveTrace(payload), assets: linked.assets, references: [...symbolReferences(payload), ...linked.references] }
  },

  dispose() {
    // GPU resources belong to the workbench's renderer and are released when
    // it unmounts (25.1: the shell unmounting is what tells a mode to let go)
  },

  applyPatch(payload, patch) {
    return applyTracePatch(payload, patch as TracePatch)
  },

  invertPatch(payload, patch) {
    return invertTracePatch(payload, patch as TracePatch)
  },

  select(payload, objectIds): CreativeSelection {
    return {
      objectIds: objectIds.filter((id) => {
        const object = payload.tree.objects[id]
        if (!object) return false
        // locked objects stay selectable so they can be inspected and unlocked
        // (25.4); hidden ones do not, because there is nothing to point at
        return !effectiveFlags(payload.tree, id).hidden
      }),
    }
  },

  transformPatch(payload, selection, matrix) {
    return transformSelectionPatch(payload, selection.objectIds, matrix as Matrix)
  },

  canAnchorComment(payload, objectId) {
    return !!payload.tree.objects[objectId]
  },

  exportFormats() {
    return exportFormats
  },
}

export default traceRuntime
