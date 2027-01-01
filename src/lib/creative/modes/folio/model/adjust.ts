import { childrenOf } from '../../../object/tree'
import { compose, translation } from '../../../object/transform'
import { transformRect } from '../../../object/bounds'
import { masterPageFor } from './masters'
import { editFrames } from './overrides'
import { batch, updateIn, type FolioPatch } from './patch'
import { columnsOf, marginBox, masterPages, mastersOf, pageGrid, pageSize, paginate, paginateMaster, type PlacedPage } from './spreads'
import { isFrame, isPage, type FolioFrame, type FolioObject, type FolioPayload } from './types'

/**
 * Layout adjustment (29.7): what is on the pages follows when their size,
 * margins or columns change. Each edge of a frame keeps its place between the
 * lines it stood between — page edge, margin, column — so what filled a column
 * fills the new one, and what stood on the paper's edge still does. Type is not
 * scaled. A turned frame keeps its size and moves with its middle.
 */

/** A distance along one axis, carried from the old lines to the new ones. */
function carried(at: number, from: readonly number[], to: readonly number[]): number {
  const last = from.length - 1
  if (at <= from[0]) return to[0] + (at - from[0])
  if (at >= from[last]) return to[last] + (at - from[last])
  let i = 0
  while (i < last - 1 && at > from[i + 1]) i++
  const span = from[i + 1] - from[i]
  return span <= 1e-9 ? to[i] : to[i] + ((at - from[i]) / span) * (to[i + 1] - to[i])
}

interface Lines {
  x: number[]
  y: number[]
}

function linesOf(payload: FolioPayload, placed: PlacedPage, withColumns: boolean): Lines {
  const { masterId } = placed.page.domain
  const { margins, columns } = pageGrid(payload, placed.page, masterId ? masterPageFor(payload, masterId, placed.side) : null)
  const size = pageSize(payload.setup, placed.page)
  const box = marginBox(size, margins, placed.side)
  const inner = withColumns ? columnsOf(box, columns).flatMap((c) => [c.x, c.x + c.width]).slice(1, -1) : []
  return { x: [0, box.x, ...inner, box.x + box.width, size.width], y: [0, box.y, box.y + box.height, size.height] }
}

const same = (a: Lines, b: Lines) => a.x.length === b.x.length && a.x.every((v, i) => Math.abs(v - b.x[i]) < 1e-6) && a.y.every((v, i) => Math.abs(v - b.y[i]) < 1e-6)

function placedPages(payload: FolioPayload): PlacedPage[] {
  return [...paginate(payload).pages, ...mastersOf(payload.tree).flatMap((m) => (masterPages(payload.tree, m.id).length ? paginateMaster(payload, m.id).pages : []))]
}

/** The change that carries frames and guides from the pages of `before` to those of `after`, which hold the same objects. */
export function adjustLayout(before: FolioPayload, after: FolioPayload): FolioPatch | null {
  const old = new Map(placedPages(before).map((p) => [p.page.id, p]))
  const patches: (FolioPatch | null)[] = []
  const ruled: FolioObject[] = []
  for (const placed of placedPages(after)) {
    const was = old.get(placed.page.id)
    if (!was) continue
    // columns carry only when there are as many as there were
    const count = (p: FolioPayload, pl: PlacedPage) => linesOf(p, pl, true).x.length
    const columns = count(before, was) === count(after, placed)
    const from = linesOf(before, was, columns)
    const to = linesOf(after, placed, columns)
    if (same(from, to)) continue
    // a version of a master's item that has not been moved follows its master
    const frames = childrenOf(after.tree, placed.page.id).filter((o): o is FolioFrame => isFrame(o) && (!o.domain.override || o.domain.override.keys.some((k) => k === 'transform' || k === 'size')))
    patches.push(
      editFrames(after, frames.map((f) => f.id), (f) => {
        const r = transformRect(f.transform, { x: 0, y: 0, width: f.domain.width, height: f.domain.height })
        const x0 = carried(r.x, from.x, to.x)
        const y0 = carried(r.y, from.y, to.y)
        const x1 = carried(r.x + r.width, from.x, to.x)
        const y1 = carried(r.y + r.height, from.y, to.y)
        const straight = Math.abs(f.transform[1]) < 1e-9 && Math.abs(f.transform[2]) < 1e-9 && f.transform[0] === 1 && f.transform[3] === 1
        const dx = straight ? x0 - r.x : (x0 + x1) / 2 - r.x - r.width / 2
        const dy = straight ? y0 - r.y : (y0 + y1) / 2 - r.y - r.height / 2
        const moved = { ...f, transform: compose(translation(dx, dy), f.transform) }
        return straight ? { ...moved, domain: { ...f.domain, width: Math.max(1, x1 - x0), height: Math.max(1, y1 - y0) } } : moved
      }),
    )
    const page = after.tree.objects[placed.page.id]
    if (isPage(page) && page.domain.guides.length) ruled.push({ ...page, domain: { ...page.domain, guides: page.domain.guides.map((g) => ({ ...g, at: carried(g.at, from[g.axis], to[g.axis]) })) } })
  }
  return batch([...patches, updateIn(after.tree, ruled)])
}
