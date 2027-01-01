import { CreativeIcon } from '@/lib/creative/tools/icons'
import { pairAt, type ProductDoc } from '@/lib/product3d/model'
import { FOCUS } from './kit'
import type { LeafingHandle } from './useLeafing'
import { useProductWords, type ProductWords } from './words'

/** What a book is open on, in words. */
export function stopName(w: ProductWords, doc: ProductDoc, stop: number, last: number): string {
  if (stop <= 0) return w.leaf.front
  if (stop >= last) return w.leaf.back
  const { inside } = doc
  const labels = inside ? pairAt({ ...inside, openAt: stop - 1 }, false).flatMap((v) => inside.pages.filter((p) => p.view === v).map((p) => p.label)) : []
  return labels.length ? w.pageRange(labels[0], labels[labels.length - 1]) : w.leaf.inside
}

/** Under the book: a page back, where it is open, a page on. The arrows are the sides of the book, whichever way it is read. */
export function LeafBar({ doc, leafing }: { doc: ProductDoc; leafing: LeafingHandle }) {
  const w = useProductWords()
  const { stop, last } = leafing
  const on = doc.rtl ? -1 : 1
  const name = stopName(w, doc, stop, last)
  const arrow = (side: -1 | 1) => {
    const by = side * on
    const label = by > 0 ? w.leaf.next : w.leaf.previous
    return (
      <button type="button" aria-label={label} title={label} disabled={by > 0 ? stop >= last : stop <= 0} onClick={() => leafing.go(by)} className={`flex h-8 w-8 flex-none cursor-pointer items-center justify-center rounded-md text-ink hover:bg-panel2 disabled:cursor-not-allowed disabled:opacity-35 ${FOCUS}`}>
        <CreativeIcon id={side < 0 ? 'product.previous' : 'product.next'} size={16} />
      </button>
    )
  }
  return (
    <div role="group" aria-label={w.leaf.region} onPointerDown={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()} className="absolute bottom-4 left-1/2 flex max-w-[92%] -translate-x-1/2 cursor-default items-center gap-1 rounded-lg border border-bord bg-panel p-1 shadow-lg">
      {arrow(-1)}
      <span role="status" className="min-w-[118px] truncate px-1 text-center text-[12px] font-medium text-ink tabular-nums">
        {name}
      </span>
      {last > 3 && <input type="range" min={0} max={last} step={1} value={stop} dir={doc.rtl ? 'rtl' : 'ltr'} aria-label={w.leaf.goTo} aria-valuetext={name} onChange={(e) => leafing.to(Number(e.target.value))} className={`w-28 cursor-pointer accent-[var(--accent)] ${FOCUS}`} />}
      {arrow(1)}
    </div>
  )
}
