/**
 * Text as it may stand in HTML or XML: between two tags, or inside an
 * attribute written with double quotes.
 *
 * One function because there were five, each a private copy of these four
 * replacements under a different name (`escapeHtml`, `escapeXml`, `xmlEscape`,
 * `esc`): the note renderer, the XMP packet of an AI image, and the DOCX, ODT
 * and PPTX writers. Whether a document somebody shares can carry markup of
 * its own into what is written rests on this, and a rule kept in five places
 * is a rule that will be changed in four.
 *
 * Not every escape in the tree is this one, on purpose. The HTML export
 * leaves a double quote alone, because it only writes text between tags and
 * its output is a file whose bytes a test and a Drive sync compare; the
 * creative suite keeps its own, inside its own boundary; and the server's
 * mail templates escape a single quote as well.
 *
 * `&` first, or it would escape the entities the other three produce.
 * A single quote is left alone: nothing here writes an attribute in single
 * quotes, and that is the condition for using this for one.
 */
export function escapeMarkup(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
