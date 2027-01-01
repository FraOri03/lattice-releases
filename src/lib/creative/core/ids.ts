/**
 * The identifier space of the Creative Core (25.1).
 *
 * Three id kinds, all of them strings, all of them stable across save/load
 * and all of them minted through `nid()` so they cannot collide with the
 * ids the rest of the app already stores. They are separated here rather
 * than declared beside their consumers because every one of them is written
 * into something permanent — a URL token, a persisted workspace preset, a
 * shortcut map, a serialised document — and a permanent contract is worth
 * being able to read in one place.
 */

/**
 * The id of a creative environment: Trace, Forge, Folio, Flux, and the two
 * stub environments the Core is proven against.
 *
 * This is deliberately a plain `string` alias and not a closed union. The
 * whole of phase 25 exists so that adding an environment does not touch the
 * Core, and a union here would make every new environment a Core edit —
 * exactly the thing the phase is shaped to prevent. What guards it instead
 * is the registry: an id that nobody registered resolves to nothing, loudly.
 */
export type CreativeModeId = string

/**
 * The kind of document an environment owns, e.g. `trace.drawing`. Separate
 * from the mode id because one environment may eventually own more than one
 * document kind (a Folio *book* and a Folio *page template*), and because a
 * document names its kind in its own serialised envelope, where "the mode
 * that happened to open it" is not a fact worth persisting.
 */
export type CreativeDocumentKind = string

/** Prefix `nid()` stamps on a creative document id. */
export const CREATIVE_DOC_PREFIX = 'cdoc'

/** True for an id minted by `newCreativeDocumentId`, or an id shaped like one. */
export function isCreativeDocumentId(id: string): boolean {
  return id.startsWith(`${CREATIVE_DOC_PREFIX}_`) && id.length > CREATIVE_DOC_PREFIX.length + 1
}
