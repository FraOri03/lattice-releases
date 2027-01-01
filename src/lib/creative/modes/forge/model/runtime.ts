import type { CreativeModeRuntime, CreativeSelection } from '../../../core/capabilities'
import { effectiveFlags } from '../../../object/tree'
import { createDocument } from './document'
import { applyForgePatch, invertForgePatch, type ForgePatch } from './patch'
import { forgeLinks } from './references'
import { loadForge, saveForge } from './serialize'
import { FORGE_MODE_ID, FORGE_PAYLOAD_SCHEMA, type ForgePayload } from './types'

/**
 * The Forge runtime (28.1) — what the Creative Core loads through the mode
 * registry and talks to through the 25.1 capability matrix.
 *
 * It is the document model only: no WebGL, no React, no tile store. A test, a
 * worker or another environment's placement can load it without pulling a
 * renderer into its chunk, which is the same split Trace's runtime keeps.
 *
 * Two MUSTs answer differently from a vector environment, and say why:
 *
 * - `transformPatch` returns `null`. Moving pixels by an arbitrary matrix is a
 *   resample, and a resample needs the pixels, which live in the tile store
 *   the editor owns and this module never sees. Forge's own transform (28.2)
 *   does it there, as one undoable step; the shared tool's matrix is not
 *   enough to do it here honestly.
 * - `exportFormats` returns nothing, for the same reason: an encoder needs
 *   pixels. Forge's formats are registered with the shared pipeline by
 *   `io/exportFormats.ts`, and run on the document and its tiles together.
 */
export const forgeRuntime: CreativeModeRuntime<ForgePayload> = {
  modeId: FORGE_MODE_ID,
  payloadSchema: FORGE_PAYLOAD_SCHEMA,

  create() {
    // the editor replaces this with what the New image dialogue asked for
    return createDocument({ width: 1920, height: 1080 })
  },

  load(raw, storedSchema) {
    return loadForge(raw, storedSchema)
  },

  save(payload) {
    const links = forgeLinks(payload)
    return { raw: saveForge(payload), assets: links.assets, references: links.references }
  },

  dispose() {
    // the tiles and the GPU textures belong to the editor and its renderer,
    // released when the workbench lets go of them (25.1)
  },

  applyPatch(payload, patch) {
    return applyForgePatch(payload, patch as ForgePatch)
  },

  invertPatch(_payload, patch) {
    return invertForgePatch(patch as ForgePatch)
  },

  select(payload, objectIds): CreativeSelection {
    return { objectIds: objectIds.filter((id) => payload.tree.objects[id] && !effectiveFlags(payload.tree, id).hidden) }
  },

  transformPatch() {
    return null
  },

  canAnchorComment(payload, objectId) {
    return !!payload.tree.objects[objectId]
  },

  exportFormats() {
    return []
  },
}

export default forgeRuntime
