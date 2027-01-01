import { useMemo, useRef, useState } from 'react'
import { morePreview } from './EntryPreviewMore'
import { useDismissLayer } from '@/lib/ui/dismissLayer'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import { CATALOG, CATALOG_CATEGORIES, type CatalogCategory, type CatalogEntry } from '@/lib/pitch/catalog'
import type { PitchCopy } from '@/lib/i18n/pitchMessages'
import { IcSearch } from '@/components/Icons'

/**
 * Insert a component (43.6, frames 608:116552…121177): the eight categories,
 * a search across all of them, a card per component with what it looks like,
 * whether it is native, and — for the ones not built yet — the issue that
 * brings them, disabled rather than hidden.
 */

const CATEGORY_LABEL = (tx: PitchCopy): Record<CatalogCategory, string> => ({
  text: tx.catText,
  shapes: tx.catShapes,
  media: tx.catMedia,
  maps: tx.catMaps,
  galleries: tx.catGalleries,
  data: tx.catData,
  interactive: tx.catInteractive,
  motion: tx.catMotion,
})

export function InsertDialog({
  tx,
  sceneNumber,
  initial = 'text',
  onInsert,
  onClose,
}: {
  tx: PitchCopy
  sceneNumber: number
  initial?: CatalogCategory
  onInsert: (entry: CatalogEntry) => void
  onClose: () => void
}) {
  const [category, setCategory] = useState<CatalogCategory>(initial)
  const [query, setQuery] = useState('')
  const labels = CATEGORY_LABEL(tx)
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return CATALOG.filter((e) => e.category === category)
    return CATALOG.filter((e) => {
      const [name, blurb] = tx.entry[e.id] ?? [e.id, '']
      return `${name} ${blurb} ${labels[e.category]}`.toLowerCase().includes(q)
    })
  }, [category, query, tx, labels])
  const [picked, setPicked] = useState<CatalogEntry | null>(() => CATALOG.find((e) => e.category === initial && e.status === 'native') ?? null)
  const panel = useRef<HTMLDivElement>(null)
  useDismissLayer({ open: true, onDismiss: onClose, surface: panel })
  useFocusTrap({ open: true, surface: panel })

  const name = (e: CatalogEntry) => tx.entry[e.id]?.[0] ?? e.id

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/45 p-6">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={tx.insertTitle(labels[category])}
        className="popover-in flex max-h-[min(640px,90vh)] w-[min(900px,100%)] flex-col rounded-xl border border-bord bg-panel shadow-2xl"
      >
        <div className="flex items-center gap-3 px-5 pt-4 pb-3">
          <h2 className="flex-1 text-[15px] font-semibold">{tx.insertTitle(query ? tx.insert : labels[category])}</h2>
          <label className="flex w-64 items-center gap-2 rounded-md border border-bord px-2 py-1.5">
            <IcSearch size={13} className="text-muted" />
            <input
              autoFocus
              className="min-w-0 flex-1 bg-transparent text-[12px] outline-none"
              placeholder={tx.searchComponents}
              aria-label={tx.searchComponents}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <button className="btn" onClick={onClose}>
            {tx.closeEsc}
          </button>
        </div>
        <div className="flex min-h-0 flex-1 gap-4 px-5">
          <nav className="flex w-44 flex-none flex-col gap-0.5" aria-label={tx.insertMore}>
            {CATALOG_CATEGORIES.map((c) => (
              <button
                key={c}
                aria-current={!query && c === category ? 'true' : undefined}
                className={`rounded-md px-3 py-2 text-left text-[12px] ${!query && c === category ? 'bg-panel2 text-ink' : 'text-muted hover:bg-panel2 hover:text-ink'}`}
                onClick={() => {
                  setQuery('')
                  setCategory(c)
                  setPicked(CATALOG.find((e) => e.category === c && e.status === 'native') ?? null)
                }}
              >
                {labels[c]}
              </button>
            ))}
          </nav>
          <div className="grid min-h-0 flex-1 auto-rows-min grid-cols-3 gap-3 overflow-y-auto pb-1">
            {visible.length === 0 && <p className="col-span-3 py-8 text-center text-muted">{tx.noMatches}</p>}
            {visible.map((e) => {
              const [label, blurb] = tx.entry[e.id] ?? [e.id, '']
              const soon = e.status === 'soon'
              const on = picked?.id === e.id
              return (
                <button
                  key={e.id}
                  disabled={soon}
                  aria-pressed={on}
                  title={soon && e.issue ? tx.soonWith(e.issue) : undefined}
                  onClick={() => setPicked(e)}
                  onDoubleClick={() => !soon && onInsert(e)}
                  className={`flex flex-col rounded-xl border p-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${on ? 'border-[#ff9a3c] bg-panel2' : 'border-bord hover:border-muted'}`}
                >
                  <EntryPreview id={e.id} tx={tx} />
                  <span className="mt-3 text-[13px] font-semibold">{label}</span>
                  <span className="mt-1 text-[11.5px] text-muted">{blurb}</span>
                  <span className="mt-3 flex flex-wrap gap-1.5 text-[10.5px]">
                    {soon ? (
                      <span className="rounded bg-panel2 px-1.5 py-0.5 text-muted">{e.issue ? tx.soonWith(e.issue) : tx.soon}</span>
                    ) : (
                      <>
                        <span className="rounded bg-[#14ae5c]/15 px-1.5 py-0.5 text-ok">{tx.native}</span>
                        <span className="rounded bg-panel2 px-1.5 py-0.5 text-muted">{e.needs ? tx.needsFile : tx.editable}</span>
                      </>
                    )}
                  </span>
                </button>
              )
            })}
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3 border-t border-bord px-5 py-3">
          <span className="flex-1 text-[12px] text-muted">{picked ? tx.selectedInto(name(picked), sceneNumber) : ''}</span>
          <button className="btn" onClick={onClose}>
            {tx.cancel}
          </button>
          <button className="btn !border-[#ff9a3c] !bg-[#ff9a3c] !text-black disabled:opacity-50" disabled={!picked || picked.status !== 'native'} onClick={() => picked && onInsert(picked)}>
            {picked ? tx.insertNamed(name(picked)) : tx.insert}
          </button>
        </div>
      </div>
    </div>
  )
}

/** A drawing of what the entry makes — enough to tell them apart at a glance. */
function EntryPreview({ id, tx }: { id: CatalogEntry['id']; tx: PitchCopy }) {
  const box = 'flex h-24 items-center justify-center overflow-hidden rounded-lg bg-[#1d1d22] text-white'
  switch (id) {
    case 'heading':
      return (
        <div className={`${box} flex-col !items-start px-3`}>
          <span className="text-[8px] tracking-widest text-pitch">{tx.sample.kicker}</span>
          <span className="text-[15px] leading-tight font-bold">{tx.sample.heading}</span>
        </div>
      )
    case 'rich-text':
      return (
        <div className={`${box} flex-col !items-start gap-1 px-3 text-[9px] text-white/75`}>
          <span className="text-[11px] font-semibold text-white">{tx.sample.idea}</span>
          <span>{tx.sample.context}</span>
          <span className="h-0.5 w-20 bg-[#ff9a3c]" />
        </div>
      )
    case 'quote':
      return (
        <div className={`${box} flex-col`}>
          <span className="text-pitch">”</span>
          <span className="text-[12px] font-semibold">{tx.sample.quote}</span>
        </div>
      )
    case 'rect':
      return <div className={box}><span className="h-12 w-20 rounded-md bg-[#ff9a3c]" /></div>
    case 'ellipse':
      return <div className={box}><span className="h-12 w-16 rounded-full bg-[#ff9a3c]" /></div>
    case 'callout':
      return (
        <div className={box}>
          <span className="relative rounded-lg bg-white/15 px-3 py-2 text-[11px] font-semibold">
            {tx.sample.callout}
            <span className="absolute -bottom-1.5 left-4 h-3 w-3 rotate-45 bg-white/15" />
          </span>
        </div>
      )
    case 'triangle':
      return (
        <div className={box}>
          <svg width="64" height="54" viewBox="0 0 64 54" aria-hidden><polygon points="32,0 64,54 0,54" fill="#ff9a3c" /></svg>
        </div>
      )
    case 'connector':
      return (
        <div className={box}>
          <svg width="110" height="54" viewBox="0 0 110 54" aria-hidden>
            <line x1="4" y1="4" x2="96" y2="46" stroke="white" strokeWidth="3" strokeLinecap="round" />
            <polygon points="106,50 90,49 96,37" fill="white" />
          </svg>
        </div>
      )
    case 'line':
      return <div className={box}><span className="h-0.5 w-24 bg-white/80" /></div>
    case 'metric':
      return (
        <div className={`${box} flex-col`}>
          <span className="text-[9px] tracking-widest text-white/60">{tx.sample.metric}</span>
          <span className="text-[24px] font-bold">42%</span>
        </div>
      )
    case 'chart':
      return (
        <div className={`${box} items-end gap-1.5 pb-4`}>
          {[30, 52, 40, 64].map((h, i) => <span key={i} className="w-4 rounded-t bg-[#ff9a3c]" style={{ height: h }} />)}
        </div>
      )
    case 'table':
      return (
        <div className={`${box} p-3`}>
          <div className="grid w-full grid-cols-3 gap-px bg-white/25 text-[8px]">
            {Array.from({ length: 9 }, (_, i) => <span key={i} className={`bg-[#1d1d22] px-1 py-0.5 ${i < 3 ? 'font-bold' : 'text-white/60'}`}>{i < 3 ? tx.sample.column(i + 1) : '—'}</span>)}
          </div>
        </div>
      )
    case 'globe':
      return (
        <div className={box}>
          <svg width="70" height="70" viewBox="-1 -1 2 2" aria-hidden>
            <circle r=".95" fill="#2a2a31" stroke="white" strokeOpacity=".4" strokeWidth=".03" />
            <ellipse rx=".45" ry=".95" fill="none" stroke="white" strokeOpacity=".3" strokeWidth=".02" />
            <path d="M-.95 0H.95M-.82 -.47H.82M-.82 .47H.82" stroke="white" strokeOpacity=".3" strokeWidth=".02" />
            <path d="M-.3 -.1 Q .05 -.45 .35 -.2" fill="none" stroke="#ff9a3c" strokeWidth=".06" strokeLinecap="round" />
            <circle cx=".35" cy="-.2" r=".07" fill="#ff9a3c" />
          </svg>
        </div>
      )
    case 'terrain':
      return (
        <div className={box}>
          <svg width="120" height="60" viewBox="0 0 120 60" aria-hidden>
            <path d="M0 52 L22 30 L36 40 L58 12 L78 34 L92 24 L120 46 V60 H0Z" fill="#3a3a42" />
            <path d="M14 50 C 40 40, 60 34, 92 26" fill="none" stroke="#ff9a3c" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
        </div>
      )
    case 'markers':
      return (
        <div className={box}>
          <span className="relative h-14 w-24 rounded bg-white/15">
            <span className="absolute top-3 left-4 h-3 w-3 rounded-full border-2 border-white bg-[#ff9a3c]" />
            <span className="absolute top-7 left-12 h-3 w-3 rounded-full border-2 border-white bg-[#ff9a3c]" />
            <span className="absolute right-4 bottom-2 h-3 w-3 rounded-full border-2 border-white bg-[#ff9a3c]" />
          </span>
        </div>
      )
    case 'carousel':
      return (
        <div className={`${box} gap-2`}>
          <span className="h-10 w-6 rounded bg-white/15" />
          <span className="h-14 w-20 rounded bg-[#ff9a3c]" />
          <span className="h-10 w-6 rounded bg-white/15" />
        </div>
      )
    case 'grid':
      return (
        <div className={box}>
          <div className="grid grid-cols-3 gap-1">{Array.from({ length: 6 }, (_, i) => <span key={i} className={`h-6 w-9 rounded-sm ${i === 1 ? 'bg-[#ff9a3c]' : 'bg-white/20'}`} />)}</div>
        </div>
      )
    case 'before-after':
      return (
        <div className={box}>
          <span className="relative flex h-14 w-24 overflow-hidden rounded">
            <span className="flex-1 bg-white/20" />
            <span className="flex-1 bg-[#ff9a3c]" />
            <span className="absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 bg-white" />
          </span>
        </div>
      )
    case 'control':
      return (
        <div className={`${box} flex-col gap-2`}>
          <span className="flex gap-1">
            <span className="h-4 w-10 rounded-sm bg-white/80" />
            <span className="h-4 w-10 rounded-sm bg-[#ff9a3c]" />
          </span>
          <span className="text-[20px] font-bold text-[#ff4d6d]">54%</span>
        </div>
      )
    case 'tabs':
    case 'accordion':
      return (
        <div className={`${box} flex-col !items-stretch gap-1 px-4 text-[8px]`}>
          {[1, 2, 3].map((n) => (
            <span key={n} className={`rounded-sm px-1.5 py-0.5 ${n === 1 ? 'bg-[#ff9a3c]/80 font-bold' : 'bg-white/10 text-white/60'}`}>{tx.sample.column(n)}</span>
          ))}
        </div>
      )
    case 'hotspot':
      return (
        <div className={box}>
          <span className="relative h-14 w-24 rounded bg-white/15">
            <span className="absolute top-3 left-5 h-3.5 w-3.5 rounded-full border-2 border-white bg-[#ff9a3c]" />
            <span className="absolute right-5 bottom-3 h-3.5 w-3.5 rounded-full border-2 border-white bg-[#ff9a3c]" />
          </span>
        </div>
      )
    case 'entrance':
      return (
        <div className={`${box} gap-2`}>
          <span className="h-6 w-14 translate-y-2 rounded bg-[#ff9a3c]/30" />
          <span className="h-6 w-14 rounded bg-[#ff9a3c]" />
        </div>
      )
    case 'motion-path':
      return (
        <div className={box}>
          <svg width="110" height="54" viewBox="0 0 110 54" aria-hidden>
            <path d="M6 46 C 30 6, 60 50, 100 10" fill="none" stroke="white" strokeOpacity=".5" strokeWidth="2" strokeDasharray="4 4" />
            <circle cx="100" cy="10" r="6" fill="#ff9a3c" />
          </svg>
        </div>
      )
    case 'step-sequence':
      return (
        <div className={`${box} flex-col !items-start gap-1.5 px-6`}>
          <span className="h-2 w-20 rounded bg-white/80" />
          <span className="h-2 w-16 rounded bg-white/45" />
          <span className="h-2 w-12 rounded bg-white/15" />
        </div>
      )
    default:
      return morePreview(id) ?? <div className={`${box} text-[10px] tracking-widest text-white/50 uppercase`}>{id.replace('-', ' ')}</div>
  }
}
