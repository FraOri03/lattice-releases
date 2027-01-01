import { useEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_PRODUCT, FAMILIES, productsOf, productType, type FamilyId, type SurfaceRole } from '@/lib/product3d/catalogue'
import { createProductDocument } from '@/lib/product3d/document'
import { assignPages, changeType, createProduct, DEFAULT_VIEWS, type CameraPose, type SourceAnswer, type SourceDocument } from '@/lib/product3d/model'
import { pictogram } from '@/lib/product3d/pictograms'
import { askSource } from '@/lib/product3d/sources'
import { FOLIO_PUBLICATION } from '@/lib/product3d/handoff'
import { useStore } from '@/store/useStore'
import { freeTitle } from '@/lib/entities/freeTitle'
import { toast } from '@/components/ui/Toaster'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { AssignDialog } from './dialogs'
import { FOCUS, PRIMARY, QUIET, ReadField } from './kit'
import { FinishField, MaterialField, pageCount, SizeField, SupportField, SurfacesPanel } from './panels'
import { useDraft, type ProductPort } from './port'
import { StageView, visible } from './StageView'
import { productName, useProductWords, type ProductWords } from './words'

/**
 * Making a product of a publication (28.18), as the owner's frames "Crea
 * prodotto" draw it: what it is, then what it is made of and which pages go on
 * it, with the whole of it in front all the time. Nothing is written until it
 * is created.
 */
export function Setup({ projectId, publicationId, onClose, onCreated }: { projectId: string; publicationId: string; onClose: (() => void) | null; onCreated: (id: string) => void }) {
  const w = useProductWords()
  const [answer, setAnswer] = useState<SourceAnswer | null>(null)
  useEffect(() => {
    let gone = false
    void askSource(projectId, publicationId, FOLIO_PUBLICATION)
      .catch((): SourceAnswer => ({ state: 'missing' }))
      .then((a) => !gone && setAnswer(a))
    return () => {
      gone = true
    }
  }, [projectId, publicationId])
  if (answer?.state !== 'here') {
    return (
      <section aria-label={w.setup.region} aria-busy={!answer} className="grid min-h-0 flex-1 place-items-center bg-bg text-[12px] text-muted">
        {answer ? w.setup.unreadable : w.setup.reading}
      </section>
    )
  }
  return <Steps projectId={projectId} source={answer.source} answer={answer} onClose={onClose} onCreated={onCreated} />
}

function Steps({ projectId, source, answer, onClose, onCreated }: { projectId: string; source: SourceDocument; answer: SourceAnswer; onClose: (() => void) | null; onCreated: (id: string) => void }) {
  const w = useProductWords()
  const answers = useMemo(() => new Map([[source.documentId, answer]]), [source, answer])
  const start = useMemo(() => assignPages({ ...createProduct(DEFAULT_PRODUCT), live: true }, source), [source])
  const port = useDraft(start, answers)
  const [step, setStep] = useState<1 | 2>(1)
  const [busy, setBusy] = useState(false)
  const top = useRef<HTMLHeadingElement>(null)
  const name = productName(w, port.doc.type)
  const go = (to: 1 | 2) => {
    setStep(to)
    // the step changes everything on screen: its heading is where reading goes on
    requestAnimationFrame(() => top.current?.focus())
  }
  const create = async () => {
    setBusy(true)
    try {
      const taken = Object.values(useStore.getState().drawings).filter((d) => d.projectId === projectId && d.kind === 'product').map((d) => d.title)
      const title = w.productTitle(name, source.title)
      const meta = await createProductDocument(projectId, freeTitle(title, (n) => `${title} ${n}`, taken), port.doc)
      onCreated(meta.id)
    } catch {
      toast.error(w.setup.failed)
      setBusy(false)
    }
  }
  const tab = (n: 1 | 2, icon: string, label: string) => (
    <button type="button" aria-current={step === n ? 'step' : undefined} onClick={() => go(n)} className={`flex h-8 cursor-pointer items-center gap-2.5 rounded-md border px-2.5 text-[12px] font-medium text-ink hover:bg-panel2 ${step === n ? 'border-accent bg-panel2' : 'border-transparent'} ${FOCUS}`}>
      <CreativeIcon id={icon} size={15} className={step === n ? 'text-accent' : 'text-muted'} />
      {label}
    </button>
  )
  return (
    <section aria-label={w.setup.region} className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg">
      <div className="mx-4 mt-3 flex h-12 flex-none items-center gap-6 rounded-xl bg-panel px-3">
        {tab(1, 'product.mockup', w.setup.step1)}
        {tab(2, 'product.surface', w.setup.step2)}
        <span className="min-w-0 flex-1 truncate text-right text-[12px] text-muted">{w.setup.from(source.title)}</span>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{step === 1 ? <Choose port={port} heading={top} /> : <Configure port={port} source={source} heading={top} />}</div>
      <footer className="flex h-16 flex-none items-center gap-3 border-t border-bord bg-panel px-4">
        {step === 1 ? (
          onClose && (
            <button type="button" onClick={onClose} className={QUIET}>
              {w.setup.cancel}
            </button>
          )
        ) : (
          <button type="button" onClick={() => go(1)} className={QUIET}>
            {w.setup.back}
          </button>
        )}
        <span className="flex-1" />
        <span className="truncate text-[12px] font-medium text-ink">{name}</span>
        {step === 1 ? (
          <button type="button" onClick={() => go(2)} className={PRIMARY}>
            {w.setup.configure}
          </button>
        ) : (
          <button type="button" disabled={busy || port.taking} onClick={() => void create()} className={PRIMARY}>
            <CreativeIcon id="mode.forge" size={14} className="text-accent" />
            {busy ? w.setup.creating : w.setup.create}
          </button>
        )}
      </footer>
    </section>
  )
}

/** 1 · Product: the families, the products with their pictures, and the one chosen, in 3D. */
function Choose({ port, heading }: { port: ProductPort; heading: React.RefObject<HTMLHeadingElement | null> }) {
  const w = useProductWords()
  const { doc } = port
  const [family, setFamily] = useState<FamilyId | null>(productType(doc.type).family)
  const [query, setQuery] = useState('')
  const wanted = query.trim().toLowerCase()
  const list = productsOf(wanted ? null : family).filter((p) => !wanted || w.products[p.id].join(' ').toLowerCase().includes(wanted))
  const choose = (id: string) => {
    if (id === doc.type) return
    port.edit((d) => {
      const next = changeType(d, id)
      const answer = d.source && port.answers.get(d.source.documentId)
      // another product has other surfaces: the pages go on them as they fall
      return answer?.state === 'here' ? assignPages(next, answer.source) : next
    })
  }
  return (
    <div className="flex min-h-full gap-5 p-4">
      <nav aria-label={w.allFamilies} className="flex w-[168px] flex-none flex-col gap-1">
        {FAMILIES.map((f) => {
          const on = !wanted && family === f
          return (
            <button key={f} type="button" aria-pressed={on} onClick={() => { setQuery(''); setFamily(f) }} className={`flex h-9 cursor-pointer items-center rounded-md border px-3 text-left text-[12px] font-medium hover:bg-panel2 ${on ? 'border-accent bg-panel2 text-ink' : 'border-transparent text-muted hover:text-ink'} ${FOCUS}`}>
              {w.families[f]}
            </button>
          )
        })}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <header>
          <h2 ref={heading} tabIndex={-1} className="text-[18px] font-semibold text-ink outline-none">
            {w.setup.choose}
          </h2>
          <p className="text-[12px] text-muted">{w.setup.chooseNote}</p>
        </header>
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={w.setup.search} aria-label={w.setup.search} className="field h-9 w-full max-w-sm rounded-md px-3 text-[13px]" />
        {list.length ? (
          <div role="radiogroup" aria-label={w.setup.choose} className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-3">
            {list.map((p) => {
              const on = p.id === doc.type
              return (
                <button key={p.id} type="button" role="radio" aria-checked={on} onClick={() => choose(p.id)} className={`flex min-h-[152px] cursor-pointer flex-col items-start gap-1 rounded-xl border bg-panel p-4 text-left transition-colors hover:bg-panel2 ${on ? 'border-accent' : 'border-bord hover:border-muted'} ${FOCUS}`}>
                  <img src={pictogram(p.id)} alt="" width={64} height={64} className="mb-2" />
                  <span className="text-[13px] leading-snug font-medium text-ink">{w.products[p.id][0]}</span>
                  <span className="text-[11px] leading-snug text-muted">{w.products[p.id][1]}</span>
                </button>
              )
            })}
          </div>
        ) : (
          <p className="py-8 text-center text-[12px] text-muted">{w.setup.noMatch}</p>
        )}
      </div>
      <aside aria-label={w.setup.current} className="sticky top-4 flex h-[min(720px,calc(100vh-280px))] min-h-[440px] w-[38%] max-w-[560px] min-w-[300px] flex-none flex-col gap-3 self-start rounded-xl bg-panel p-4">
        <p className="text-[10px] font-semibold tracking-widest text-muted uppercase">{w.setup.current}</p>
        <h3 className="-mt-2 text-[16px] font-semibold text-ink">{productName(w, doc.type)}</h3>
        <Preview port={port} />
        <SupportField port={port} label={w.fields.supportBinding} />
        <SizeField port={port} />
        <Destination w={w} />
        <p className="text-[11px] leading-snug text-muted">{w.setup.keepsLinks}</p>
      </aside>
    </div>
  )
}

function Destination({ w }: { w: ProductWords }) {
  return (
    <p className="flex items-center gap-2 text-[12px] text-ink">
      <CreativeIcon id="product.link" size={14} className="text-muted" />
      <span className="flex-1">{w.setup.destination}</span>
      <CreativeIcon id="mode.forge" size={14} className="text-muted" />
      <span className="text-muted">{w.setup.forge}</span>
    </p>
  )
}

/** The product as it will be, which can be turned round. */
function Preview({ port }: { port: ProductPort }) {
  const [camera, setCamera] = useState<CameraPose>(DEFAULT_VIEWS.perspective)
  const doc = useMemo(() => visible(port.doc, port.answers), [port.doc, port.answers])
  return <StageView doc={doc} view="perspective" camera={camera} onCamera={setCamera} answers={port.answers} bar className="flex-1 rounded-lg" />
}

/** 2 · Support and surfaces. */
function Configure({ port, source, heading }: { port: ProductPort; source: SourceDocument; heading: React.RefObject<HTMLHeadingElement | null> }) {
  const w = useProductWords()
  const [assign, setAssign] = useState<SurfaceRole | null>(null)
  const { doc } = port
  const { bindings } = productType(doc.type)
  const card = 'flex flex-col gap-3 rounded-xl bg-panel p-4'
  return (
    <div className="flex min-h-full flex-col gap-4 p-4">
      <header className="flex items-center gap-3 px-1">
        <img src={pictogram(`outline-${doc.type}`)} alt="" width={24} height={24} />
        <h2 ref={heading} tabIndex={-1} className="text-[18px] font-semibold text-ink outline-none">
          {productName(w, doc.type)}
        </h2>
        <p className="text-[12px] text-muted">{w.setup.subtitle}</p>
      </header>
      <div className="grid flex-1 grid-cols-[minmax(230px,300px)_minmax(250px,320px)_minmax(300px,1fr)] items-start gap-4">
        <section aria-label={w.setup.construction} className={card}>
          <h3 className="text-[14px] font-semibold text-ink">{w.setup.construction}</h3>
          {bindings.length > 0 && <SupportField port={port} label={w.fields.binding} />}
          <FinishField port={port} label={w.fields.finish} />
          <SizeField port={port} />
          <ReadField label={w.setup.pagesLabel} value={w.pages(bindings.length ? pageCount(doc) : source.pages.length)} />
          <MaterialField port={port} label={w.fields.support} />
          <ReadField label={w.setup.sourceLabel} value={source.title} />
          <p className="text-[11px] leading-snug text-muted">{w.setup.ownership}</p>
        </section>
        <section aria-label={w.panels.surfaces} className={card}>
          <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink">
            <CreativeIcon id="product.surface" size={15} className="text-muted" />
            {w.panels.surfaces}
          </h3>
          <SurfacesPanel port={port} onAssign={setAssign} />
        </section>
        <section aria-label={w.setup.preview} className={`${card} sticky top-4 h-[min(820px,calc(100vh-290px))] min-h-[420px]`}>
          <h3 className="text-[14px] font-semibold text-ink">{w.setup.preview}</h3>
          <Preview port={port} />
          <p className="flex items-center gap-2 text-[12px] text-ink">
            <CreativeIcon id="product.link" size={14} className="text-muted" />
            <span className="flex-1">{w.setup.link}</span>
            <span className="text-muted">{w.setup.direction}</span>
          </p>
          <p className="text-[11px] text-muted">{w.setup.previewNote}</p>
        </section>
      </div>
      {assign && <AssignDialog doc={doc} role={assign} source={source} onChange={port.edit} onClose={() => setAssign(null)} />}
    </div>
  )
}
