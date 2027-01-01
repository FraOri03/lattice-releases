import { useSyncExternalStore } from 'react'
import { describeSpread } from '@/lib/creative/modes/folio/editor/describe'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { creativeImages } from '@/lib/creative/services/images'
import { useFolio, useFolioText } from './useFolioText'

/**
 * What is on the spread, as text beside the canvas that draws it. It is only
 * read: selecting is the Objects panel's, which shows the same frames by the
 * same titles, so nothing here takes the focus to a place that cannot be seen.
 */
export function FolioOutline({ editor }: { editor: FolioEditor }) {
  useFolio(editor)
  useSyncExternalStore(
    (fn) => creativeImages.subscribe(fn),
    () => creativeImages.epoch,
  )
  const text = useFolioText()
  const o = text.outline
  const pages = describeSpread(editor, text)
  return (
    <section className="sr-only" aria-label={o.label}>
      {pages.map((page) => (
        <div key={page.id} data-page-id={page.id}>
          <h3>{page.title}</h3>
          <p>{page.facts.join(' · ')}</p>
          {page.frames.length ? (
            <ul>
              {page.frames.map((f) => (
                <li key={f.id} data-frame-id={f.id}>
                  {[f.title, ...f.facts, ...(f.selected ? [o.selected] : [])].join(' · ')}
                </li>
              ))}
            </ul>
          ) : (
            <p>{o.nothing}</p>
          )}
        </div>
      ))}
    </section>
  )
}
