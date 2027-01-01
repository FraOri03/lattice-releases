import { useCallback, useEffect, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { openIdOf } from '@/lib/tabs/openEntity'
import { EmptyRegion } from '@/components/onboarding/EmptyRegion'
import { IcPlus } from '@/components/Icons'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { listProducts } from '@/lib/product3d/document'
import { goToFolioProduct, goToForge, onHandoff, takeWanted } from '@/lib/product3d/handoff'
import './icons'
import { chooseProduct, knowProducts, onChosen, pickedProduct, ProductDesk, type Side } from './ProductDesk'
import { useProduct } from './port'
import { Setup } from './Setup'
import { useProductWords } from './words'

/** A product by its id, or why it cannot be shown. */
function Opened({ projectId, id, side, readOnly, onNew }: { projectId: string; id: string; side: Side; readOnly: boolean; onNew: ((from: string | null) => void) | null }) {
  const w = useProductWords()
  const opened = useProduct(projectId, id, readOnly)
  if (typeof opened === 'object') return <ProductDesk key={id} projectId={projectId} live={opened.live} state={opened.state} side={side} onNew={onNew} />
  if (opened === 'opening') {
    return (
      <section aria-busy aria-label={w.title} className="grid min-h-0 flex-1 place-items-center bg-bg text-[12px] text-muted">
        {w.empty.opening}
      </section>
    )
  }
  const [title, body] = opened === 'not-found' ? w.empty.gone : w.empty[opened]
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center bg-bg">
      <EmptyRegion kind="unknowable" icon={<CreativeIcon id="product.mockup" size={26} />} title={title} body={body} />
    </div>
  )
}

/** Folio's "Product" workspace: what is made of the publication that is open. */
export function FolioProduct({ projectId, publicationId, readOnly }: { projectId: string; publicationId: string; readOnly: boolean }) {
  const w = useProductWords()
  const [ids, setIds] = useState<readonly string[] | null>(null)
  const [makingFor, setMakingFor] = useState<string | null>(null)
  const making = makingFor === publicationId
  const [id, setId] = useState<string | null>(null)
  // the products of the project, whenever one appears, goes or is renamed
  const signature = useStore((s) =>
    Object.entries(s.drawings)
      .flatMap(([key, d]) => (d.projectId === projectId && d.kind === 'product' ? [key] : []))
      .join(' '),
  )
  useEffect(() => {
    let gone = false
    void listProducts(projectId, publicationId)
      .then((metas) => metas.map((m) => m.id))
      .catch(() => [])
      .then((list) => {
        if (gone) return
        knowProducts(publicationId, list)
        setIds(list)
      })
    return () => {
      gone = true
    }
  }, [projectId, publicationId, signature])
  useEffect(() => {
    const look = () => setId(pickedProduct(publicationId) ?? null)
    look()
    return onChosen(look)
  }, [publicationId])
  useEffect(() => {
    const look = () => takeWanted(publicationId) && setMakingFor(publicationId)
    look()
    return onHandoff(look)
  }, [publicationId])

  if (!ids) return <section aria-busy aria-label={w.title} className="min-h-0 flex-1 bg-bg" />
  const shown = id && ids.includes(id) ? id : ids[0]
  if (making && !readOnly) {
    return (
      <Setup
        key={publicationId}
        projectId={projectId}
        publicationId={publicationId}
        onClose={() => setMakingFor(null)}
        onCreated={(made) => {
          knowProducts(publicationId, [made, ...ids])
          setIds([made, ...ids])
          chooseProduct(publicationId, made)
          setMakingFor(null)
          // made here, seen there: the whole product is what Forge shows
          goToForge(projectId, made)
        }}
      />
    )
  }
  if (!shown) {
    return (
      <div className="flex min-h-0 flex-1 flex-col justify-center bg-bg">
        <EmptyRegion
          kind="none"
          icon={<CreativeIcon id="product.mockup" size={26} />}
          title={w.empty.folioTitle}
          body={readOnly ? w.empty.readOnly : w.empty.folioBody}
          action={readOnly ? undefined : { label: w.empty.folioCreate, icon: <IcPlus size={13} aria-hidden />, onClick: () => setMakingFor(publicationId) }}
        />
      </div>
    )
  }
  return <Opened key={shown} projectId={projectId} id={shown} side="folio" readOnly={readOnly} onNew={() => setMakingFor(publicationId)} />
}

/** Forge's "Product from Folio" workspace. */
export function ForgeProduct({ projectId, readOnly }: { projectId: string; readOnly: boolean }) {
  const w = useProductWords()
  const productId = useStore((s) => openIdOf(s, 'product'))
  const drawings = useStore((s) => s.drawings)
  const known = useStore((s) => s.drawingsKnown)
  const products = Object.entries(drawings)
    .filter(([, d]) => d.projectId === projectId && d.kind === 'product')
    .sort((a, b) => b[1].modifiedAt - a[1].modifiedAt)
  const publication = Object.entries(drawings)
    .filter(([, d]) => d.projectId === projectId && d.kind === 'layout')
    .sort((a, b) => b[1].modifiedAt - a[1].modifiedAt)[0]?.[0]
  const latest = products[0]?.[0]
  // entering the workspace opens the last one; closing its tab leaves the choice
  const entered = useRef(false)
  useEffect(() => {
    if (productId) entered.current = true
    if (productId || !known || entered.current) return
    entered.current = true
    const s = useStore.getState()
    const remembered = s.lastCreativeTab[`${projectId}:product`]
    const last = remembered && s.drawings[remembered]?.kind === 'product' ? remembered : latest
    if (last) s.openCreativeDocument('forge', last, 'product')
  }, [productId, known, latest, projectId])
  // another of the same publication, or one of the publication last worked on
  const create = useCallback(
    (from: string | null) => {
      const of = from && useStore.getState().drawings[from]?.kind === 'layout' ? from : publication
      if (of) goToFolioProduct(projectId, of, true)
    },
    [projectId, publication],
  )

  if (productId) return <Opened key={productId} projectId={projectId} id={productId} side="forge" readOnly={readOnly} onNew={publication ? create : null} />
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto bg-bg">
      <EmptyRegion
        kind="none"
        icon={<CreativeIcon id="product.mockup" size={26} />}
        title={w.empty.title}
        body={publication ? w.empty.body : w.empty.noPublication}
        action={publication && !readOnly ? { label: w.empty.create, icon: <IcPlus size={13} aria-hidden />, onClick: () => create(null) } : undefined}
      >
        {products.length > 0 && (
          <ul aria-label={w.empty.list} className="mt-2 w-full max-w-sm overflow-hidden rounded-lg border border-bord text-left">
            {products.slice(0, 8).map(([id, d]) => (
              <li key={id} className="border-b border-bord last:border-b-0">
                <button type="button" onClick={() => goToForge(projectId, id)} className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-[12px] hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none focus-visible:ring-inset">
                  <CreativeIcon id="product.mockup" size={13} />
                  <span className="min-w-0 flex-1 truncate">{d.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </EmptyRegion>
    </div>
  )
}
