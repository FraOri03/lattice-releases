import type { CreativeExportFormat, CreativeModeRuntime, CreativeSelection } from '../../../core/capabilities'
import { compose, translation, type Matrix } from '../../../object/transform'
import { effectiveFlags } from '../../../object/tree'
import { createFolioDocument } from './document'
import { editFrames } from './overrides'
import { applyFolioPatch, invertFolioPatch, type FolioPatch } from './patch'
import { folioLinks } from './references'
import { loadFolio, saveFolio } from './serialize'
import { paginate } from './spreads'
import { FOLIO_MODE_ID, FOLIO_PAYLOAD_SCHEMA, isFrame, type FolioPayload } from './types'

/**
 * The Folio runtime (29.1) — what the Creative Core loads through the mode
 * registry. The document model and nothing else: no canvas, no React, no text
 * engine, so a test or another environment's placement can load it without
 * pulling a layout engine into its chunk.
 */

const nativeExport: CreativeExportFormat<FolioPayload> = {
  id: 'folio.native',
  labelKey: 'folio.export.native',
  extension: 'folio.json',
  mimeType: 'application/json',
  async run(payload, _options, signal) {
    if (signal.aborted) throw new DOMException('aborted', 'AbortError')
    return new Blob([JSON.stringify(saveFolio(payload))], { type: 'application/json' })
  },
}

/** Move frames by a matrix of the pasteboard. A page is only ever placed, never turned, so a frame's own matrix is that matrix seen from its page. */
export function transformFrames(payload: FolioPayload, ids: readonly string[], matrix: Matrix): FolioPatch | null {
  const { byId } = paginate(payload)
  return editFrames(payload, ids, (f) => {
    if (effectiveFlags(payload.tree, f.id).locked) return f
    const page = f.parentId ? byId.get(f.parentId) : undefined
    const at = page ? translation(page.x, page.y) : translation(0, 0)
    const back = page ? translation(-page.x, -page.y) : translation(0, 0)
    return { ...f, transform: compose(compose(back, matrix), compose(at, f.transform)) }
  })
}

export const folioRuntime: CreativeModeRuntime<FolioPayload> = {
  modeId: FOLIO_MODE_ID,
  payloadSchema: FOLIO_PAYLOAD_SCHEMA,

  create() {
    // the editor replaces this with what New document asked for
    return createFolioDocument()
  },

  load(raw, storedSchema) {
    return loadFolio(raw, storedSchema)
  },

  save(payload) {
    const links = folioLinks(payload)
    return { raw: saveFolio(payload), assets: links.assets, references: links.references }
  },

  dispose() {
    // the page pictures belong to the canvas, and go when it does
  },

  applyPatch(payload, patch) {
    return applyFolioPatch(payload, patch as FolioPatch)
  },

  invertPatch(_payload, patch) {
    return invertFolioPatch(patch as FolioPatch)
  },

  select(payload, objectIds): CreativeSelection {
    return { objectIds: objectIds.filter((id) => isFrame(payload.tree.objects[id]) && !effectiveFlags(payload.tree, id).hidden) }
  },

  transformPatch(payload, selection, matrix) {
    return transformFrames(payload, selection.objectIds, matrix as Matrix)
  },

  canAnchorComment(payload, objectId) {
    return !!payload.tree.objects[objectId]
  },

  exportFormats() {
    return [nativeExport]
  },
}

export default folioRuntime
