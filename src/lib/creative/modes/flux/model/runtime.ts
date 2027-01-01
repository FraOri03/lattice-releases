import type { CreativeExportFormat, CreativeModeRuntime, CreativeSelection } from '../../../core/capabilities.js'
import { effectiveFlags } from '../../../object/tree.js'
import { decompose, type Matrix } from '../../../object/transform.js'
import { createFluxDocument, sequenceLength, sequencesOf } from './document.js'
import { fluxLinks } from './links.js'
import { applyFluxPatch, invertFluxPatch, updateIn, type FluxPatch } from './patch.js'
import { loadFlux, saveFlux } from './serialize.js'
import { fpsOf, framesToSeconds } from './time.js'
import { FLUX_MODE_ID, FLUX_PAYLOAD_SCHEMA, isClip, type FluxPayload } from './types.js'

/**
 * The Flux runtime (30.1): what the Creative Core loads through the mode registry.
 * The document and nothing else — no decoder, no canvas, no React.
 */

const nativeExport: CreativeExportFormat<FluxPayload> = {
  id: 'flux.native',
  labelKey: 'flux.export.native',
  extension: 'flux.json',
  mimeType: 'application/json',
  async run(payload, _options, signal) {
    if (signal.aborted) throw new DOMException('aborted', 'AbortError')
    return new Blob([JSON.stringify(saveFlux(payload))], { type: 'application/json' })
  },
}

export const fluxRuntime: CreativeModeRuntime<FluxPayload> = {
  modeId: FLUX_MODE_ID,
  payloadSchema: FLUX_PAYLOAD_SCHEMA,
  // the editor replaces this with a sequence named in the reader's language
  create: () => createFluxDocument(),
  load: loadFlux,
  save: (payload) => ({ raw: saveFlux(payload), ...fluxLinks(payload) }),
  dispose() {
    // decoders and pictures belong to the player, and go when it does
  },
  applyPatch: (payload, patch) => applyFluxPatch(payload, patch as FluxPatch),
  invertPatch: (_payload, patch) => invertFluxPatch(patch as FluxPatch),
  select: (payload, objectIds): CreativeSelection => ({ objectIds: objectIds.filter((id) => isClip(payload.tree.objects[id])) }),
  transformPatch(payload, selection, matrix) {
    // a clip is placed by values that can move over time, so the matrix is read back into them
    const by = decompose(matrix as Matrix)
    return updateIn(
      payload.tree,
      selection.objectIds.flatMap((id) => {
        const c = payload.tree.objects[id]
        if (!isClip(c) || effectiveFlags(payload.tree, id).locked) return []
        const p = c.domain.placement
        return [{ ...c, domain: { ...c.domain, placement: { ...p, x: p.x + by.x, y: p.y + by.y, scale: p.scale * by.scaleX, rotation: p.rotation + (by.rotation * 180) / Math.PI } } }]
      }),
    )
  },
  canAnchorComment: (payload, objectId) => !!payload.tree.objects[objectId],
  exportFormats: () => [nativeExport],
  timeline: {
    durationMs(payload) {
      const s = sequencesOf(payload.tree)[0]
      return s ? framesToSeconds(sequenceLength(payload.tree, s.id), s.domain.rate) * 1000 : 0
    },
    frameRate(payload) {
      const s = sequencesOf(payload.tree)[0]
      return s ? fpsOf(s.domain.rate) : 25
    },
  },
}

export default fluxRuntime
