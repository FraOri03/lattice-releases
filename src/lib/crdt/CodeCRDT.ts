import * as Y from 'yjs'
import { MIGRATION_ORIGIN, type ProjectRoom } from './ProjectRoom'

/**
 * CodeCRDT — code documents as Y.Text in the project's content doc,
 * addressed by a root type per file (`code:<id>`), with the older
 * `codeDocuments` map still read for anything migrated before 22.16.
 *
 * Same migration contract as DocumentCRDT: the plain-string body stays
 * the durable representation (IndexedDB + Drive via persistCodeContent),
 * the Y.Text is seeded from it once, marker-guarded, and the original is
 * never discarded here. Unlike rich documents no schema is needed, so
 * seeding happens directly with the stored string.
 */

const marker = (codeId: string) => `mig:code:${codeId}`

/** The root type a code file's shared text lives under (22.16). */
const sharedName = (codeId: string) => `code:${codeId}`

/**
 * The code file's shared text.
 *
 * A root type rather than a `codeDocuments` entry, for the reason spelled
 * out at length in `DocumentCRDT.documentFragment` (22.16): two peers
 * first-opening one file both `set` a container, Yjs keeps one and deletes
 * the other with everything in it, and the losing peer's work stops
 * existing without anything on screen saying so. Root types resolve by
 * name, so there is nothing to race.
 */
export function codeText(room: ProjectRoom, codeId: string): Y.Text {
  const legacy = room.codeDocuments().get(codeId)
  if (legacy) return legacy
  return room.content.get(sharedName(codeId), Y.Text) as Y.Text
}

/** True when the Y.Text still needs to be seeded from the stored source. */
export function codeNeedsSeed(room: ProjectRoom, codeId: string): boolean {
  if (room.projectMetadata().get(marker(codeId))) return false
  return codeText(room, codeId).length === 0
}

/** Seed the shared text from the stored source, once, marker-guarded. */
export function seedCode(room: ProjectRoom, codeId: string, source: string): boolean {
  if (!codeNeedsSeed(room, codeId)) return false
  const text = codeText(room, codeId)
  let seeded = false
  room.content.transact(() => {
    if (text.length === 0 && source.length > 0) {
      text.insert(0, source)
      seeded = true
    }
    room.projectMetadata().set(marker(codeId), Date.now())
  }, MIGRATION_ORIGIN)
  return seeded
}

/**
 * Forget a deleted code file's CRDT state (text + marker).
 *
 * A root type cannot be removed from a Yjs document, so its text is
 * emptied instead. The legacy map entry, where there still is one, is
 * deleted as before.
 */
export function deleteCodeCRDT(room: ProjectRoom, codeId: string): void {
  room.transactContent(() => {
    room.codeDocuments().delete(codeId)
    const shared = room.content.get(sharedName(codeId), Y.Text) as Y.Text
    if (shared.length > 0) shared.delete(0, shared.length)
    room.projectMetadata().delete(marker(codeId))
  })
}

/**
 * The reconciled source of a code file: once a file is migrated, the
 * CRDT text is the truth (it may contain remote edits nobody persisted
 * locally yet); before migration the stored body is. GitHub export goes
 * through this so commits always ship the merged shared state.
 */
export function reconciledCode(room: ProjectRoom, codeId: string): string | null {
  if (!room.projectMetadata().get(marker(codeId))) return null
  return codeText(room, codeId).toString()
}
