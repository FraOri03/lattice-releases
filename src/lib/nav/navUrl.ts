import type { ViewMode } from '@/types/model'
import { isSettingsSection, type SettingsSection } from '@/lib/settings/sections'
import {
  destinationToken,
  resolveDestination,
  type Destination,
} from '@/lib/dashboard/destinations'

/**
 * navUrl — the small centralized abstraction for serializing, validating and
 * restoring the app's navigable state to/from the URL (issue #10).
 *
 * The app has exactly TWO navigable surfaces (Phase 11.0):
 *
 *   dashboard — no project is open; `d=<destination>` says which one
 *   project   — a project is open: project · mode · board · one entity
 *
 * The dashboard's six destinations (Phase 13.1) ride as `d=…`, with Home as
 * the ABSENCE of the token so the bare root URL keeps meaning Home and every
 * link written before phase 15 keeps resolving. `p` wins over `d`: a URL
 * carrying a valid project is the project surface, and a stray `d` alongside
 * it is dropped exactly as `m=doc` without `p` is dropped.
 *
 * Settings (Phase 14.1) is neither: it is a screen that opens OVER whichever
 * surface you were on, so it rides alongside as `s=<section>` instead of
 * becoming a third surface. That is what lets closing it put you back exactly
 * where you were — the rest of the URL never went anywhere.
 *
 * Ids ride SHORT: `nid()` stamps a type prefix on every id it mints
 * (`proj_`, `board_`, `pres_`…) and inside the URL that prefix is dead weight,
 * because the param name already carries the type. The serializer drops it and
 * `resolveNav` puts it back, which takes ~16 characters off a full
 * project·board·entity link without renaming a single stored id. Both forms
 * are accepted on the way in, so every link written before this keeps working.
 *
 * Navigable identity inside a project is deliberately coarse: transient things
 * (card selection, drag positions, scroll, panel toggles) are NOT part of it,
 * so Back/Forward move between meaningful places instead of every
 * micro-interaction. Everything here is pure so parse/serialize/validate can be
 * unit-tested without a DOM.
 */

/**
 * What a tab can hold. `drawing` (37.23) is a Trace drawing — a creative
 * document, kept by the Creative Core rather than in the store's maps, which
 * is why its title and its existence are read from the store's mirror of
 * them (`drawings`) and why it opens in an environment rather than a section.
 */
export type NavEntityKind = 'note' | 'doc' | 'code' | 'sheet' | 'present' | 'asset' | 'drawing' | 'image' | 'scene' | 'layout' | 'film' | 'product'

/** Which shell surface is showing, as far as the URL is concerned. */
export type NavSurface = 'dashboard' | 'project'

/**
 * Every shell surface, including the one the URL deliberately cannot say
 * (Phase 31.3).
 *
 * `'admin'` is a third value for the shell's surface and NOT a third value
 * here, because this module is the URL contract and the admin surface has
 * no URL. That was a decision rather than an omission: this app has no
 * router, adding one is not 31.3's business, and a deep link into a view of
 * *other people's* projects is a link that can be sent to somebody.
 *
 * The consequence is deliberate too — a refresh leaves the admin surface,
 * because `resolveNav` can only answer `dashboard` or `project` and
 * `applyNav` follows it. An operator re-enters from the profile menu, which
 * is the only way in.
 */
export type ShellSurface = NavSurface | 'admin'

export interface NavState {
  projectId: string
  mode: ViewMode
  /**
   * Which creative environment, when `mode` is `creative` (phase 25).
   *
   * A second token rather than four more `m=` values: `ViewMode` gains one
   * value for the whole suite and this says which environment, so adding a
   * fifth environment does not touch the enum, the resolver or any of the
   * exhaustive switches over it. See the comment on `ViewMode` in
   * `src/types/model.ts` for the decision and its rejected alternative.
   *
   * `m=creative` without a `c=` the registry recognises is not a place, so it
   * degrades to the Board exactly as an unknown `m=` does.
   */
  creativeModeId?: string
  /**
   * Whether the split (second pane) layout is open. This is the LAYOUT, not a
   * section. For URL back-compatibility it is still serialized as the legacy
   * `m=split` token, so links shared before the IA refactor keep resolving.
   */
  split?: boolean
  boardId?: string
  entity?: { kind: NavEntityKind; id: string }
}

/**
 * The validated answer to "where are we?": either the dashboard (no project
 * open) or a project with its full navigable identity — plus, on either one,
 * the settings section showing over it.
 */
export type ResolvedNavigation = { settings?: SettingsSection } & (
  | { surface: 'dashboard'; destination: Destination; /** the project folder Home shows */ folderId?: string }
  | ({ surface: 'project' } & NavState)
)

/** The dashboard surface at Home — a shared constant so identity checks stay
 *  cheap. Any other destination is built by `resolveNav`. */
export const DASHBOARD_NAV: ResolvedNavigation = { surface: 'dashboard', destination: 'home' }

/** Legacy/compat URL token for the split layout (pre-IA-refactor deep links). */
const SPLIT_TOKEN = 'split'

const MODES: readonly ViewMode[] = [
  'board',
  'graph',
  'doc',
  'sheet',
  'presentation',
  'code',
  'photo',
  'comfy',
  'creative',
  'storage',
]

/**
 * Section an entity kind opens into — used to rebuild a `m=split` deep link,
 * and by the store to land on the right section when a tab session is
 * restored. One map, so the two can never disagree about where a note opens.
 */
export const ENTITY_MODE: Record<NavEntityKind, ViewMode> = {
  note: 'doc',
  doc: 'doc',
  code: 'code',
  sheet: 'sheet',
  present: 'presentation',
  asset: 'doc',
  drawing: 'creative',
  image: 'creative',
  scene: 'creative',
  layout: 'creative',
  film: 'creative',
  product: 'creative',
}

/**
 * The creative environment an entity opens in (37.23), for the kinds whose
 * section is `creative` — the mode is not enough there: it needs its
 * environment, set in the same step, or the shell asks the registry for none.
 */
export const ENTITY_ENVIRONMENT: Partial<Record<NavEntityKind, string>> = {
  drawing: 'trace',
  // 28.1: a Forge image, the same kind of creative document in its own environment
  image: 'forge',
  // 28.16.2: a 3D Studio scene, Forge's second kind of document. Listed after
  // the image, so an environment's default kind (`environmentEntity`) stays the image
  scene: 'forge',
  // 29.1: a Folio publication
  layout: 'folio',
  // 30.1: a Flux project
  film: 'flux',
  // 28.18: a publication made into an object, Forge's third kind
  product: 'forge',
}

/** The kind of tab an environment's documents are, the other way round. */
export function environmentEntity(modeId: string): NavEntityKind | null {
  for (const [kind, env] of Object.entries(ENTITY_ENVIRONMENT)) if (env === modeId) return kind as NavEntityKind
  return null
}

const ENTITY_KINDS: readonly NavEntityKind[] = [
  'note',
  'doc',
  'code',
  'sheet',
  'present',
  'asset',
  'drawing',
  'image',
  'scene',
  'layout',
  'film',
  'product',
]

export function isViewMode(x: string | undefined | null): x is ViewMode {
  return !!x && (MODES as readonly string[]).includes(x)
}
export function isEntityKind(x: string | undefined | null): x is NavEntityKind {
  return !!x && (ENTITY_KINDS as readonly string[]).includes(x)
}

/** Everything the URL carries an id for. */
type PrefixedId = NavEntityKind | 'project' | 'board'

/**
 * The type prefix `nid()` stamps onto each kind of id.
 *
 * Note `present` → `pres_`: the URL's kind token and the id's prefix are
 * genuinely different strings, which is why this is a map rather than a
 * `${kind}_` template.
 */
const ID_PREFIX: Record<PrefixedId, string> = {
  project: 'proj_',
  board: 'board_',
  note: 'note_',
  doc: 'doc_',
  code: 'code_',
  sheet: 'sheet_',
  present: 'pres_',
  asset: 'asset_',
  // a creative document's id (`newCreativeDocumentId`)
  drawing: 'cdoc_',
  image: 'cdoc_',
  scene: 'cdoc_',
  layout: 'cdoc_',
  film: 'cdoc_',
  product: 'cdoc_',
}

/**
 * The id as the URL writes it: without its type prefix. An id that never had
 * one (the seeded `b_welcome`, `n_welcome`) passes through untouched, and so
 * does a prefix with nothing after it.
 */
function shortId(thing: PrefixedId, id: string): string {
  const prefix = ID_PREFIX[thing]
  return id.startsWith(prefix) && id.length > prefix.length
    ? id.slice(prefix.length)
    : id
}

/**
 * What a URL token can mean, in resolution order: the token exactly as
 * written, then the token with its prefix restored.
 *
 * Bare-first is what lets the two forms coexist. A seeded id like `b_welcome`
 * means itself, not `board_b_welcome`; a pre-shortening link still says
 * `p=proj_a` and resolves on the first try. They cannot collide: `nid()` mints
 * `<prefix>_<base36>`, so a shortened id is never also somebody else's whole
 * id.
 */
function idCandidates(thing: PrefixedId, token: string): string[] {
  const prefix = ID_PREFIX[thing]
  return token.startsWith(prefix) ? [token] : [token, prefix + token]
}

/** Raw, unvalidated params straight off the URL. */
export interface RawNav {
  projectId?: string
  mode?: string
  boardId?: string
  entityKind?: string
  entityId?: string
  settings?: string
  destination?: string
  folderId?: string
  creativeModeId?: string
}

/** Parse a URL search string ("?p=…&m=…") into raw parts. */
export function parseNav(search: string): RawNav {
  const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search)
  const raw: RawNav = {}
  const p = q.get('p')
  if (p) raw.projectId = p
  const m = q.get('m')
  if (m) raw.mode = m
  const b = q.get('b')
  if (b) raw.boardId = b
  const e = q.get('e')
  if (e) {
    // "<kind>.<id>" — entity ids never contain a dot, and '.' survives
    // URLSearchParams unescaped (keeps the URL readable)
    const sep = e.indexOf('.')
    if (sep > 0) {
      raw.entityKind = e.slice(0, sep)
      raw.entityId = e.slice(sep + 1)
    }
  }
  const c = q.get('c')
  if (c) raw.creativeModeId = c
  const s = q.get('s')
  if (s) raw.settings = s
  const d = q.get('d')
  if (d) raw.destination = d
  const f = q.get('f')
  if (f) raw.folderId = f
  return raw
}

/**
 * Serialize nav state to a search string ("?p=…"). The dashboard at Home is
 * the param-less root URL, so it serializes to "".
 */
export function serializeNav(nav: ResolvedNavigation | null): string {
  if (!nav) return ''
  const q = new URLSearchParams()
  if (nav.surface === 'dashboard') {
    // Home is the absence of the token, so only the other five are written —
    // `destinationToken` is what makes `?d=home` unrepresentable
    const d = destinationToken(nav.destination)
    if (d) q.set('d', d)
    else if (nav.folderId) q.set('f', nav.folderId)
  }
  if (nav.surface === 'project' && nav.projectId) {
    q.set('p', shortId('project', nav.projectId))
    // split is a layout, serialized as the legacy `m=split` token so
    // pre-refactor links keep resolving; otherwise the section is the mode
    q.set('m', nav.split ? SPLIT_TOKEN : nav.mode)
    // the environment rides beside the mode, never inside it
    if (!nav.split && nav.mode === 'creative' && nav.creativeModeId) {
      q.set('c', nav.creativeModeId)
    }
    if (nav.boardId) q.set('b', shortId('board', nav.boardId))
    if (nav.entity) {
      q.set('e', `${nav.entity.kind}.${shortId(nav.entity.kind, nav.entity.id)}`)
    }
  }
  // settings rides over either surface, so it survives a dashboard URL that is
  // otherwise empty — `?s=appearance` is a real, shareable address
  if (nav.settings) q.set('s', nav.settings)
  const query = q.toString()
  return query ? `?${query}` : ''
}

/** Canonical identity string for dedup — two states are the "same place"
 *  iff their keys match (used to avoid pushing duplicate history entries). */
export function navKey(nav: ResolvedNavigation | null): string {
  if (!nav) return ''
  // opening and closing settings are navigation — Back has to undo them — so
  // the section is part of the identity on both surfaces
  const settings = nav.settings ? `settings:${nav.settings}` : ''
  if (nav.surface === 'dashboard') {
    // moving between destinations IS navigation, so the destination is part of
    // the identity — Home stays the bare `dashboard` key, which keeps every
    // pre-phase-15 history entry comparing equal to itself
    return ['dashboard', destinationToken(nav.destination) ?? '', nav.folderId ? `folder:${nav.folderId}` : '', settings]
      .filter(Boolean)
      .join('|')
  }
  return [
    nav.projectId,
    nav.split ? SPLIT_TOKEN : nav.mode,
    // switching environment IS navigation, so Back has to undo it
    nav.mode === 'creative' && !nav.split ? (nav.creativeModeId ?? '') : '',
    nav.boardId ?? '',
    nav.entity ? `${nav.entity.kind}:${nav.entity.id}` : '',
    settings,
  ].join('|')
}

/**
 * Read side of validation: the store exposes just enough to check existence
 * and ownership without navUrl importing the store (keeps it pure/testable).
 */
export interface NavSnapshot {
  hasProject: (id: string) => boolean
  /** Is this one of the dashboard's project folders? */
  hasProjectFolder?: (id: string) => boolean
  /**
   * Is this a creative environment that exists AND can be entered right now?
   *
   * Asked of the caller rather than answered from the registry directly,
   * exactly as project and entity existence are: this module stays pure, and
   * "can be entered" is a runtime question — an environment whose engine is a
   * later phase, or whose machine lacks WebGL2, must not be restorable from a
   * link.
   */
  creativeModeAvailable: (id: string) => boolean
  boardBelongsTo: (boardId: string, projectId: string) => boolean
  firstBoardOf: (projectId: string) => string | undefined
  entityExists: (kind: NavEntityKind, id: string, projectId: string) => boolean
}

/**
 * Turn raw URL params into a validated surface, degrading unknown ids safely:
 *
 *   no project param / unknown project → the dashboard (there is no "guess a
 *     project" fallback: landing in someone else's or a deleted project would
 *     be a worse answer than Home)
 *   unknown destination                → Home (never a guess)
 *   unknown project folder             → Home, the whole workspace
 *   a valid project alongside `d`      → the project; `d` is dropped
 *   bad mode                           → `board`
 *   board outside the project          → that project's first board
 *   missing entity                     → dropped (its mode still opens, empty)
 *   unknown settings section           → dropped (settings simply stays shut)
 *
 * Every id is looked up in both its short and its prefixed form, so `p=a` and
 * `p=proj_a` are the same address.
 */
export function resolveNav(raw: RawNav, snap: NavSnapshot): ResolvedNavigation {
  // settings is validated on its own: it rides over whichever surface the rest
  // of the params resolve to, and an unknown section is simply dropped rather
  // than opening the screen somewhere arbitrary
  const settings = isSettingsSection(raw.settings) ? raw.settings : undefined
  const projectId = raw.projectId
    ? idCandidates('project', raw.projectId).find((id) => snap.hasProject(id))
    : undefined
  if (!projectId) {
    // the dashboard is where `d` means anything; an unknown value degrades to
    // Home rather than leaving the surface addressed by a token nobody owns
    const destination = resolveDestination(raw.destination)
    const folderId =
      destination === 'home' && raw.folderId && snap.hasProjectFolder?.(raw.folderId) ? raw.folderId : undefined
    if (destination === 'home' && !settings && !folderId) return DASHBOARD_NAV
    return {
      surface: 'dashboard',
      destination,
      ...(folderId ? { folderId } : {}),
      ...(settings ? { settings } : {}),
    }
  }
  const boardId =
    (raw.boardId
      ? idCandidates('board', raw.boardId).find((id) =>
          snap.boardBelongsTo(id, projectId),
        )
      : undefined) ?? snap.firstBoardOf(projectId)
  let entity: NavState['entity']
  if (isEntityKind(raw.entityKind) && raw.entityId) {
    const kind = raw.entityKind
    const id = idCandidates(kind, raw.entityId).find((c) =>
      snap.entityExists(kind, c, projectId),
    )
    if (id) entity = { kind, id }
  }
  // `m=split` is the layout, not a section: turn it into the split flag and
  // derive the underlying section from the open entity (or the Board).
  const split = raw.mode === SPLIT_TOKEN
  let mode: ViewMode = split
    ? entity
      ? ENTITY_MODE[entity.kind]
      : 'board'
    : isViewMode(raw.mode)
      ? raw.mode
      : 'board'
  // a creative link is only a place while the environment it names is one:
  // an unregistered id, an engine that is a later phase, or a machine that
  // cannot run it all degrade to the Board rather than to an empty shell.
  // A link to a drawing that leaves out its environment (37.23) is in the
  // one the drawing opens in
  let creativeModeId: string | undefined
  if (mode === 'creative') {
    const wanted = raw.creativeModeId ?? (entity ? ENTITY_ENVIRONMENT[entity.kind] : undefined)
    if (wanted && snap.creativeModeAvailable(wanted)) {
      creativeModeId = wanted
    } else {
      mode = 'board'
    }
  }
  return {
    surface: 'project',
    projectId,
    mode,
    creativeModeId,
    split: split || undefined,
    boardId,
    entity,
    settings,
  }
}
