import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '@/store/useStore'
import { IcX } from '@/components/Icons'
import { useModal } from '@/lib/ui/focusTrap'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { SurfaceRole } from '@/lib/product3d/catalogue'
import { productType } from '@/lib/product3d/catalogue'
import { assignPages, linkTo, openPair, pairWith, withLink, type ProductDoc, type SourceDocument, type SourcePart } from '@/lib/product3d/model'
import { knownThumb, thumbOf } from '@/lib/product3d/thumbnails'
import { FOCUS, QUIET } from './kit'
import { roleName, useProductWords } from './words'

export function Dialog({ title, onClose, children, width, initial }: { title: string; onClose: () => void; children: ReactNode; width: string; initial?: RefObject<HTMLElement | null> }) {
  const words = useProductWords()
  const id = useId()
  const surface = useRef<HTMLDivElement>(null)
  useModal({ open: true, surface, onClose, initial })
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={surface} role="dialog" aria-modal="true" aria-labelledby={id} style={{ width }} className="flex max-h-full max-w-full flex-col rounded-xl border border-bord bg-panel shadow-xl">
        <header className="flex flex-none items-center gap-2 px-5 pt-4 pb-3">
          <h2 id={id} className="min-w-0 flex-1 truncate text-[15px] font-semibold text-ink">
            {title}
          </h2>
          <button type="button" aria-label={words.picker.close} title={words.picker.close} onClick={onClose} className={`cursor-pointer rounded p-1 text-muted hover:text-ink ${FOCUS}`}>
            <IcX size={14} />
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  )
}

/** A page or an element, small. */
function Thumb({ source, part }: { source: SourceDocument; part: SourcePart }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [image, setImage] = useState(() => knownThumb(source, part.view))
  useEffect(() => {
    const el = canvas.current
    if (!el || image) return
    const stop = new AbortController()
    const ask = () => void thumbOf(source, part.view, stop.signal).then((made) => made && !stop.signal.aborted && setImage(made))
    if (typeof IntersectionObserver === 'undefined') ask()
    // a publication may have hundreds of pages: only those looked at are drawn
    const seen = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && (seen?.disconnect(), ask()))
    seen?.observe(el)
    return () => {
      stop.abort()
      seen?.disconnect()
    }
  }, [source, part, image])
  useEffect(() => {
    const el = canvas.current
    if (!el || !image) return
    el.width = image.width
    el.height = image.height
    el.getContext('2d')?.drawImage(image, 0, 0)
  }, [image])
  return <canvas ref={canvas} width={part.width >= part.height ? 120 : Math.round((120 * part.width) / part.height)} height={part.width >= part.height ? Math.max(8, Math.round((120 * part.height) / part.width)) : 120} aria-hidden className={`max-h-full max-w-full ${image ? '' : 'animate-pulse bg-panel2'}`} />
}

/** Which page, or which thing on a page, goes on a surface: chosen by looking at it. */
export function AssignDialog({ doc, role, source, onChange, onClose }: { doc: ProductDoc; role: SurfaceRole; source: SourceDocument | null; onChange: (change: (doc: ProductDoc) => ProductDoc) => void; onClose: () => void }) {
  const w = useProductWords()
  const type = productType(doc.type)
  const [query, setQuery] = useState('')
  const search = useRef<HTMLInputElement>(null)
  const title = w.picker.title(roleName(w, type.family, role))
  const inside = role === 'inside'
  const at = inside ? null : (doc.surfaces[role as Exclude<SurfaceRole, 'inside'>]?.view ?? null)
  const match = (p: SourcePart) => !query.trim() || `${w.page(p.label)} ${p.label}`.toLowerCase().includes(query.trim().toLowerCase())
  const pageLabel = (id: string) => source?.pages.find((p) => p.view === id)?.label ?? ''
  const pages = source?.pages.filter((p) => !inside || !doc.inside || doc.inside.pages.some((q) => q.view === p.view)).filter(match) ?? []
  const elements = inside ? [] : (source?.elements.filter(match) ?? [])
  const shown = new Set(doc.insideShown.map((l) => l?.view))

  const choose = (part: SourcePart) => {
    if (!source) return
    onChange((d) => {
      if (role !== 'inside') return withLink({ ...d, source: d.source ?? { documentId: source.documentId, documentKind: source.documentKind, title: source.title } }, { role }, linkTo(source, part))
      const has = d.inside ? d : { ...assignPages(d, source), surfaces: d.surfaces }
      const index = has.inside?.pages.findIndex((p) => p.view === part.view) ?? -1
      return has.inside && index >= 0 ? openPair(has, source, pairWith(index)) : has
    })
    onClose()
  }
  const card = (part: SourcePart, name: string, note: string) => {
    const on = inside ? shown.has(part.view) : at === part.view
    return (
      <button key={part.view} type="button" aria-pressed={on} onClick={() => choose(part)} title={name} className={`flex min-w-0 cursor-pointer flex-col gap-1.5 rounded-lg border p-2 text-left hover:bg-panel2 ${on ? 'border-accent bg-panel2' : 'border-bord'} ${FOCUS}`}>
        <span className={`flex h-[124px] items-center justify-center overflow-hidden rounded p-1.5 ${part.view === part.page ? 'bg-bg' : 'bg-neutral-500'}`}>{source && <Thumb source={source} part={part} />}</span>
        <span className="truncate text-[12px] font-medium text-ink">{name}</span>
        {note && <span className="-mt-1 truncate text-[10px] text-muted">{note}</span>}
      </button>
    )
  }
  return (
    <Dialog title={title} onClose={onClose} width="720px" initial={search}>
      <div className="flex-none px-5 pb-3">
        <input ref={search} type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={w.picker.search} aria-label={w.picker.search} className="field h-9 w-full rounded-md px-3 text-[13px]" />
        {inside && <p className="pt-2 text-[11px] text-muted">{w.picker.insideNote}</p>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
        {pages.length > 0 && <h3 className="pb-2 text-[10px] font-semibold tracking-widest text-muted uppercase">{w.picker.pages}</h3>}
        <div className="grid grid-cols-[repeat(auto-fill,minmax(118px,1fr))] gap-2">{pages.map((p) => card(p, w.page(p.label), ''))}</div>
        {!inside && (
          <>
            <h3 className="pt-5 pb-2 text-[10px] font-semibold tracking-widest text-muted uppercase">{w.picker.elements}</h3>
            {elements.length ? <div className="grid grid-cols-[repeat(auto-fill,minmax(118px,1fr))] gap-2">{elements.map((p) => card(p, p.label, w.picker.onPage(pageLabel(p.page))))}</div> : <p className="text-[12px] text-muted">{w.picker.noElements}</p>}
          </>
        )}
      </div>
      {at && role !== 'inside' && (
        <footer className="flex flex-none justify-end border-t border-bord px-5 py-3">
          <button
            type="button"
            className={QUIET}
            onClick={() => {
              onChange((d) => withLink(d, { role }, null))
              onClose()
            }}
          >
            {w.picker.clear}
          </button>
        </footer>
      )}
    </Dialog>
  )
}

/** Another publication in place of one that is gone. */
export function RelinkDialog({ projectId, not, onChoose, onClose }: { projectId: string; not: string | null; onChoose: (documentId: string) => void; onClose: () => void }) {
  const w = useProductWords()
  const drawings = useStore((s) => s.drawings)
  const list = Object.entries(drawings)
    .filter(([id, d]) => d.projectId === projectId && d.kind === 'layout' && id !== not)
    .sort((a, b) => b[1].modifiedAt - a[1].modifiedAt)
  return (
    <Dialog title={w.relink.title} onClose={onClose} width="440px">
      <p className="px-5 pb-3 text-[12px] leading-snug text-muted">{list.length ? w.relink.body : w.relink.none}</p>
      <ul className="mx-5 mb-5 min-h-0 overflow-y-auto rounded-lg border border-bord empty:hidden">
        {list.map(([id, d]) => (
          <li key={id} className="border-b border-bord last:border-b-0">
            <button type="button" onClick={() => onChoose(id)} className={`flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left text-[12px] text-ink hover:bg-panel2 ${FOCUS}`}>
              <CreativeIcon id="mode.folio" size={14} className="flex-none text-muted" />
              <span className="min-w-0 flex-1 truncate">{d.title}</span>
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  )
}
