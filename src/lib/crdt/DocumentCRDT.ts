import * as Y from 'yjs'
import { MIGRATION_ORIGIN, type ProjectRoom } from './ProjectRoom'

/**
 * DocumentCRDT — rich documents as Y.XmlFragments in the project's content
 * doc, addressed by a root type per document (`doc:<id>`), with the older
 * `documents` map still read for anything migrated before 22.16.
 *
 * Migration contract (existing Tiptap JSON bodies → CRDT):
 *  1. The stored JSON body remains the durable representation — it keeps
 *     flowing to IndexedDB and Google Drive through persistDocContent,
 *     now derived from CRDT state on every save.
 *  2. A fragment is seeded from the stored body exactly once, at first
 *     editor open, guarded by a migration marker — and only while the
 *     fragment is still empty. The original body is never deleted here.
 *  3. Seeding needs the editor's ProseMirror schema, so the editor
 *     supplies the seed function (prosemirrorJSONToYXmlFragment).
 */

const marker = (docId: string) => `mig:doc:${docId}`

/** The root type a document's fragment lives under (22.16). */
const sharedName = (docId: string) => `doc:${docId}`

/**
 * The document's shared fragment.
 *
 * ## Why this is a root type and not a map entry (22.16)
 *
 * It used to be `documents.set(docId, new Y.XmlFragment())`, created on
 * first access. Two peers first-opening the same document — which is
 * *every* pre-CRDT document, the first time anybody clicks it — each built
 * a fragment and each `set` it. Yjs resolves that concurrent `Map.set`
 * deterministically: one entry wins on every peer, and the losing item is
 * **deleted**, taking its whole subtree with it. The peer holding the loser
 * saw its own text on screen, sent updates no peer rendered, and lost the
 * lot at the next reload — no error, no conflict entry, nothing to
 * distrust.
 *
 * Re-reading the map after the write does not fix that: by the time the
 * replacement is observable the losing fragment has already been emptied,
 * so there is nothing left to carry across. The only way not to lose the
 * text is not to fork, and Yjs has exactly the primitive for it — a **root
 * type**. `Y.Doc.get(name, Type)` resolves by name, so two peers calling it
 * independently converge on one type with no write, no conflict and nothing
 * to resolve. Both sides' edits then merge like every other concurrent edit
 * in this app.
 *
 * A document that already has a `documents` entry keeps using it: those
 * were migrated before this change and their content lives there. No new
 * ones are ever created, so the population only shrinks.
 */
export function documentFragment(room: ProjectRoom, docId: string): Y.XmlFragment {
  const legacy = room.documents().get(docId)
  if (legacy) return legacy
  return room.content.get(sharedName(docId), Y.XmlFragment) as Y.XmlFragment
}

/** True when the fragment still needs to be seeded from the stored body. */
export function documentNeedsSeed(room: ProjectRoom, docId: string): boolean {
  if (room.projectMetadata().get(marker(docId))) return false
  return documentFragment(room, docId).length === 0
}

/**
 * Seed the fragment from the legacy body via the editor-provided function
 * and mark the migration, atomically. No-op if another session already
 * migrated (marker set) or content already exists.
 */
export function seedDocument(
  room: ProjectRoom,
  docId: string,
  seed: (fragment: Y.XmlFragment) => void,
): boolean {
  if (!documentNeedsSeed(room, docId)) return false
  const fragment = documentFragment(room, docId)
  let seeded = false
  room.content.transact(() => {
    if (fragment.length === 0) {
      seed(fragment)
      seeded = true
    }
    room.projectMetadata().set(marker(docId), Date.now())
  }, MIGRATION_ORIGIN)
  return seeded
}

/**
 * Forget a deleted document's CRDT state (fragment + marker).
 *
 * A root type cannot be removed from a Yjs document, so its fragment is
 * emptied instead — which is what "forget" has to mean for one. The legacy
 * map entry, where there still is one, is deleted as before.
 */
export function deleteDocumentCRDT(room: ProjectRoom, docId: string): void {
  room.transactContent(() => {
    room.documents().delete(docId)
    const shared = room.content.get(sharedName(docId), Y.XmlFragment) as Y.XmlFragment
    if (shared.length > 0) shared.delete(0, shared.length)
    room.projectMetadata().delete(marker(docId))
  })
}
