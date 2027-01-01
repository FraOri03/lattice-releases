import type { CreativeColor } from '../../../services/color'
import type { FolioFrame, FolioPayload } from './types'

/**
 * What is on a page to say where a finish goes, and is not ink (28.18): a frame
 * called "finishing", or one whose flat colour is a spot ink of that name, as a
 * printer asks for a varnish or a foil. Whoever shows the page as a printed
 * thing lays the finish there; the page itself is left as it is.
 */
const NAMED = /^\s*(finishing|finish|finitura|nobilitazione)(?![\p{L}])/iu

const called = (name: string | undefined): string | null => (name && NAMED.test(name) ? name.trim().replace(/\s+/g, ' ').toLowerCase() : null)

/** What the finish on this frame is called, in small letters. Null for what is printed. */
export function finishingOf(p: FolioPayload, frame: FolioFrame): string | null {
  // the name it was given, never the words it begins with: an article may be about finishing
  const own = called(frame.name)
  if (own) return own
  const { fill, stroke, strokeWidth, image, text } = frame.domain
  const inks = [fill?.spot?.name, strokeWidth > 0 ? stroke?.spot?.name : undefined]
  if (image?.source.kind === 'document' && image.source.spots.length === 1) inks.push(image.source.spots[0])
  // words set in the ink: all of them, or they are words
  if (text && !fill) {
    const said = p.stories[text.storyId]?.content ?? []
    const spots = new Set(said.filter((s) => s.insert.trim()).map((s) => (s.attributes?.color as CreativeColor | undefined)?.spot?.name ?? ''))
    if (spots.size === 1) inks.push([...spots][0])
  }
  return inks.map(called).find((n) => n) ?? null
}
