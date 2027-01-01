import type { Edge, Node } from '@xyflow/react'

/** A markdown document. Lives independently of any board. */
export interface NoteDoc {
  id: string
  title: string
  content: string // markdown, supports [[wikilinks]]
  tags: string[]
  createdAt: number
  updatedAt: number
  /** owning project (Phase 6); entities without one belong to the default project */
  projectId?: string
  /** sidebar folder inside its category; unset = unfiled */
  folderId?: string
  /**
   * On the Starred shelf (15.2). Same concept and same representation as
   * `Project.starred`, so one star means one thing across every kind; unset
   * is the same as false, which is why no migration is needed.
   */
  starred?: boolean
  /**
   * In the trash since this moment (15.6). Absent means live.
   *
   * A soft delete HIDES the record rather than moving it: the payload stays
   * exactly where it was, which is what makes restore free, keeps the bytes
   * countable while they are still occupied, and leaves the Drive mirror
   * untouched until a purge actually runs.
   */
  deletedAt?: number
  /** Who put it there — a display name, for the row that says so. */
  deletedBy?: string
}

/* ---------------- projects (Phase 6) ---------------- */

/**
 * A project is an organizational space (like ChatGPT/Claude projects): it
 * owns boards, notes, documents, spreadsheets, code files and assets.
 * Entities point at their project via projectId; the project itself holds
 * only metadata. storageRoot is the project's logical path inside the
 * cloud vault (e.g. "projects/proj_x1") — an address, not a folder name:
 * on Drive that folder is NAMED after the project and matched by id, see
 * GoogleDriveStorageProvider.
 */
export interface Project {
  id: string
  name: string
  description: string
  /** single emoji/short glyph shown in the switcher */
  icon: string
  color: CardColor
  createdAt: number
  updatedAt: number
  archived: boolean
  starred: boolean
  /** The project a new vault starts from (40.4). Its id is random, so this is how it is told. */
  starter?: boolean
  /** In the trash since this moment (15.6). Absent means live. */
  deletedAt?: number
  /** Who put it there — a display name, for the row that says so. */
  deletedBy?: string
  /**
   * When each lifecycle flag last CHANGED, as opposed to when the record
   * last changed (22.17).
   *
   * `archived`, `starred` and the soft-delete state are decisions with a
   * direction, not values that happen to be attached to a project. Resolving
   * them by `updatedAt` — one clock for the whole record — means a restore
   * performed on one device loses to a stale trashed copy on another that
   * merely has a newer timestamp, from a rename, a clock skew, or the order
   * two syncs interleaved. The project goes back into the trash on every
   * device, nothing says why, and thirty days later the purge is real.
   *
   * So each of the three carries the moment its own transition happened,
   * and `mergeProjectRecord` settles them field by field. Absent on records
   * written before this existed, where the whole-record timestamp is still
   * the only answer available.
   */
  lifecycleAt?: {
    deletedAt?: number
    archived?: number
    starred?: number
  }
  /**
   * The account that created it, which is the account that owns it.
   *
   * Recorded once, here, because ownership decided later is ownership decided
   * by whoever happens to open the project first — and that produced projects
   * with four owners, one per device that ever saw them. This field travels
   * with the project, so every device agrees on the same answer instead of
   * appointing itself.
   *
   * Absent on projects created before this was recorded; `ensureOwner` still
   * falls back for those, and only for those.
   */
  createdBy?: ProjectCreator
  /**
   * A shell, waiting for the project it stands for to arrive (18.5).
   *
   * Set by `bootstrapProject` on a device that has been given access to a
   * project it has never held: the room cannot be joined without a project to
   * make active, so a placeholder goes in first and the identity that
   * replaces it comes back over the room.
   *
   * It is deliberately part of the record rather than a transient flag. A
   * bootstrap can be interrupted — a closed tab, a dead link, a browser
   * reload — and a shell that survived one has to be recognisable as a shell
   * afterwards, or it is a project named "…" that nobody can explain. Every
   * fold that lists projects skips these, and the descriptor clears the flag
   * as it fills the record in.
   */
  pendingBootstrap?: boolean
  storageRoot: string
  settings: ProjectSettings
}

/** Who made a project. Enough to open its ACL slot without a second lookup. */
export interface ProjectCreator {
  userId: string
  /** Lowercased; '' when the creator was a guest with no account. */
  email: string
  name: string
  avatarUrl: string
}

/**
 * How code files are edited together (Phase 8):
 *  - collaborative: CRDT multiplayer — several people type at once,
 *    merges are deterministic (Yjs)
 *  - checkout: soft file lock — one active editor at a time, others
 *    request control; owner/admin may force-unlock
 */
export type CodeEditingPolicy = 'collaborative' | 'checkout'

export interface ProjectSettings {
  /** GitHub code-sync link: only code documents ever sync to GitHub */
  github?: {
    /** "owner/repo" */
    repo: string
    /** feature branch Lattice commits to — never the default branch */
    branch: string
    /** repo default branch (protected; Lattice never commits to it) */
    defaultBranch: string
  }
  /** code collaboration mode; default 'collaborative' */
  codeEditingPolicy?: CodeEditingPolicy
  [key: string]: unknown
}

/* ---------------- workspaces (Phase 8) ---------------- */

/**
 * A workspace is the organizational layer ABOVE projects:
 * Workspace → Projects → boards/docs/sheets/presentations/code/assets.
 * Projects link to workspaces through workspace.projectIds; the project
 * records themselves stay unchanged. The information architecture stops
 * here on purpose — no deeper nesting.
 *
 * Enforcement note: access control is enforced per PROJECT (realtime
 * room ACLs); workspace membership is organizational grouping.
 */
/** A folder of projects on the dashboard: one workspace's own way of arranging them. */
export interface ProjectFolder {
  id: string
  name: string
  projectIds: string[]
  createdAt: number
}

export interface Workspace {
  id: string
  name: string
  /** single emoji/short glyph shown in the switcher */
  icon: string
  color: CardColor
  ownerId: string
  memberIds: string[]
  projectIds: string[]
  /** Absent until the first folder is made. */
  folders?: ProjectFolder[]
  settings: Record<string, unknown>
  archived: boolean
  /** the automatically created personal workspace (undeletable) */
  personal: boolean
  createdAt: number
  updatedAt: number
}

/* ---------------- sidebar folders ---------------- */

/**
 * The sidebar sections that can hold user folders. These mirror the
 * existing type-based grouping — folders live INSIDE a category, so an
 * item never changes type by being filed.
 */
export type FolderCategory =
  | 'boards'
  | 'docs'
  | 'sheets'
  | 'presentations'
  | 'code'
  | 'notes'
  | 'assets'

/** The sidebar's sections: those that can have folders, and the creative files, which are one list. */
export type SidebarSection = FolderCategory | 'creative'

export const FOLDER_CATEGORIES: FolderCategory[] = [
  'boards',
  'docs',
  'sheets',
  'presentations',
  'code',
  'notes',
  'assets',
]

/**
 * A user-created folder inside one sidebar category, scoped to a project.
 *
 * Membership is stored on the ITEM (`folderId`), exactly like `projectId`
 * already is: an item with no folderId is simply unfiled, which is what
 * every pre-folder vault looks like, so the feature needs no data rewrite.
 * Deleting a folder therefore only has to clear that pointer — the items
 * survive as unfiled unless the user explicitly asks otherwise.
 */
export interface Folder {
  id: string
  name: string
  category: FolderCategory
  projectId?: string
  /** sort position within its category, ascending */
  order: number
  /** collapsed in the sidebar; persisted so it survives a refresh */
  collapsed: boolean
  createdAt: number
  updatedAt: number
}

/* ---------------- account (Phase 6) ---------------- */

/**
 * Sign-in methods as the account UI names them. It is the {@link
 * import('./identity').IdentityProvider} set plus `github`, which is a
 * repository connection rather than a way of signing in.
 */
export type AuthProviderId = 'google' | 'github' | 'mock' | 'email'

/** How someone says they use Lattice. Collected in 14.2; nothing reads it yet. */
export type UsageType = 'personal' | 'work' | 'education'

export interface Account {
  id: string
  /**
   * The EFFECTIVE display name — what cards, comments, presence and
   * invitations show. It starts as whatever the provider reported and becomes
   * the user's own the moment they edit it (14.2), which is why every consumer
   * can keep reading this one field.
   */
  name: string
  email: string
  /** The effective avatar, same rule as `name`. */
  avatarUrl: string
  /** which identity/service providers this account has connected */
  providers: AuthProviderId[]
  /**
   * What the provider last reported, kept so an override can be undone and so
   * the UI can say "your Google account says X" instead of guessing.
   */
  providerProfile?: { name: string; avatarUrl: string }
  /** Set once the user edits it: sign-in must then stop overwriting it. */
  nameOverridden?: boolean
  avatarOverridden?: boolean
  usageType?: UsageType
  createdAt: number
  updatedAt: number
}

/* ---------------- sync (Phase 6) ---------------- */

export type SyncStatus =
  | 'idle'
  | 'connecting'
  | 'syncing'
  | 'synced'
  | 'offline'
  | 'error'
  | 'disabled'

export interface SyncConflict {
  /** entity kind + id, e.g. "doc:doc_x1" */
  key: string
  title: string
  localUpdatedAt: number
  remoteUpdatedAt: number
  /** how the resolver settled it (Phase 6 default: newest wins, loser kept) */
  resolution: 'local' | 'remote'
}

export interface SyncState {
  provider: 'google-drive' | 'none'
  status: SyncStatus
  lastSyncAt: number | null
  pendingChanges: number
  conflicts: SyncConflict[]
  error: string | null
  /**
   * What the Drive mirror measurably holds, refreshed from Drive itself.
   * Null until the first measurement lands (or when there is no mirror) —
   * which is why the status panel must render "not measured yet" rather
   * than falling back to the local total and calling it Drive.
   */
  driveUsage: {
    bytes: number
    files: number
    /** Whole-account figures, not Lattice's. */
    quotaLimit?: number
    quotaUsage?: number
  } | null
}

/* ---------------- assets ---------------- */

export type AssetKind =
  | 'pdf'
  | 'image'
  | 'video'
  | 'audio'
  | 'model3d'
  | 'document' // doc, docx, odt, rtf — editable since Phase 2
  | 'spreadsheet' // xls, xlsx, ods, csv — editable since Phase 4
  | 'presentation' // ppt, pptx, odp — editable in Phase 5
  | 'file' // anything else, kept as an attachment

/**
 * Multi-file asset bundle (Phase 8): a main file (.gltf, .obj) plus the
 * companion files it references by RELATIVE path (buffers, materials,
 * textures). Dependencies are regular assets; the map lets viewers
 * resolve `textures/wood.png` to the right stored blob.
 */
export interface AssetBundleInfo {
  /** normalized relative path (as referenced by the main file) → asset id */
  dependencies: Record<string, string>
}

/**
 * Web-conversion lifecycle for a video asset (upload → convert). Only
 * meaningful when AssetDoc.kind === 'video'.
 *  - queued/converting: a background ffmpeg.wasm job is running (or
 *    waiting behind another one — one video transcodes at a time)
 *  - done: the stored blob IS the converted, web-friendly file; the
 *    pre-conversion original is gone (never kept twice — "a single usable
 *    video resource")
 *  - skipped: conversion was not attempted (e.g. the file is over the
 *    auto-convert size ceiling, or no worker is available) — the ORIGINAL
 *    upload is what plays; skippedReason explains why in the UI
 *  - error: the job ran and failed; the original upload is untouched and
 *    still what plays, exactly as if conversion had been skipped
 */
export type VideoConversionStatus = 'queued' | 'converting' | 'done' | 'skipped' | 'error'

/**
 * Which device and which page load is doing a conversion (#596).
 *
 * The status lives on the asset and survives a reload; the work lives in a
 * page and does not. The owner is what lets the next load tell a conversion
 * whose page is gone from one another tab or another device is still running
 * — see `src/lib/video/conversionOwner.ts`.
 */
export interface VideoConversionOwner {
  device: string
  page: string
}

export interface VideoConversionState {
  status: VideoConversionStatus
  /** 0-1, best-effort — ffmpeg.wasm's own progress events are coarse */
  progress?: number
  error?: string
  skippedReason?: string
  /** Set while `queued` or `converting`; absent on a status from before #596. */
  owner?: VideoConversionOwner
}

/**
 * An imported file. Metadata lives in the vault store; the binary lives in
 * the StorageProvider (IndexedDB today, File System Access API later).
 * assetPath/importPath are the file's virtual locations inside the vault —
 * they become real paths when the vault moves to disk.
 */
/**
 * A copy of an asset's bytes in the deployment's bucket (27.3.8).
 *
 * A source for a device that does not have the bytes, never the primary copy:
 * the vault is. The key is the server's (`objectKeys.ts`); the digest and the
 * size are what the copy was verified as when it was stored, and a fetched
 * copy is checked against them before it is kept. `retainedUntil` is set on a
 * copy kept only for a while, and absent on a project asset's own copy, which
 * stays while anything references it.
 */
export interface AssetRemote {
  objectKey: string
  sha256: string
  size: number
  retainedUntil?: number
}

/** Why an Office file did not become a document, as it is stored: the words are the reader's (`importMessages`, `kept`). */
export type NotConverted = 'password' | 'refused' | 'damaged'

export interface AssetDoc {
  id: string
  name: string // display name, renamable
  kind: AssetKind
  ext: string // lowercase, without the dot
  mime: string
  size: number
  /**
   * The full SHA-256 of the bytes this asset holds (27.3.8): its content
   * identity across the vault, the Creative Core and the bucket.
   *
   * Computed at import and when a generated result is kept. An asset from
   * before the field existed is hashed the next time its bytes are read,
   * never in a sweep at boot. Bytes replaced in place, like a video's
   * conversion, replace it too. Absent means not yet known, never "no bytes".
   */
  sha256?: string
  /** Where a copy of the bytes is kept outside this device (27.3.8). */
  remote?: AssetRemote
  /** Imported by MCP into this project's Drive mirror; fetch into the vault on sync. */
  driveImported?: boolean
  originalName: string
  importedAt: number
  assetPath: string // e.g. assets/asset_x1y2.pdf
  importPath: string // e.g. imports/report.pdf
  projectId?: string
  /** sidebar folder inside its category; unset = unfiled */
  folderId?: string
  /**
   * On the Starred shelf (15.2). Same concept and same representation as
   * `Project.starred`, so one star means one thing across every kind; unset
   * is the same as false, which is why no migration is needed.
   */
  starred?: boolean
  /**
   * In the trash since this moment (15.6). Absent means live.
   *
   * A soft delete HIDES the record rather than moving it: the payload stays
   * exactly where it was, which is what makes restore free, keeps the bytes
   * countable while they are still occupied, and leaves the Drive mirror
   * untouched until a purge actually runs.
   */
  deletedAt?: number
  /** Who put it there — a display name, for the row that says so. */
  deletedBy?: string
  /** companion files for multi-file formats (GLTF+BIN+textures, OBJ+MTL) */
  bundle?: AssetBundleInfo
  /** Set when converting it at import failed; unset for a file that converted, or that nothing converts. */
  notConverted?: NotConverted
  /** video upload → web-conversion state; unset for non-video assets */
  videoConversion?: VideoConversionState
  /** small inline JPEG data: URL, generated once conversion succeeds */
  thumbnailDataUrl?: string
  /**
   * The accessible description, when somebody has given one (21.5).
   *
   * Every `<img>` in the app falls back to `name` today, which is a
   * filename — serviceable for something a user chose and imported, and
   * useless for something a model produced. `docs/accessibility.md` records
   * missing accessible names as an open debt, so a phase that adds images
   * owes this field rather than making the debt bigger.
   */
  altText?: string
  /**
   * What made it, for an asset an AI action produced (21.5).
   *
   * Stored ON the asset rather than in a table beside it, and that is the
   * lifecycle decision: deleting the asset deletes its provenance, a project
   * purge takes both, and there is no parallel store to leave residue in.
   * Read it through `readProvenance` — the field is `unknown` on purpose,
   * because a record from a newer build must be refused rather than
   * half-read. See `src/lib/ai/provenance.ts`.
   */
  ai?: unknown
  /**
   * A member of the project objected to this asset (21.9).
   *
   * Beside `ai` rather than in a table of its own, and for the same
   * lifecycle reason: deleting the asset takes the objection with it, a
   * project purge takes both, and nothing is left holding a row about
   * something that no longer exists. It syncs the way the asset syncs, which
   * is how the rest of the room learns the asset is being withheld.
   *
   * Read it through `readContentReport` — `unknown` on purpose, like `ai`.
   * Applies to any asset, not only a generated one: an objection to an
   * imported file is the same support case with a different origin, and a
   * field that only worked for half of them would be a path people learn not
   * to trust.
   */
  contentReport?: unknown
}

/* ---------------- rich documents ---------------- */

export interface OutlineItem {
  level: number
  text: string
}

/* ---------------- document page layout (Phase: A4) ---------------- */

/**
 * How the Document editor lays the body out:
 *  - continuous: one uninfinite vertical surface (the original behaviour,
 *    best for reading on screen)
 *  - paged: A4/Letter sheets with margins, visual page separation and
 *    break indicators, so the on-screen shape matches the printed/exported
 *    output
 */
export type PageMode = 'continuous' | 'paged'
export type PageSize = 'a4' | 'letter'
export type PageMargin = 'normal' | 'narrow' | 'wide'

export interface PageSetup {
  mode: PageMode
  size: PageSize
  margin: PageMargin
}

/**
 * Metadata for a rich text document (RichTextDocument). The Tiptap JSON
 * body is NOT here — it lives in the StorageProvider's document store and
 * is lazy-loaded when an editor opens. Everything the rest of the app
 * needs (cards, search, backlinks, outline) is digested into this record
 * on every save, so the link graph works without loading bodies.
 */
export interface RichDocMeta {
  id: string
  title: string
  type: 'rich-document'
  createdAt: number
  updatedAt: number
  /** asset ids referenced by embed blocks inside the body */
  linkedAssets: string[]
  /** [[wikilink]] targets found in the body */
  outgoingLinks: string[]
  /** original imported file (e.g. the source DOCX), kept in /imports */
  sourceAssetId?: string
  snippet: string
  wordCount: number
  outline: OutlineItem[]
  /**
   * Digested on save with the rest (37.16) — what the inspector's Content
   * says. Absent on a document not saved since; the inspector then reads the
   * body once.
   */
  charCount?: number
  linkCount?: number
  imageCount?: number
  blockCount?: number
  /** The last change made to it in an editor (37.16). Absent until one is. */
  lastEdit?: DocLastEdit
  tags: string[]
  /** open extension point for plugins / future fields */
  metadata: Record<string, unknown>
  projectId?: string
  /** sidebar folder inside its category; unset = unfiled */
  folderId?: string
  /**
   * On the Starred shelf (15.2). Same concept and same representation as
   * `Project.starred`, so one star means one thing across every kind; unset
   * is the same as false, which is why no migration is needed.
   */
  starred?: boolean
  /**
   * In the trash since this moment (15.6). Absent means live.
   *
   * A soft delete HIDES the record rather than moving it: the payload stays
   * exactly where it was, which is what makes restore free, keeps the bytes
   * countable while they are still occupied, and leaves the Drive mirror
   * untouched until a purge actually runs.
   */
  deletedAt?: number
  /** Who put it there — a display name, for the row that says so. */
  deletedBy?: string
  /** page layout; absent means continuous (the historical default) */
  page?: PageSetup
  /**
   * Readable companion synced to Drive alongside the JSON source (Phase:
   * Drive-readable docs). Absent until the first successful sync; the JSON
   * body under /documents remains the one internal source of truth — this
   * only points at its human-readable mirror under /documents-readable.
   */
  driveExport?: DriveExportRef
}

/**
 * A document's last change (37.16): when, by whom, and where — the heading it
 * was made under, null before the first one. Written by the editor that made
 * it, on the save that wrote it; a change that arrived from someone else is
 * theirs, and travels with the document.
 */
export interface DocLastEdit {
  at: number
  by?: string
  section: string | null
}

/** Where a document's Drive-readable companion lives, and what it mirrors. */
export interface DriveExportRef {
  /** Drive file id of the companion — updated in place across devices
   *  (never re-created) and followed through renames. */
  fileId: string
  format: 'html'
  /** updatedAt of the doc body this companion last reflected */
  syncedAt: number
}

/** Card display mode for rich document / code cards on boards. */
export type RichDocCardMode = 'compact' | 'expanded'

/* ---------------- code documents ---------------- */

/**
 * Metadata for a code document (CodeDocument). Like rich documents, the
 * body (a plain string) lives in the StorageProvider and is lazy-loaded;
 * everything cards/search/backlinks need is digested here on save.
 */
export interface CodeDocMeta {
  id: string
  title: string
  type: 'code'
  language: string
  extension: string
  /** original imported file, kept in /imports */
  sourceAssetId?: string
  createdAt: number
  updatedAt: number
  snippet: string
  lineCount: number
  size: number
  /** [[wikilink]] targets found in the content (comments, markdown…) */
  outgoingLinks: string[]
  tags: string[]
  metadata: Record<string, unknown>
  projectId?: string
  /** sidebar folder inside its category; unset = unfiled */
  folderId?: string
  /**
   * On the Starred shelf (15.2). Same concept and same representation as
   * `Project.starred`, so one star means one thing across every kind; unset
   * is the same as false, which is why no migration is needed.
   */
  starred?: boolean
  /**
   * In the trash since this moment (15.6). Absent means live.
   *
   * A soft delete HIDES the record rather than moving it: the payload stays
   * exactly where it was, which is what makes restore free, keeps the bytes
   * countable while they are still occupied, and leaves the Drive mirror
   * untouched until a purge actually runs.
   */
  deletedAt?: number
  /** Who put it there — a display name, for the row that says so. */
  deletedBy?: string
}

/* ---------------- spreadsheet documents ---------------- */

/**
 * Metadata for a spreadsheet document (SpreadsheetDocument). The body —
 * a SpreadsheetBody JSON workbook (src/lib/sheet/sheetModel.ts), NEVER
 * XLSX — lives in the StorageProvider and is lazy-loaded when an editor
 * opens. Cards, search and the sidebar read only this digested record,
 * refreshed on every save.
 */
export interface SpreadsheetDocMeta {
  id: string
  title: string
  type: 'sheet'
  createdAt: number
  updatedAt: number
  /** original imported file (CSV/XLS/XLSX/ODS), kept in /imports */
  sourceAssetId?: string
  /** digested: workbook tab names, in order */
  sheetNames: string[]
  /** digested: total non-empty cells across all sheets */
  cellCount: number
  /** digested: formatted top-left corner of the first sheet, for cards */
  preview: string[][]
  snippet: string
  tags: string[]
  /** open extension point for plugins / future fields */
  metadata: Record<string, unknown>
  projectId?: string
  /** sidebar folder inside its category; unset = unfiled */
  folderId?: string
  /**
   * On the Starred shelf (15.2). Same concept and same representation as
   * `Project.starred`, so one star means one thing across every kind; unset
   * is the same as false, which is why no migration is needed.
   */
  starred?: boolean
  /**
   * In the trash since this moment (15.6). Absent means live.
   *
   * A soft delete HIDES the record rather than moving it: the payload stays
   * exactly where it was, which is what makes restore free, keeps the bytes
   * countable while they are still occupied, and leaves the Drive mirror
   * untouched until a purge actually runs.
   */
  deletedAt?: number
  /** Who put it there — a display name, for the row that says so. */
  deletedBy?: string
}

/* ---------------- presentations (Phase 8) ---------------- */

/**
 * Metadata for a presentation document. Like docs/sheets/code, the body
 * (a PresentationBody JSON from src/lib/present/presentModel.ts) lives in
 * the StorageProvider and is lazy-loaded when the editor opens.
 */
export interface PresentationDocMeta {
  id: string
  title: string
  type: 'presentation'
  createdAt: number
  updatedAt: number
  /** original imported file (PPTX/ODP/PPT), kept in /imports */
  sourceAssetId?: string
  /** digested: number of slides */
  slideCount: number
  /** digested: first text lines, for cards/search */
  snippet: string
  tags: string[]
  metadata: Record<string, unknown>
  projectId?: string
  /** sidebar folder inside its category; unset = unfiled */
  folderId?: string
  /**
   * On the Starred shelf (15.2). Same concept and same representation as
   * `Project.starred`, so one star means one thing across every kind; unset
   * is the same as false, which is why no migration is needed.
   */
  starred?: boolean
  /**
   * In the trash since this moment (15.6). Absent means live.
   *
   * A soft delete HIDES the record rather than moving it: the payload stays
   * exactly where it was, which is what makes restore free, keeps the bytes
   * countable while they are still occupied, and leaves the Drive mirror
   * untouched until a purge actually runs.
   */
  deletedAt?: number
  /** Who put it there — a display name, for the row that says so. */
  deletedBy?: string
}

/* ---------------- board cards ---------------- */

export type CardType =
  | 'note'
  | 'image'
  | 'video'
  | 'link'
  | 'file'
  | 'embed3d'
  | 'asset' // renders any imported AssetDoc, dispatched by kind
  | 'richdoc' // renders a RichDocMeta (compact preview or inline editor)
  | 'code' // renders a CodeDocMeta (compact info or read-only editor)
  | 'sheet' // renders a SpreadsheetDocMeta (compact info or mini grid)
  | 'presentation' // renders a PresentationDocMeta (compact info or slide preview)
  | 'section' // Figma-like frame that groups cards (Phase 6)
  | 'webembed' // sandboxed website embed / link preview (Phase 6)
  | 'photo' // live preview of a Photo-mode shot (pinned via shotId, or the active one)
  | 'artboard' // a creative document's part — a Trace artboard — from its saved picture (36.27)

export type CardColor =
  | 'gray'
  | 'blue'
  | 'purple'
  | 'green'
  | 'orange'
  | 'red'
  | 'yellow'

export const CARD_COLORS: Record<CardColor, string> = {
  gray: '#8a8f98',
  blue: '#0d99ff',
  purple: '#9747ff',
  green: '#14ae5c',
  orange: '#ffa629',
  red: '#f24822',
  yellow: '#ffcd29',
}

/**
 * A Figma-like section (frame) on a board. Persisted inside the board
 * JSON: geometry lives on the React Flow node (position/width/height),
 * everything else lives here in node.data.section. Cards inside a section
 * reference it through the node's parentId, and childCardIds is kept as a
 * digested mirror of that relationship for the serialized board format.
 */
export interface BoardSection {
  id: string
  title: string
  x: number
  y: number
  width: number
  height: number
  color: CardColor
  collapsed: boolean
  childCardIds: string[]
  metadata: Record<string, unknown>
}

/**
 * A website embedded on a board (WebEmbedCard). URLs are sanitized on
 * creation — only http(s) survives; javascript:/data:/file: are rejected.
 * fallbackMode 'preview' renders a link preview instead of the iframe
 * (either by user choice or because the site refuses to be framed).
 */
export interface WebEmbed {
  id: string
  url: string
  title: string
  faviconUrl: string
  embedAllowed: boolean
  fallbackMode: 'iframe' | 'preview'
  createdAt: number
  updatedAt: number
}

/**
 * Payload carried by every board card (React Flow node.data).
 * Which fields are used depends on the card type:
 *  - note:   noteId (references a NoteDoc)
 *  - asset:  assetId (references an AssetDoc)
 *  - presentation: presentId (references a PresentationDocMeta)
 *  - image:  src (data URL or remote URL), caption
 *  - video:  url (YouTube / Vimeo / direct file / data URL)
 *  - link:   url, title
 *  - file:   src (data URL), fileName, mime, size   (legacy pre-asset cards)
 *  - embed3d: (self-contained placeholder scene)
 *  - section: section (BoardSection metadata; geometry mirrors the node)
 *  - webembed: embed (WebEmbed payload)
 *  - photo:  shotId (pins one shot of the project's scene; unset = follow
 *            whichever shot Photo mode has open)
 */
export interface CardData extends Record<string, unknown> {
  type: CardType
  color: CardColor
  noteId?: string
  assetId?: string
  docId?: string
  codeId?: string
  sheetId?: string
  presentId?: string
  /** photo cards: the pinned shot; unset means "follow the active shot" */
  shotId?: string
  mode?: RichDocCardMode
  title?: string
  src?: string
  url?: string
  caption?: string
  fileName?: string
  mime?: string
  size?: number
  section?: BoardSection
  embed?: WebEmbed
  /** artboard cards (36.27): the creative document, and the part of it shown */
  creativeDocumentId?: string
  partId?: string
  /** how an image, an SVG or an artboard sits in its card (36.27) */
  media?: CardMedia
}

/**
 * How a picture sits in its card (36.27), set from the Inspector: fitted
 * whole or filling the card, over a transparent checker, white or dark, its
 * caption shown or not, its frame and title bar shown or not. Absent fields
 * are the kind's defaults — a vector fits over the checker, a photo fills.
 */
export interface CardMedia {
  fit?: 'contain' | 'cover'
  background?: 'checker' | 'white' | 'dark'
  caption?: boolean
  frame?: boolean
}

export type BoardNode = Node<CardData>

export interface Board {
  id: string
  name: string
  nodes: BoardNode[]
  edges: Edge[]
  projectId?: string
  /** sidebar folder inside its category; unset = unfiled */
  folderId?: string
  /**
   * On the Starred shelf (15.2). Same concept and same representation as
   * `Project.starred`, so one star means one thing across every kind; unset
   * is the same as false, which is why no migration is needed.
   */
  starred?: boolean
  /**
   * In the trash since this moment (15.6). Absent means live.
   *
   * A soft delete HIDES the record rather than moving it: the payload stays
   * exactly where it was, which is what makes restore free, keeps the bytes
   * countable while they are still occupied, and leaves the Drive mirror
   * untouched until a purge actually runs.
   */
  deletedAt?: number
  /** Who put it there — a display name, for the row that says so. */
  deletedBy?: string
}

/**
 * The active workspace SECTION (plus `graph`, which is a view of content).
 *
 *  board · doc (rich text/notes) · sheet (spreadsheet workspace) ·
 *  presentation (slide workspace) · code (Monaco workspace) · photo ·
 *  comfy (the ComfyUI workflow editor), and graph (Phase 9.5 — the automatic
 *  relationship browser shown as an alternative VIEW of the content).
 *
 * `split` is NO LONGER a ViewMode: it is a pane-layout toggle owned by
 * `workspaceLayoutStore` (call-and-toolbar IA refactor). `graph` is kept here
 * because the primary pane can render the graph, but the UI presents it as a
 * ContentView, never as a section — see src/types/workspace.ts.
 *
 * Note: the Document section's internal value stays 'doc' (its persisted value
 * and hundreds of call sites) while its visible label is "Document".
 */
export type ViewMode =
  | 'board'
  | 'graph'
  | 'doc'
  | 'sheet'
  | 'presentation'
  | 'code'
  | 'photo'
  | 'comfy'
  /**
   * A creative environment (phase 25). ONE value for all four of Trace, Forge,
   * Folio and Flux, with `activeCreativeModeId` saying which — not four values.
   *
   * That was the first open decision of phase 25 and it is settled here. Four
   * values would put every environment's name inside a union that hundreds of
   * exhaustive switches read, so adding the fifth environment would be a Core
   * edit in every one of them — the precise outcome the phase exists to
   * prevent, and the reason its definition of done is "an environment can be
   * added without touching the Core". The `m=` URL token is a permanent
   * contract, so the answer is written down before anything serialises it:
   * `m=creative&c=<mode id>`, and the id is validated against the registry.
   */
  | 'creative'
  /**
   * Remote storage (39.2): the project's files, models and transfers on the
   * deployment's bucket. A view of the project as a whole, like `graph`, not a
   * section: it edits no document, so it has no tab session and no split.
   */
  | 'storage'
export type Theme = 'dark' | 'light'
/** UI language. English is the source locale; catalogs live in src/lib/i18n. */
export type Locale = 'en' | 'it'

/** A recently opened entity, newest first. */
export interface RecentEntry {
  kind: 'note' | 'doc' | 'sheet' | 'code' | 'asset' | 'board' | 'present'
  id: string
  at: number
}

/**
 * What can be starred (15.2): every kind the recents log tracks, plus the
 * project itself — which has carried `starred` since phase 6.
 *
 * Folders are deliberately absent. `Folder` has no `starred` field and 13.1
 * ruled it out of the shelf: a folder is scoped to one category inside one
 * project, so a cross-project shelf has nowhere to put it.
 */
export type StarKind = RecentEntry['kind'] | 'project'

/**
 * Shape of an exported .lattice.json project file.
 * v1: boards + notes only. v2 adds assets; binaries travel base64-encoded
 * in assetData so a project file is fully self-contained. v3 adds rich
 * documents: metadata in docs, Tiptap JSON bodies in docData. v4 adds
 * code documents. v5 adds spreadsheets: metadata in sheetDocs,
 * SpreadsheetBody JSON workbooks in sheetData. v6 adds projects. v7 adds
 * presentations: metadata in presentDocs, PresentationBody JSON in
 * presentData.
 */
export interface VaultExport {
  app: 'lattice'
  version: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8
  exportedAt: number
  boards: Record<string, Board>
  boardOrder: string[]
  notes: Record<string, NoteDoc>
  assets?: Record<string, AssetDoc>
  assetData?: Record<string, string> // asset id → data URL
  docs?: Record<string, RichDocMeta>
  docData?: Record<string, unknown> // doc id → Tiptap JSON body
  codeDocs?: Record<string, CodeDocMeta> // v4
  codeData?: Record<string, string> // code id → source text
  sheetDocs?: Record<string, SpreadsheetDocMeta> // v5
  sheetData?: Record<string, unknown> // sheet id → SpreadsheetBody JSON
  projects?: Record<string, Project> // v6
  activeProjectId?: string // v6
  presentDocs?: Record<string, PresentationDocMeta> // v7
  presentData?: Record<string, unknown> // present id → PresentationBody JSON
  /**
   * v8 — the organisation travels with the content (#765): the workspaces
   * (and which projects each holds) and the sidebar folders. A file without
   * them restores every project into Personal, as every earlier one did.
   */
  workspaces?: Record<string, Workspace>
  activeWorkspaceId?: string
  folders?: Record<string, Folder>
}
