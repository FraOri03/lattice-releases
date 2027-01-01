import type { AssetDoc, Board, CodeDocMeta, Folder, NoteDoc, PresentationDocMeta, Project, RichDocMeta, SpreadsheetDocMeta } from '@/types/model'
import type { PhotoSceneSnapshot } from '@/types/photo'

/** The `.ocs` file: what is where in it (docs/ocs-format.md, which is the contract). */

export const OCS_FORMAT = 'lattice.ocs'
/** Goes up when a Lattice that does not know the change would lose something by opening the file. */
export const OCS_VERSION = 1
export const OCS_EXT = 'ocs'
export const OCS_MIME = 'application/vnd.lattice.ocs+zip'

export interface OcsManifest {
  format: typeof OCS_FORMAT
  version: number
  savedAt: number
  /** The Lattice that wrote it. */
  app: string
  projects: OcsProject[]
}

export interface OcsProject {
  /** What it was called where it was saved. Opening it gives it another. */
  id: string
  name: string
  workspace?: string
  folder?: string
  /** Where its `OcsRecords` are. */
  records: string
  docs: { key: string; path: string }[]
  files: { key: string; path: string; type: string; size: number }[]
  /** Files the project refers to that were not on the device. */
  missing: string[]
}

/** `project.json`: the lists of the store that belong to the project. */
export interface OcsRecords {
  project: Project
  folders: Folder[]
  boards: Board[]
  notes: NoteDoc[]
  docs: RichDocMeta[]
  sheetDocs: SpreadsheetDocMeta[]
  presentDocs: PresentationDocMeta[]
  codeDocs: CodeDocMeta[]
  assets: AssetDoc[]
  photo?: PhotoSceneSnapshot
}

export const LISTS = ['folders', 'boards', 'notes', 'docs', 'sheetDocs', 'presentDocs', 'codeDocs', 'assets'] as const

/** `newer`: made by a later Lattice. `full`: this device has no room for it. */
export type OcsProblem = 'not-ocs' | 'newer' | 'damaged' | 'full'

export class OcsError extends Error {
  constructor(
    readonly problem: OcsProblem,
    cause?: unknown,
  ) {
    super(`the .ocs file was not opened: ${problem}`, { cause })
    this.name = 'OcsError'
  }
}

/** An id as `nid` makes them: recognised inside a text without what is around it. */
export const ID = /[A-Za-z0-9]+_[A-Za-z0-9_]+/g

/** A name for the file: the project's, without what Windows and a Mac refuse. */
export function ocsFileName(name: string): string {
  const base = name
    .replace(/[\\/:*?"<>|\p{Cc}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[. ]+$/, '')
    .trim()
    .slice(0, 120)
  return `${base || 'Lattice'}.${OCS_EXT}`
}

export const isOcsName = (name: string): boolean => name.toLowerCase().endsWith(`.${OCS_EXT}`)
