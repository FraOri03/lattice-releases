import { useState, type ReactNode } from 'react'
import { IcChevronDown, IcX } from '@/components/Icons'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { useProductWords, type PanelId } from './words'

/** The pieces the product's panels are made of, as the owner's frames draw them (28.18). */

const FOCUS = 'focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

export const PANEL_ICON: Record<PanelId, string> = {
  product: 'product.mockup',
  surfaces: 'product.surface',
  build: 'product.mockup',
  source: 'mode.folio',
  materials: 'product.finish',
  views: 'product.camera',
  export: 'product.export',
  changes: 'product.refresh',
  transform: 'product.move',
  studio: 'product.light',
}

/** A floating card with its name on a chip. */
export function Panel({ id, onClose, children }: { id: PanelId; onClose?: () => void; children: ReactNode }) {
  const words = useProductWords()
  const [folded, setFolded] = useState(false)
  const name = words.panels[id]
  return (
    <section aria-label={name} className="flex flex-none flex-col rounded-lg border border-bord bg-panel shadow-lg">
      <header className="flex h-8 items-center gap-1 px-1.5">
        <button type="button" aria-expanded={!folded} aria-label={words.foldPanel(name)} title={words.foldPanel(name)} onClick={() => setFolded(!folded)} className={`cursor-pointer rounded p-1 text-muted hover:text-ink ${FOCUS}`}>
          <IcChevronDown size={11} className={folded ? '-rotate-90' : ''} />
        </button>
        <h3 className="flex min-w-0 items-center gap-1.5 rounded-md bg-panel2 px-2 py-1 text-[11px] font-medium text-ink">
          <CreativeIcon id={PANEL_ICON[id]} size={13} className="flex-none text-muted" />
          <span className="truncate">{name}</span>
        </h3>
        <span className="flex-1" />
        {onClose && (
          <button type="button" aria-label={words.closePanel(name)} title={words.closePanel(name)} onClick={onClose} className={`cursor-pointer rounded p-1 text-muted hover:text-ink ${FOCUS}`}>
            <IcX size={11} />
          </button>
        )}
      </header>
      {!folded && <div className="flex flex-col gap-3 px-3 pt-1.5 pb-3">{children}</div>}
    </section>
  )
}

/** Controls that change the product: where nothing may be changed they are seen, and held. */
export function Held({ on, children }: { on: boolean; children: ReactNode }) {
  return on ? (
    <fieldset disabled className="flex min-w-0 flex-col gap-3 opacity-50 [&_*]:cursor-not-allowed">
      {children}
    </fieldset>
  ) : (
    children
  )
}

/** A value that is not changed here. */
export function ReadField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="text-[10px] leading-[14px] font-medium text-muted">{label}</span>
      <p className="flex h-8 items-center truncate rounded-md border border-bord bg-bg px-2 text-[13px] text-muted">{value}</p>
    </div>
  )
}

/** An action with its icon, one to a row. */
export function RowAction({ icon, label, onClick, disabled, title }: { icon: string; label: string; onClick: () => void; disabled?: boolean; title?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={title} className={`-mx-1 flex h-8 cursor-pointer items-center gap-2.5 rounded-md px-2 text-left text-[12px] font-medium text-ink hover:bg-panel2 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}>
      <CreativeIcon id={icon} size={15} className="flex-none text-muted" />
      <span className="truncate">{label}</span>
    </button>
  )
}

export const PRIMARY = `flex h-9 cursor-pointer items-center justify-center gap-2 rounded-md border border-accent bg-panel2 px-4 text-[12px] font-semibold text-ink hover:bg-[var(--accent-soft)] disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`
export const QUIET = `flex h-9 cursor-pointer items-center gap-2 rounded-md px-3 text-[12px] font-medium text-ink hover:bg-panel2 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`
export { FOCUS }
