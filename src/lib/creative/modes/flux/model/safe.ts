/**
 * What of the frame is sure to be seen (30.10): it depends on where the film is
 * delivered, so there is one for each. Parts of the frame's sides, from the edge.
 */
export interface Insets {
  top: number
  right: number
  bottom: number
  left: number
}
export interface SafeArea {
  /** What happens: nothing of it is lost. */
  action: Insets
  /** What is read. */
  title: Insets
}

const all = (n: number): Insets => ({ top: n, right: n, bottom: n, left: n })

export const SAFE_AREAS = {
  /** SMPTE ST 2046-1: 93% and 90% of the sides. */
  broadcast: { action: all(0.035), title: all(0.05) },
  /** What it was for tubes, and what some still ask for. */
  classic: { action: all(0.05), title: all(0.1) },
  /** A vertical film on a phone: names, captions and buttons of the app are over its foot and its right side. */
  vertical: { action: { top: 0.07, right: 0.06, bottom: 0.12, left: 0.06 }, title: { top: 0.14, right: 0.12, bottom: 0.2, left: 0.06 } },
  square: { action: all(0.04), title: all(0.08) },
} satisfies Record<string, SafeArea>
export type SafeName = keyof typeof SAFE_AREAS
export const SAFE_NAMES = Object.keys(SAFE_AREAS) as readonly SafeName[]

/** The one that goes with the shape of a frame. */
export const safeFor = (s: { width: number; height: number }): SafeName => (s.height > s.width * 1.2 ? 'vertical' : s.width < s.height * 1.2 ? 'square' : 'broadcast')

export const insetRect = (s: { width: number; height: number }, i: Insets): { x: number; y: number; width: number; height: number } => ({ x: s.width * i.left, y: s.height * i.top, width: s.width * (1 - i.left - i.right), height: s.height * (1 - i.top - i.bottom) })
