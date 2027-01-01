import Link from '@tiptap/extension-link'
import type { StarterKitOptions } from '@tiptap/starter-kit'

/**
 * What Lattice takes of StarterKit 3 and Link 3, in one place for the two
 * editors that use them: the document editor (`extensions.ts`) and a slide's
 * text box (`present/RichTextBox.tsx`). It holds nothing else on purpose, so
 * the presentation editor does not pull the table, task-list and node-view
 * code into its chunk to get a link mark.
 *
 * The document format is the ProseMirror schema (`documentSchema.test.ts`
 * holds it), and a slide's text is stored in the same JSON. Tiptap 3 adds five
 * attributes to that schema and two plugins that write to a document; none of
 * them is wanted, and all of them are kept out here.
 */

/**
 * Tiptap 3 adds five attributes to the schema, each defaulting to `null`:
 * `image.width` and `image.height` (the resizable image), `tableCell.align`
 * and `tableHeader.align` (column alignment, for Markdown tables) and
 * `link.title`. Lattice has no feature that sets or shows any of them, and the
 * schema is the document format: a stored document or a peer on the previous
 * bundle must not meet an attribute it has never heard of. Dropping them from
 * the extensions that declare them keeps the schema what it was on Tiptap 2.
 *
 * Adopting one later (image resize is the likely one) is a decision about the
 * format, to be taken with that fixture in view and not as a side effect of an
 * upgrade.
 */
export const withoutAttributes = (...names: string[]) =>
  function addAttributes(this: { parent?: (() => Record<string, unknown>) | null }) {
    const attributes = { ...this.parent?.() }
    for (const name of names) delete attributes[name]
    return attributes
  }

/** The link mark as it was on Tiptap 2: no `title`. */
export const SchemaLink = Link.extend({ addAttributes: withoutAttributes('title') })

/**
 * StarterKit 3 bundles more than StarterKit 2 did, and this is what Lattice
 * takes of it:
 *
 *  - `underline` is the mark this editor always had; it moved into the kit.
 *    `link` moved in too, but is switched off there and added as
 *    `SchemaLink`, because the kit's instance cannot be extended.
 *  - `trailingNode` is off. It appends an empty paragraph after a document's
 *    last block, which is a *write*: every document opened in the editor would
 *    gain a node in its stored JSON and in its Y.XmlFragment, from whichever
 *    peer opened it first. The format does not change with the editor version.
 *  - `listKeymap` is off. It rebinds Backspace and Delete at the edges of list
 *    items; that is a change of how the editor feels, not of what a document
 *    is, and a version upgrade is not the place to make it.
 *
 * Neither of the last two is a schema change (both are plugins, not nodes), so
 * `documentSchema.test.ts` cannot hold them: `editorBehaviour.test.ts` does.
 */
export const starterKitOptions: Partial<StarterKitOptions> = {
  link: false,
  trailingNode: false,
  listKeymap: false,
}
