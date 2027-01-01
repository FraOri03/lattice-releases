import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { liveProduct, type LiveProduct, type ProductState } from '@/lib/product3d/live'
import { healthOf, type ProductDoc, type SourceAnswer } from '@/lib/product3d/model'
import { takeAgain } from '@/lib/product3d/sources'

/**
 * What a panel works on: a product, whether it is a document already or still
 * being chosen (28.18). Panels hold nothing of it.
 */
export interface ProductPort {
  doc: ProductDoc
  answers: ReadonlyMap<string, SourceAnswer>
  readOnly: boolean
  taking: boolean
  edit(change: (doc: ProductDoc) => ProductDoc): void
  preview(change: (doc: ProductDoc) => ProductDoc): void
  settle(): void
}

export type Opened = { live: LiveProduct; state: ProductState } | 'opening' | 'not-found' | 'newer' | 'damaged'

/** The product of a tab, open for as long as this is on screen. */
export function useProduct(projectId: string, id: string, readOnly: boolean): Opened {
  const [live, setLive] = useState<LiveProduct | Exclude<Opened, object>>('opening')
  useEffect(() => {
    let gone = false
    let release: (() => void) | undefined
    setLive('opening')
    void liveProduct(projectId, id).then((read) => {
      if (gone) return
      if (typeof read !== 'string') {
        read.readOnly = readOnly
        release = read.open()
      }
      setLive(read)
    })
    return () => {
      gone = true
      release?.()
    }
  }, [projectId, id, readOnly])
  const product = typeof live === 'string' ? null : live
  const subscribe = useCallback((fn: () => void) => product?.subscribe(fn) ?? (() => {}), [product])
  const state = useSyncExternalStore(subscribe, () => product?.state ?? null)
  return product && state ? { live: product, state } : typeof live === 'string' ? live : 'opening'
}

export const portOf = (live: LiveProduct, state: ProductState): ProductPort => ({
  doc: state.doc,
  answers: state.answers,
  readOnly: live.readOnly,
  taking: state.taking,
  edit: (change) => {
    live.edit(change)
    // a surface just given has no picture yet
    if (healthOf(live.state.doc, live.state.answers).changed.some((p) => !p.link.blobId)) void live.update()
  },
  preview: (change) => live.preview(change),
  settle: () => live.settle(),
})

/** A product being set up: nothing is kept of it until it is made. */
export function useDraft(start: ProductDoc, answers: ReadonlyMap<string, SourceAnswer>): ProductPort {
  const [doc, setDoc] = useState(start)
  const [taking, setTaking] = useState(false)
  const latest = useRef(doc)
  latest.current = doc
  // the pictures of what is assigned, as it is assigned
  const wanted = healthOf(doc, answers).changed.map((p) => `${p.role}${p.at ?? ''}:${p.link.view}`).join('|')
  useEffect(() => {
    // the take that brought the last picture was let go of by it: it does not say that it is over
    if (!wanted) return setTaking(false)
    const stop = new AbortController()
    setTaking(true)
    void takeAgain(healthOf(latest.current, answers).changed, answers, stop.signal)
      .then(({ apply }) => !stop.signal.aborted && setDoc(apply))
      .finally(() => !stop.signal.aborted && setTaking(false))
    return () => stop.abort()
  }, [wanted, answers])
  return useMemo(() => ({ doc, answers, readOnly: false, taking, edit: setDoc, preview: setDoc, settle: () => {} }), [doc, answers, taking])
}
