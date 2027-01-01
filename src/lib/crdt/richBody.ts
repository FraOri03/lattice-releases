import { getSchema, type JSONContent } from '@tiptap/core'
import { prosemirrorJSONToYXmlFragment, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import type { Schema } from '@tiptap/pm/model'
import type * as Y from 'yjs'
import { collabBaseExtensions } from '@/components/richdoc/extensions'

/**
 * A document's body, as it is stored and as the room has it (45.1).
 *
 * The schema is the editor's: import this where a body is moved, never at the
 * top. One module, and not three `import()` of packages, which would each be
 * cut out of the editor's own chunk; the editor writes a first body through it too,
 * so that the library they share is in this chunk and not in one called `index`.
 */
export const writeRich = (fragment: Y.XmlFragment, body: JSONContent, schema: Schema = getSchema(collabBaseExtensions)): void => void prosemirrorJSONToYXmlFragment(schema, body, fragment)
export const readRich = (fragment: Y.XmlFragment): JSONContent => yXmlFragmentToProsemirrorJSON(fragment) as JSONContent
