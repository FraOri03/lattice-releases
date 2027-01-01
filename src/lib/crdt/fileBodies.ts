import type { JSONContent } from '@tiptap/core'
import type { FileKind } from '@/lib/collab/fileIndex'
import { isBodyOpen } from '@/lib/collab/openBodies'
import { storage } from '@/lib/storage/StorageProvider'
import { useStore } from '@/store/useStore'
import { codeNeedsSeed, codeText, seedCode } from './CodeCRDT'
import { documentFragment, documentNeedsSeed, seedDocument } from './DocumentCRDT'
import { noteText, rewriteText } from './noteText'
import { LOCAL_ORIGIN, type ProjectRoom } from './ProjectRoom'
import { hasSheet, readSheet, sheetMap, writeSheet } from './SheetCRDT'

/**
 * What is inside a file, between this device's storage and the room (45.1).
 *
 * The room is the content once it is there; the copy in storage is what cards,
 * search, exports and Drive read. Three moves: bring a file's content into a
 * room that has none, copy the room's here, and put here's over the room's —
 * which only a whole replacement asks for (a version restored, an import).
 */

/** Bring this device's content into the room. False when the content is not here either: nothing is shared then. */
export async function shareBody(room: ProjectRoom, kind: FileKind, id: string): Promise<boolean> {
  switch (kind) {
    case 'note': {
      const text = noteText(room, id)
      const mine = useStore.getState().notes[id]?.content
      if (mine === undefined) return false
      if (!text.length) rewriteText(text, mine, LOCAL_ORIGIN)
      return true
    }
    case 'code': {
      if (!codeNeedsSeed(room, id)) return true
      const mine = await storage.getDocument(id)
      if (typeof mine !== 'string') return false
      seedCode(room, id, mine)
      return true
    }
    case 'doc': {
      if (!documentNeedsSeed(room, id)) return true
      const mine = await storage.getDocument(id)
      if (!mine) return false
      const { writeRich } = await import('./richBody')
      seedDocument(room, id, (fragment) => writeRich(fragment, mine))
      return true
    }
    case 'sheet': {
      const map = sheetMap(room, id)
      if (hasSheet(map)) return true
      // its editor brings it, with what it has not saved yet
      if (isBodyOpen(id)) return false
      const mine = await storage.getDocument(id)
      if (!mine) return false
      const { normalizeBody } = await import('@/lib/sheet/sheetModel')
      if (!hasSheet(map)) writeSheet(map, null, normalizeBody(mine), LOCAL_ORIGIN)
      return true
    }
    default:
      return true
  }
}

/** Copy the room's content here. False when the room has none. A note's is in its record, so it is given back instead. */
export async function copyBody(room: ProjectRoom, kind: FileKind, id: string): Promise<boolean> {
  switch (kind) {
    case 'code':
      if (codeNeedsSeed(room, id)) return false
      await storage.putDocument(id, codeText(room, id).toString())
      return true
    case 'doc': {
      if (documentNeedsSeed(room, id)) return false
      const { readRich } = await import('./richBody')
      await storage.putDocument(id, readRich(documentFragment(room, id)))
      return true
    }
    case 'sheet': {
      const body = readSheet(sheetMap(room, id))
      if (!body) return false
      const { withComputedCaches } = await import('@/lib/sheet/FormulaEngine')
      await storage.putDocument(id, { ...body, sheets: withComputedCaches(body.sheets) })
      return true
    }
    default:
      return true
  }
}

/** Put a whole new content in the room, where every open editor takes it up. */
export async function replaceBody(room: ProjectRoom, kind: FileKind, id: string, body: unknown): Promise<void> {
  await room.loaded
  switch (kind) {
    case 'code':
      if (!codeNeedsSeed(room, id)) rewriteText(codeText(room, id), String(body), LOCAL_ORIGIN)
      return
    case 'doc': {
      if (documentNeedsSeed(room, id)) return
      const { readRich, writeRich } = await import('./richBody')
      const fragment = documentFragment(room, id)
      if (JSON.stringify(readRich(fragment)) === JSON.stringify(body)) return
      room.transactContent(() => {
        fragment.delete(0, fragment.length)
        writeRich(fragment, body as JSONContent)
      })
      return
    }
    case 'sheet': {
      const map = sheetMap(room, id)
      if (!hasSheet(map)) return
      const { normalizeBody } = await import('@/lib/sheet/sheetModel')
      writeSheet(map, null, normalizeBody(body), LOCAL_ORIGIN)
    }
  }
}
