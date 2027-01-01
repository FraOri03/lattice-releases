import { applyToPoint } from '../../../object/transform'
import { anchorAt, anchorCount, segmentCount } from '../geometry/path'
import type { Vec } from '../geometry/vec'
import type { SceneIndex } from '../model/scene'
import type { TraceSelection } from '../model/selection'

/**
 * The handles node editing shows (26.3): those of every selected anchor, and
 * the two that shape each selected segment. The overlay draws exactly this
 * list and the Direct Selection tool hit-tests exactly this list, so a handle
 * a person can see is a handle they can grab, and no other.
 *
 * A retracted handle — zero length — is not shown: there is nothing to grab
 * but the anchor itself.
 */

export interface ShownHandle {
  pathId: string
  subpath: number
  index: number
  which: 'in' | 'out'
  /** Document space. */
  anchor: Vec
  handle: Vec
}

export function shownHandles(scene: SceneIndex, selection: TraceSelection): ShownHandle[] {
  const out: ShownHandle[] = []
  for (const pathId of Object.keys(selection.parts)) {
    const entry = scene.get(pathId)
    if (!entry || entry.object.domain.type !== 'trace.path') continue
    const subpaths = entry.object.domain.geometry.subpaths
    const wanted = new Set<string>()
    for (const p of selection.parts[pathId]) {
      const sp = subpaths[p.subpath]
      if (!sp) continue
      const n = anchorCount(sp)
      if (p.kind === 'anchor') {
        wanted.add(`${p.subpath}:${p.index}:in`)
        wanted.add(`${p.subpath}:${p.index}:out`)
        // the neighbours' facing handles shape the segments either side
        if (sp.closed || p.index > 0) wanted.add(`${p.subpath}:${(p.index - 1 + n) % n}:out`)
        if (sp.closed || p.index < n - 1) wanted.add(`${p.subpath}:${(p.index + 1) % n}:in`)
      } else if (p.index < segmentCount(sp)) {
        wanted.add(`${p.subpath}:${p.index}:out`)
        wanted.add(`${p.subpath}:${(p.index + 1) % n}:in`)
      }
    }
    for (const key of wanted) {
      const [s, i, which] = key.split(':')
      const sp = subpaths[Number(s)]
      const index = Number(i)
      if (!sp || index >= anchorCount(sp)) continue
      const n = anchorCount(sp)
      // an open path's first anchor has no incoming segment, its last no outgoing one
      if (!sp.closed && ((which === 'in' && index === 0) || (which === 'out' && index === n - 1))) continue
      const a = anchorAt(sp, index)
      const rel = which === 'in' ? { x: a.inX, y: a.inY } : { x: a.outX, y: a.outY }
      if (rel.x === 0 && rel.y === 0) continue
      out.push({
        pathId,
        subpath: Number(s),
        index,
        which: which as 'in' | 'out',
        anchor: applyToPoint(entry.world, { x: a.x, y: a.y }),
        handle: applyToPoint(entry.world, { x: a.x + rel.x, y: a.y + rel.y }),
      })
    }
  }
  return out
}
