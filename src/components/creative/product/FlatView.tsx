import { useEffect, useReducer, useRef } from 'react'
import { productType, surfacesOf, type SurfaceRole } from '@/lib/product3d/catalogue'
import { isSheet, type ProductDoc, type SurfaceLink } from '@/lib/product3d/model'
import { paperOf } from '@/lib/product3d/paper'
import { loadPictures, onPictures, pictureOf } from '@/lib/product3d/stage/pictures'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { BAR_CONTROL } from '../barControls'
import { FOCUS } from './kit'
import { roleName, useProductWords } from './words'

/** What feeds the product, flat: the faces as they are printed, cropped as they will be. */
export function FlatView({ doc, chosen, onChoose, onOpen }: { doc: ProductDoc; chosen: SurfaceRole | null; onChoose: (role: SurfaceRole) => void; onOpen: () => void }) {
  const w = useProductWords()
  const [, arrived] = useReducer((n: number) => n + 1, 0)
  useEffect(() => onPictures(arrived), [])
  useEffect(() => void loadPictures(doc), [doc])
  const { family } = productType(doc.type)
  const roles = surfacesOf(productType(doc.type)).filter((r): r is 'front' | 'back' | 'cut' => r !== 'inside' && (r !== 'cut' || !!doc.surfaces.cut))
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 items-center justify-center gap-[6%] p-8">
        {roles.map((role) => (
          <figure key={role} className="flex h-full max-h-[620px] min-w-0 flex-1 flex-col items-center justify-center gap-2">
            <Face doc={doc} link={doc.surfaces[role]} name={roleName(w, family, role)} caption={role === 'front' ? w.flat.front : role === 'back' ? w.flat.back : roleName(w, family, role)} none={w.flat.none} on={chosen === role} onClick={() => onChoose(role)} />
          </figure>
        ))}
      </div>
      <div className="mx-auto mb-5 flex max-w-[92%] flex-none items-center gap-3 rounded-lg bg-panel px-3.5 py-2 text-[12px] text-ink">
        <CreativeIcon id="product.surface" size={15} className="flex-none text-muted" />
        <span className="min-w-0">{w.flat.hint}</span>
        <button type="button" onClick={onOpen} className={BAR_CONTROL}>
          <CreativeIcon id="mode.forge" size={14} className="text-muted" />
          {w.flat.open}
        </button>
      </div>
    </div>
  )
}

function Face({ doc, link, name, caption, none, on, onClick }: { doc: ProductDoc; link: SurfaceLink | undefined; name: string; caption: string; none: string; on: boolean; onClick: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const image = link?.blobId ? pictureOf(link.blobId) : null
  const { width, height, fit } = doc
  const paper = paperOf(doc)
  const sheet = isSheet(link)
  const k = 1100 / Math.max(width, height)
  const [w, h] = [Math.round(width * k), Math.round(height * k)]
  useEffect(() => {
    const el = canvas.current
    const ctx = el?.getContext('2d')
    if (!el || !ctx) return
    ctx.fillStyle = paper
    ctx.fillRect(0, 0, w, h)
    if (!image) return
    if (sheet) {
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, w, h)
    }
    if (fit === 'stretch') return ctx.drawImage(image, 0, 0, w, h)
    const by = (fit === 'fill' ? Math.max : Math.min)(w / image.width, h / image.height)
    ctx.drawImage(image, (w - image.width * by) / 2, (h - image.height * by) / 2, image.width * by, image.height * by)
  }, [image, sheet, w, h, fit, paper])
  return (
    <button type="button" aria-pressed={on} aria-label={`${name}. ${link ? link.label : none}`} onClick={onClick} className={`relative flex max-h-full min-h-0 max-w-full cursor-pointer flex-col items-start gap-1.5 rounded-sm ${FOCUS}`}>
      <span className="flex-none text-[11px] text-muted">{caption}</span>
      <canvas ref={canvas} width={w} height={h} aria-hidden className={`min-h-0 max-w-full shadow-lg ${on ? 'outline-2 outline-offset-2 outline-accent' : ''}`} style={{ aspectRatio: `${w} / ${h}` }} />
      {!link && <span className="absolute inset-0 flex items-center justify-center p-4 text-center text-[12px] text-neutral-500">{none}</span>}
    </button>
  )
}
