import { clipsOf, endOf, withEdge } from './document.js'
import { updateObjects } from '../../../object/tree.js'
import { isTrack, type ClipObject, type FluxTree } from './types.js'

/**
 * Two people put clips on the same frames at once: each edit was right alone, and
 * the two together are not (30.5). Everybody has the same records then, and this
 * makes the same timeline of them everywhere, with nothing to agree on first.
 *
 * The clip that starts later stands on the one before it, as overwriting would
 * have it. Two that start together cannot both stand there: the second by id goes
 * after the last clip of the track, whole, where it is seen — never thrown away.
 */
export function settleOverlaps(tree: FluxTree): FluxTree {
  const changed: ClipObject[] = []
  for (const track of Object.values(tree.objects)) {
    if (!isTrack(track)) continue
    const lane = clipsOf(tree, track.id)
    if (!lane.some((c, i) => i > 0 && endOf(lane[i - 1]) > c.domain.start)) continue
    const kept: ClipObject[] = []
    const aside: ClipObject[] = []
    for (const c of lane) {
      const last = kept[kept.length - 1]
      if (last && last.domain.start === c.domain.start) aside.push(c)
      else {
        if (last && endOf(last) > c.domain.start) kept[kept.length - 1] = withEdge(last, 'tail', c.domain.start - endOf(last))
        kept.push(c)
      }
    }
    let end = endOf(kept[kept.length - 1])
    for (const c of aside) {
      kept.push({ ...c, domain: { ...c.domain, start: end } })
      end += c.domain.duration
    }
    changed.push(...kept.filter((c) => tree.objects[c.id] !== c))
  }
  return changed.length ? updateObjects(tree, changed) : tree
}
