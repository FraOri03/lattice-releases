import type { BoardNode, CardMedia } from '@/types/model'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { mediaOf, type PictureKind } from './MediaPicture'

/**
 * How a picture sits in its card, in the Inspector (36.27): fitted whole or
 * filling the card, over a transparent checker, white or dark, with its
 * caption and its frame shown or not. Each choice is card data, so it is
 * undone, synced and kept with the board like any other.
 */

const SEGMENT =
  'flex-1 cursor-pointer rounded px-1.5 py-1 text-[11px] focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'

export function MediaDisplaySection({ node, kind }: { node: BoardNode; kind: PictureKind }) {
  const t = useI18n()
  const m = t.media
  const updateCardData = useStore((s) => s.updateCardData)
  const media = mediaOf(node.data, kind)
  const set = (patch: CardMedia) => updateCardData(node.id, { media: { ...node.data.media, ...patch } })
  const choice = <K extends keyof CardMedia>(key: K, value: NonNullable<CardMedia[K]>, label: string) => (
    <button
      type="button"
      role="radio"
      aria-checked={media[key] === value}
      className={`${SEGMENT} ${media[key] === value ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'}`}
      onClick={() => set({ [key]: value } as CardMedia)}
    >
      {label}
    </button>
  )
  return (
    <>
      <div className="insp-h">{m.display}</div>
      <div role="radiogroup" aria-label={m.display} className="mb-2 flex gap-0.5 rounded-md bg-panel2 p-0.5">
        {choice('fit', 'contain', m.fit)}
        {choice('fit', 'cover', m.fill)}
      </div>
      <div role="radiogroup" aria-label={m.background} className="mb-2 flex gap-0.5 rounded-md bg-panel2 p-0.5">
        {choice('background', 'checker', m.checker)}
        {choice('background', 'white', m.white)}
        {choice('background', 'dark', m.dark)}
      </div>
      <label className="mb-1 flex items-center gap-2 text-[11px] text-ink">
        <input type="checkbox" checked={media.caption} onChange={(e) => set({ caption: e.currentTarget.checked })} />
        {m.showCaption}
      </label>
      {media.caption ? (
        <input
          key={`caption-${node.id}`}
          className="field mb-2"
          defaultValue={node.data.caption ?? ''}
          aria-label={t.inspector.card.caption}
          placeholder={t.inspector.card.caption}
          onBlur={(e) => updateCardData(node.id, { caption: e.target.value })}
        />
      ) : null}
      <label className="mb-2 flex items-center gap-2 text-[11px] text-ink">
        <input type="checkbox" checked={media.frame} onChange={(e) => set({ frame: e.currentTarget.checked })} />
        {m.showFrame}
      </label>
    </>
  )
}
