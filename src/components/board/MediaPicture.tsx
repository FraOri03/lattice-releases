import type { ReactNode } from 'react'
import type { CardData, CardMedia } from '@/types/model'

/**
 * A picture in a Board card (36.27) — an image, an SVG, an artboard — sitting
 * as the card says: fitted whole or filling the card, over a transparent
 * checker, white or dark, its caption under it or not. A vector fits by
 * default and a photo fills, as they did; the checker shows what is
 * transparent in either.
 */

export type PictureKind = 'vector' | 'raster'

export function mediaOf(data: CardData, kind: PictureKind): Required<CardMedia> {
  const m = data.media ?? {}
  return {
    fit: m.fit ?? (kind === 'vector' ? 'contain' : 'cover'),
    background: m.background ?? 'checker',
    caption: m.caption ?? !!data.caption,
    frame: m.frame ?? true,
  }
}

const BACKGROUND: Record<Required<CardMedia>['background'], string> = {
  checker: 'media-checker',
  white: 'bg-white',
  dark: 'bg-[#1b1b1f]',
}

export function MediaPicture({
  src,
  alt,
  media,
  caption,
  empty,
}: {
  src: string | null | undefined
  alt: string
  media: Required<CardMedia>
  caption?: string
  /** What the card says when there is no picture to show yet. */
  empty?: ReactNode
}) {
  return (
    <div className="flex h-full flex-col">
      <div className={`relative min-h-0 flex-1 overflow-hidden ${BACKGROUND[media.background]}`} data-media-fit={media.fit} data-media-background={media.background}>
        {src ? (
          <img src={src} alt={alt} draggable={false} className={`h-full w-full ${media.fit === 'contain' ? 'object-contain' : 'object-cover'}`} />
        ) : (
          (empty ?? null)
        )}
      </div>
      {media.caption && caption ? <div className="card-caption">{caption}</div> : null}
    </div>
  )
}
