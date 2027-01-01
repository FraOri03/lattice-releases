/**
 * The creative clipboard (25.5): an internal rich clipboard, system clipboard
 * interchange, and **cross-mode paste negotiation**.
 *
 * ## Negotiation, not conversion
 *
 * Copying in one environment and pasting in another is the everyday case in a
 * suite, and the everyday failure is a silent conversion: a vector shape
 * pasted into a raster environment arriving as pixels without anybody being
 * asked. So a clipboard payload carries **every representation the source can
 * offer, in preference order**, and the destination picks the best one it can
 * accept. When the best available representation loses information, the paste
 * says so before it happens — the same rule 25.6 applies to placement.
 *
 * ## Why the internal clipboard is not the system one
 *
 * The system clipboard is text and images. Everything that makes a paste
 * useful inside the suite — object identity, hierarchy, references to project
 * assets and swatches — does not survive it. So the internal clipboard holds
 * the real thing and the system clipboard gets a flattened companion, which is
 * what makes copy-to-another-app work without making copy-inside-Lattice lossy.
 */

export type ClipboardRepresentationKind =
  /** The source environment's own objects. Lossless, and only it understands. */
  | 'native'
  /** The shared object model: identity, hierarchy, transforms, metadata. */
  | 'core-objects'
  /** Vector geometry as a portable description. */
  | 'vector'
  /** Raster pixels. */
  | 'raster'
  /** Plain text. */
  | 'text'
  /** A reference to the source rather than a copy of it. */
  | 'link'

export interface ClipboardRepresentation {
  kind: ClipboardRepresentationKind
  /** The environment that produced it, for `native`. */
  modeId?: string
  data: unknown
  /** True when producing this representation already lost something. */
  lossy: boolean
  /** i18n key naming what was lost, shown before a lossy paste. */
  lossKey?: string
}

export interface ClipboardPayload {
  /** Best first. The destination walks it and takes the first it accepts. */
  representations: ClipboardRepresentation[]
  sourceModeId: string
  sourceDocumentId: string
  copiedAt: number
}

export interface PasteCapability {
  modeId: string
  /** Which kinds this environment can paste, best first. */
  accepts: readonly ClipboardRepresentationKind[]
}

export type PasteNegotiation =
  | { ok: true; representation: ClipboardRepresentation; warnKey?: string }
  | {
      ok: false
      reasonKey: string
      /**
       * What the payload was offering, so a destination can say which forms it
       * turned down rather than only that it turned something down. The
       * refusal message stays one string; this is the part a caller composes.
       */
      offered: ClipboardRepresentationKind[]
    }

/**
 * Pick the representation a destination should paste.
 *
 * The destination's preference order wins over the source's, because the
 * destination is the one that knows what it can do well: a raster environment
 * offered both `vector` and `raster` should take the vector and rasterise it
 * itself at the right resolution, rather than accept whatever the source
 * happened to rasterise at.
 */
export function negotiatePaste(
  payload: ClipboardPayload,
  capability: PasteCapability,
): PasteNegotiation {
  // pasting back into the environment that copied gets the native form
  if (payload.sourceModeId === capability.modeId) {
    const native = payload.representations.find((r) => r.kind === 'native')
    if (native) return { ok: true, representation: native }
  }
  for (const kind of capability.accepts) {
    const found = payload.representations.find(
      (r) => r.kind === kind && (kind !== 'native' || r.modeId === capability.modeId),
    )
    if (found) {
      return found.lossy
        ? { ok: true, representation: found, warnKey: found.lossKey }
        : { ok: true, representation: found }
    }
  }
  // 34.9 (#412): this used to return `creative.link.cycleRefused` — "that
  // would place a document inside itself" — for a paste that involves no link,
  // no document and no cycle. A nearby key was borrowed because the catalogue
  // had no paste string at all; a refusal that names the wrong cause is worse
  // than a generic one, because the person who reads it goes and looks at
  // their document structure.
  return {
    ok: false,
    reasonKey: 'creative.paste.refused',
    offered: payload.representations.map((r) => r.kind),
  }
}

class CreativeClipboard {
  private payload: ClipboardPayload | null = null

  write(payload: ClipboardPayload): void {
    this.payload = payload
  }

  read(): ClipboardPayload | null {
    return this.payload
  }

  clear(): void {
    this.payload = null
  }
}

export const creativeClipboard = new CreativeClipboard()
