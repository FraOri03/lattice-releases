/**
 * Which of a source's channels are heard, and from which side (30.9). A film may
 * have one, two, or a room full of them; what comes out always has two.
 */

/** The left side on both, the right on both, each on the other's, or both together on both. */
export const CHANNEL_MAPS = ['left', 'right', 'swap', 'mono'] as const
/** One channel of the source by itself, on both sides: a recorder writes a microphone on each. */
export const CHANNEL_PICKS = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'] as const
export type ChannelMap = (typeof CHANNEL_MAPS)[number] | (typeof CHANNEL_PICKS)[number]
export const ALL_CHANNEL_MAPS: readonly ChannelMap[] = [...CHANNEL_MAPS, ...CHANNEL_PICKS]

/** Which channel a map picks, from 0; −1 when it is not one that picks, or the source has no such channel. */
export function pickOf(map: ChannelMap | undefined, count: number): number {
  const i = (CHANNEL_PICKS as readonly (string | undefined)[]).indexOf(map)
  return i < count ? i : -1
}

const HALF = Math.SQRT1_2
type Place = 'L' | 'R' | 'C' | 'LFE' | 'SL' | 'SR' | 'BC'
/** What each channel is, in the order files keep them (WAVE's own). */
const LAYOUTS: Readonly<Record<number, readonly Place[]>> = {
  3: ['L', 'R', 'C'],
  4: ['L', 'R', 'SL', 'SR'],
  5: ['L', 'R', 'C', 'SL', 'SR'],
  6: ['L', 'R', 'C', 'LFE', 'SL', 'SR'],
  7: ['L', 'R', 'C', 'LFE', 'BC', 'SL', 'SR'],
  8: ['L', 'R', 'C', 'LFE', 'SL', 'SR', 'SL', 'SR'],
}
/** On the left and on the right: ITU-R BS.775, with the deep channel left out as it says. */
const SIDES: Readonly<Record<Place, readonly [number, number]>> = { L: [1, 0], R: [0, 1], C: [HALF, HALF], LFE: [0, 0], SL: [HALF, 0], SR: [0, HALF], BC: [0.5, 0.5] }

/**
 * How much of each channel goes to each side, or null where there is nothing to
 * bring together. A browser knows how for 5.1 and drops the rest of anything else;
 * here none is dropped. Of a file with more channels than any layout, they are
 * taken for microphones, and are all heard in the middle.
 */
export function downmix(count: number): readonly (readonly [number, number])[] | null {
  if (count <= 2) return null
  const layout = LAYOUTS[count]
  return layout ? layout.map((p) => SIDES[p]) : Array.from({ length: count }, () => [1 / Math.sqrt(count), 1 / Math.sqrt(count)] as const)
}
