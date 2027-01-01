import { nid } from '../../id.js'
import { IDENTITY, type Matrix } from './transform.js'

/**
 * The creative object (25.4) — the shared primitive every creative document is
 * built from, and the boundary between what the Core knows and what it does
 * not.
 *
 * The Core sees identity, a place in a hierarchy, a transform, bounds,
 * metadata and four flags. What is *inside* — pixel data, Bézier geometry, a
 * text storyline, a stretch of time-based media — is the mode's, and arrives
 * here as a `domain` payload with a discriminating `type` the Core never
 * switches on.
 *
 * ## Why a closed envelope plus a tagged payload
 *
 * #140 names the design risk exactly: an open schema that every mode partially
 * fills is "a monolith with extra steps". The alternative it asks for, and the
 * one implemented here, is a small closed set of shared fields plus a typed,
 * discriminated domain payload. The test of it is honest: if a Folio frame and
 * a Flux clip both round-trip through this model without either being
 * distorted, the envelope is the right size. Two structurally different stub
 * domains exist for precisely that check.
 *
 * ## Ordering under concurrent insertion
 *
 * Siblings are ordered by a **fractional index** string, not by an array
 * position. Two collaborators inserting between the same pair of siblings each
 * mint a key strictly between their neighbours; the keys sort deterministically
 * on every client without a rebalancing pass and without either insertion
 * moving the other. An array index would need one edit to renumber every
 * following sibling, which is the single most reliable way to make a CRDT
 * document diverge.
 */

/** The four flags, and the two distinctions #140 asks to be made explicit. */
export interface CreativeObjectFlags {
  /** Not drawn, anywhere. Implies it is not exported either. */
  hidden: boolean
  /**
   * Drawn on the canvas, omitted from output. This is the half of "hidden"
   * that is not hiding: a guide layer, a printer mark, a note to a colleague.
   * Keeping it separate is what lets a person see something while working and
   * still ship a file without it.
   */
  excludeFromExport: boolean
  /** Cannot be mutated. Still selectable, so its properties can be read. */
  locked: boolean
  /**
   * Not picked by a pointer. Distinct from `locked`: a background photograph
   * is usually editable but must not be grabbed by every stray click, and a
   * locked object still has to be reachable from the layer tree to be
   * unlocked. Conflating the two is why "why can I not select this" is the
   * oldest question in every layer panel.
   */
  hitTestable: boolean
}

export const DEFAULT_FLAGS: CreativeObjectFlags = {
  hidden: false,
  excludeFromExport: false,
  locked: false,
  hitTestable: true,
}

export interface CreativeObjectMetadata {
  /** Free-text note, user-authored. */
  notes?: string
  tags?: readonly string[]
  /** Arbitrary key/values a mode or an integration attaches. */
  custom?: Readonly<Record<string, string>>
  /** Local identity id of whoever created it — see `lib/collab/localIdentity`. */
  authorId?: string
  createdAt?: number
  modifiedAt?: number
}

/** A reference an object holds, resolved by the interop layer (25.6). */
export type ObjectReference =
  | { kind: 'asset'; refId: string; assetId: string }
  | { kind: 'object'; refId: string; documentId: string; objectId: string }
  | { kind: 'document'; refId: string; documentId: string }

/**
 * The mode payload. `type` is namespaced by mode (`trace.path`, `flux.clip`)
 * so two environments cannot claim the same tag, and so a payload found in a
 * document names its owner without a lookup.
 */
export interface DomainPayload {
  readonly type: string
}

export interface CreativeObject<D extends DomainPayload = DomainPayload> {
  id: string
  /** `null` for a root-level object. */
  parentId: string | null
  /** Fractional index among siblings — see the module comment. */
  order: string
  name: string
  /** Local transform: this object space into its parent space. */
  transform: Matrix
  flags: CreativeObjectFlags
  metadata: CreativeObjectMetadata
  references: readonly ObjectReference[]
  /**
   * Per-object schema version, so one object type can evolve without
   * rewriting the whole document format. The document payload version says
   * "this is a Trace drawing v3"; this says "this particular path is a v2
   * path inside it", which is what lets a new gradient stop format ship
   * without invalidating every drawing that has no gradients.
   */
  schema: number
  domain: D
}

export const OBJECT_ID_PREFIX = 'cobj'

export function newObjectId(): string {
  return nid(OBJECT_ID_PREFIX)
}

export interface CreateObjectInput<D extends DomainPayload> {
  domain: D
  name: string
  order: string
  parentId?: string | null
  transform?: Matrix
  flags?: Partial<CreativeObjectFlags>
  metadata?: CreativeObjectMetadata
  schema?: number
  id?: string
}

export function createObject<D extends DomainPayload>(
  input: CreateObjectInput<D>,
): CreativeObject<D> {
  return {
    id: input.id ?? newObjectId(),
    parentId: input.parentId ?? null,
    order: input.order,
    name: input.name,
    transform: input.transform ?? IDENTITY,
    flags: { ...DEFAULT_FLAGS, ...input.flags },
    metadata: input.metadata ?? {},
    references: [],
    schema: input.schema ?? 1,
    domain: input.domain,
  }
}

/**
 * Fractional index between two sibling keys (25.4).
 *
 * Keys are strings over the digits `0-9A-Za-z` compared lexicographically.
 * `between(a, b)` returns a key strictly between them, extending the string
 * when there is no digit left in the gap. `between(null, null)` seeds the
 * first sibling in the middle of the space so the first insertion on either
 * side is still one character.
 *
 * The invariant the tests hold it to is the one that matters under
 * concurrency: for any `a < b`, `a < between(a, b) < b`, for keys of any
 * length — including the adversarial case where `b` is `a` plus one digit.
 */
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const BASE = DIGITS.length
const MID = DIGITS[Math.floor(BASE / 2)]

/**
 * A key is read as the base-62 fraction `0.<digits>`; a digit past the end of
 * a key is 0. That is what makes lexicographic string comparison and numeric
 * order agree — on the condition every generated key holds: **no key ends in
 * the lowest digit**. `'A'` and `'A0'` are the same fraction and different
 * strings, so allowing a trailing `0` would let two keys be simultaneously
 * equal and unequal, which is a comparator that sorts differently on two
 * clients. Both branches below return a final digit of at least 1.
 */
function digitAt(key: string, i: number): number {
  return i < key.length ? DIGITS.indexOf(key[i]) : 0
}

/**
 * A key strictly greater than `tail`, with no upper bound.
 *
 * It steps **one digit** at the first position that has room, rather than
 * jumping to the middle of what is left. The middle leaves room to insert
 * later, but it halves the space on every append: appending one object after
 * another — which is how a drawing is made — used about five appends per
 * character, so a layer of 50,000 paths carried order keys nine thousand
 * characters long (26.1, measured at the 25.7 target). One step spends one
 * digit of 62 per append instead of half of what remains, and an insert
 * between two such keys costs one extra character when it happens — the cost
 * paid by the rarer operation.
 */
function above(tail: string): string {
  let prefix = ''
  for (let i = 0; ; i++) {
    const d = digitAt(tail, i)
    if (BASE - d > 1) return prefix + DIGITS[d + 1]
    prefix += DIGITS[d]
  }
}

export function orderBetween(a: string | null, b: string | null): string {
  if (a !== null && b !== null && a >= b) {
    throw new Error(`order keys out of sequence: ${a} >= ${b}`)
  }
  let prefix = ''
  for (let i = 0; ; i++) {
    const lo = a === null ? 0 : digitAt(a, i)
    const hi = b === null ? BASE : digitAt(b, i)
    // room for a digit strictly between the two bounds: take the middle one
    if (hi - lo > 1) return prefix + DIGITS[lo + Math.floor((hi - lo) / 2)]
    // adjacent digits: go below `b` by taking `a`'s digit, after which `b`
    // no longer constrains anything and the rest only has to beat `a`'s tail
    if (hi - lo === 1) return prefix + DIGITS[lo] + above(a === null ? '' : a.slice(i + 1))
    // identical digits: they are a shared prefix, so descend
    prefix += DIGITS[lo]
  }
}

/** The first key in an empty list. */
export function firstOrder(): string {
  return MID
}

/**
 * `count` keys after `after`, in order, for a bulk insertion — a paste, an
 * import, a generated scene.
 *
 * Appending them one at a time costs a character every few dozen keys; laying
 * them out together costs only the digits the count needs: a common prefix
 * greater than `after`, then a fixed-width counter, then a closing digit so no
 * key ends in the lowest one. Ten thousand keys are six characters longer than
 * their prefix, not three hundred.
 */
export function orderKeysAfter(after: string | null, count: number): string[] {
  if (count <= 0) return []
  const prefix = orderBetween(after, null)
  let width = 1
  while (Math.pow(BASE, width) <= count) width++
  const keys: string[] = []
  for (let i = 1; i <= count; i++) {
    let n = i
    let digits = ''
    for (let k = 0; k < width; k++) {
      digits = DIGITS[n % BASE] + digits
      n = Math.floor(n / BASE)
    }
    keys.push(prefix + digits + MID)
  }
  return keys
}
