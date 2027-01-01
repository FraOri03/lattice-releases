import { generateHTML, generateJSON, type JSONContent } from '@tiptap/core'
import { baseExtensions } from '@/components/richdoc/extensions'

/**
 * A document as HTML and back. It is the editor's own schema, so it brings the
 * editor with it: import it where it is needed, never at the top (40.14).
 */
export const docToHtml = (body: JSONContent): string => generateHTML(body, baseExtensions)
export const htmlToDoc = (html: string): JSONContent => generateJSON(html, baseExtensions)
