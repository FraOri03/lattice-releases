import { useId, useState, type ReactNode } from 'react'
import { useAiSettingsCopy } from '@/lib/i18n/aiSettingsMessages'
import { IcCommonChevronDown } from '@/components/lattice-glyphs/common'
import { IcPanelsInformation } from '@/components/lattice-glyphs/panels'

/**
 * The cards of Settings → AI, as the owner's frame draws them: a title, and at
 * its end two 24 px controls — *show or hide the information* and *collapse or
 * expand the entry*.
 *
 * What a card explains about itself is not printed under its title any more.
 * It is the card's **description**, and it is there when the information
 * control is on. Everything the sections used to say in full — where a key
 * lives, what a limit is not, what an estimate assumes — is still said, one
 * control away from the thing it is about, instead of as a block of prose a
 * returning user scrolls past every time.
 */

/** The two controls at the end of a card's or a row's header. */
export function DisclosureControls({
  infoOpen,
  onInfo,
  infoControls,
  open,
  onFold,
  foldControls,
}: {
  /** Omit when there is nothing to show: a control that does nothing is not drawn. */
  infoOpen?: boolean
  onInfo?: () => void
  infoControls?: string
  open: boolean
  onFold: () => void
  foldControls?: string
}) {
  const copy = useAiSettingsCopy()
  const button =
    'flex size-6 flex-none cursor-pointer items-center justify-center rounded-md text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'
  return (
    <span className="flex flex-none items-center">
      {onInfo && (
        <button
          type="button"
          className={button}
          aria-label={copy.cardInfoToggle}
          aria-expanded={!!infoOpen}
          aria-controls={infoControls}
          onClick={onInfo}
        >
          <IcPanelsInformation size={16} aria-hidden />
        </button>
      )}
      <button
        type="button"
        className={button}
        aria-label={copy.cardFoldToggle}
        aria-expanded={open}
        aria-controls={foldControls}
        onClick={onFold}
      >
        <IcCommonChevronDown size={16} aria-hidden className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
    </span>
  )
}

const SURFACE = 'ai-card mb-3 rounded-xl border border-bord bg-panel p-4'

/** A card with a title and nothing to fold: what the frame calls "Azioni". */
export function AiPlainCard({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className={SURFACE} aria-label={title}>
      <h3 className="text-[13px] leading-[19.5px] font-semibold">{title}</h3>
      <div className="mt-3">{children}</div>
    </section>
  )
}

export function AiCard({
  title,
  description,
  children,
}: {
  title: string
  /** Shown under the title when the information control is on. */
  description?: ReactNode
  /** The card's own content; absent when the description is all there is. */
  children?: ReactNode
}) {
  const id = useId()
  const [info, setInfo] = useState(false)
  const [open, setOpen] = useState(true)
  const infoId = `${id}-info`
  const bodyId = `${id}-body`

  return (
    <section className={SURFACE} aria-label={title}>
      <div className="flex min-h-7 items-center justify-between gap-2">
        <h3 className="min-w-0 text-[13px] leading-[19.5px] font-semibold">{title}</h3>
        <DisclosureControls
          infoOpen={info}
          onInfo={
            description
              ? () => {
                  // asking for the information on a folded card unfolds it:
                  // the answer would otherwise be there and invisible
                  setInfo(!info || !open)
                  setOpen(true)
                }
              : undefined
          }
          infoControls={infoId}
          open={open}
          onFold={() => setOpen(!open)}
          foldControls={bodyId}
        />
      </div>
      {open && info && description && (
        <div id={infoId} className="flex flex-col gap-3 py-2">
          {description}
        </div>
      )}
      {open && children !== undefined && (
        <div id={bodyId} className="mt-3">
          {children}
        </div>
      )}
    </section>
  )
}
