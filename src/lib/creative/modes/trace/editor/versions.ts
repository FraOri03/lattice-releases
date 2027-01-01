import { EMPTY_RECT, isEmpty, union, type Rect } from '../../../object/bounds'
import { encodePng } from '../../../services/png'
import type { Palette } from '../../../services/swatches'
import type { VersionPolicy } from '../../../services/versions'
import { sortedArtboards } from '../model/document'
import { SceneIndex } from '../model/scene'
import { loadTrace, saveTrace } from '../model/serialize'
import { TRACE_PAYLOAD_SCHEMA, type TracePayload } from '../model/types'
import { renderRegion } from '../render/exportRender'

/**
 * Versions of a drawing (26.13): when one is worth taking, what it carries,
 * and what it looks like.
 *
 * ## The policy, for a vector document
 *
 * A version is the whole drawing — at the 25.7 target, tens of megabytes of
 * JSON — so "a snapshot per autosave" is the wrong policy, as #157 says, and
 * so is a fixed interval: the cost of a version grows with the drawing, and
 * so does the interval between automatic ones.
 *
 * | drawing | an automatic version once there have been | and at least |
 * |---|---|---|
 * | under 10,000 objects | 25 committed steps | 10 minutes since the last |
 * | 10,000 – 50,000 | 100 steps | 30 minutes |
 * | 50,000 and more | 100 steps | an hour |
 *
 * The policy only says a version is *due*; the app's `AutoSnapshot` takes it
 * at its next pass, as it does for every other kind of document. A version
 * someone saves by name is taken at once, whatever the policy says.
 *
 * ## What a version carries
 *
 * The drawing as stored (`saveTrace`), a preview — the artboards drawn by the
 * reference rasteriser into 240 × 160 — and what changed since the last one,
 * in words: added, removed, changed objects. A drawing past 20,000 objects
 * gets no preview: drawing one would hold the page for seconds, and the list
 * says the counts instead.
 */

export const TRACE_VERSION_POLICY: VersionPolicy = {
  due({ edits, sinceMs, size }) {
    const steps = size >= 10_000 ? 100 : 25
    const minutes = size >= 50_000 ? 60 : size >= 10_000 ? 30 : 10
    return edits >= steps && sinceMs >= minutes * 60_000
  },
}

export const PREVIEW_MAX_OBJECTS = 20_000
const PREVIEW_W = 240
const PREVIEW_H = 160

/** A stored version's body: the drawing as saved, and the schema it was saved at. */
export interface StoredVersion {
  schema: number
  raw: unknown
}

export function versionData(payload: TracePayload): StoredVersion {
  return { schema: TRACE_PAYLOAD_SCHEMA, raw: saveTrace(payload) }
}

/** The drawing a version holds — `null` when it cannot be read (a newer build's, or damaged). */
export function versionDrawing(data: unknown): TracePayload | null {
  const v = data as Partial<StoredVersion> | null
  if (!v || typeof v.schema !== 'number' || v.schema > TRACE_PAYLOAD_SCHEMA) return null
  try {
    return loadTrace(v.raw, v.schema)
  } catch {
    return null
  }
}

function toBase64(bytes: Uint8Array): string {
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** What a preview frames: the artboards, or the artwork when there are none. */
function previewRegion(payload: TracePayload): Rect {
  let acc: Rect = EMPTY_RECT
  for (const a of sortedArtboards(payload.artboards)) acc = union(acc, { x: a.x, y: a.y, width: a.width, height: a.height })
  return isEmpty(acc) ? SceneIndex.forPayload(payload).contentBounds() : acc
}

/** A small PNG of the drawing, as a data URL; `null` past {@link PREVIEW_MAX_OBJECTS} or for an empty drawing. */
export async function drawingPreview(payload: TracePayload, options: { palette?: Palette; documentId?: string | null } = {}): Promise<string | null> {
  if (Object.keys(payload.tree.objects).length > PREVIEW_MAX_OBJECTS) return null
  const region = previewRegion(payload)
  if (isEmpty(region)) return null
  const ppu = Math.min(PREVIEW_W / region.width, PREVIEW_H / region.height)
  const surface = renderRegion(payload, region, ppu, { background: { r: 1, g: 1, b: 1, a: 1 }, palette: options.palette, documentId: options.documentId })
  const out = new Uint8Array(surface.width * surface.height * 4)
  for (let i = 0; i < out.length; i += 4) {
    const a = surface.data[i + 3]
    out[i + 3] = Math.round(Math.min(1, a) * 255)
    if (a > 0) {
      out[i] = Math.round(Math.min(1, surface.data[i] / a) * 255)
      out[i + 1] = Math.round(Math.min(1, surface.data[i + 1] / a) * 255)
      out[i + 2] = Math.round(Math.min(1, surface.data[i + 2] / a) * 255)
    }
  }
  const png = await encodePng(out, surface.width, surface.height)
  return `data:image/png;base64,${toBase64(png)}`
}

/** A version as lines — one per object, kind and name — for a diff between two versions. */
export function drawingInventory(data: unknown): string {
  const payload = versionDrawing(data)
  if (!payload) return ''
  return Object.values(payload.tree.objects)
    .map((o) => `${o.domain.type.replace('trace.', '')} · ${o.name}`)
    .sort()
    .join('\n')
}
