import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { NodeProps } from '@xyflow/react'
import { CARD_COLORS, type BoardNode } from '@/types/model'
import { useStore } from '@/store/useStore'
import { formatBytes, hostnameOf, isInlinePdf, toVideoEmbed } from '@/lib/media'
import { MarkdownView } from '@/components/MarkdownView'
import { useInViewport } from '@/lib/perf/useInViewport'
import { useViewerSlot } from '@/lib/perf/useViewerSlot'
import { CardChrome } from './CardChrome'
import { MediaPicture, mediaOf } from './MediaPicture'
import { MediaViewer } from './MediaViewerLazy'
import { useI18n, useLocale } from '@/lib/i18n'
import { ThreePlaceholder } from './ThreePlaceholder'
import {
  IcCube,
  IcExternal,
  IcFile,
  IcImage,
  IcLink,
  IcNote,
  IcVideo,
} from '@/components/Icons'
import { boardCardCopy } from '@/lib/i18n/boardCardMessages'

// three.js is loaded ONLY through this lazy boundary (PERF-1): the scene and
// its three.js imports live in ThreeScene.tsx, so nothing here drags three
// into the main bundle.
const ThreeScene = lazy(() => import('./ThreeScene'))

type Props = NodeProps<BoardNode>

/* ---------------- note ---------------- */

export function NoteCardNode({ data, selected }: Props) {
  const tx = boardCardCopy[useLocale()]
  const note = useStore((s) => (data.noteId ? s.notes[data.noteId] : undefined))
  const openNote = useStore((s) => s.openNote)

  return (
    <CardChrome
      data={data}
      selected={selected}
      icon={<IcNote size={13} />}
      title={note?.title ?? tx.missingNote}
      minWidth={200}
      minHeight={120}
    >
      {note ? (
        <div
          className="nowheel h-full overflow-y-auto px-3 py-2"
          onDoubleClick={() => openNote(note.id)}
          title={tx.doubleClickToOpenInEditor}
        >
          {note.content.trim() ? (
            <MarkdownView content={note.content} className="text-[12.5px]" />
          ) : (
            <div className="placeholder">{tx.emptyNoteDoubleClick}</div>
          )}
        </div>
      ) : (
        <div className="placeholder">{tx.thisNoteWasDeleted}</div>
      )}
    </CardChrome>
  )
}

/* ---------------- image ---------------- */

export function ImageCardNode({ data, selected }: Props) {
  const tx = boardCardCopy[useLocale()]
  const [viewing, setViewing] = useState(false)
  const t = useI18n()
  // an SVG by its URL is a vector: fitted whole by default, as a drawing is (36.27)
  const media = mediaOf(data, /\.svg(\?|#|$)/i.test(data.src ?? '') ? 'vector' : 'raster')
  const title = data.title || 'Image'
  return (
    <CardChrome
      data={data}
      selected={selected}
      icon={<IcImage size={13} />}
      title={title}
      minWidth={140}
      minHeight={100}
      frameless={!media.frame}
    >
      {data.src ? (
        <div className="h-full" onDoubleClick={() => setViewing(true)} title={t.media.view(title)}>
          <MediaPicture src={data.src} alt={data.caption || data.title || 'image'} media={media} caption={data.caption} />
          {viewing ? <MediaViewer src={data.src} title={title} facts={[]} onClose={() => setViewing(false)} /> : null}
        </div>
      ) : (
        <div className="placeholder">
          <IcImage size={22} />
          {tx.noImageYetSet}
        </div>
      )}
    </CardChrome>
  )
}

/* ---------------- video ---------------- */

export function VideoCardNode({ data, selected }: Props) {
  const tx = boardCardCopy[useLocale()]
  const embed = toVideoEmbed(data.url || data.src)
  // Windowing for expensive media (PERF-2): don't load an off-screen player
  // at board load; once first seen it stays mounted (no reload churn), and a
  // native <video> pauses whenever it leaves the viewport.
  const { ref, onScreen } = useInViewport<HTMLDivElement>()
  const [everOnScreen, setEverOnScreen] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (onScreen) setEverOnScreen(true)
    else videoRef.current?.pause()
  }, [onScreen])
  return (
    <CardChrome
      data={data}
      selected={selected}
      icon={<IcVideo size={13} />}
      title={data.title || tx.video}
      minWidth={220}
      minHeight={140}
    >
      <div ref={ref} className="h-full w-full">
        {embed?.kind === 'iframe' ? (
          everOnScreen ? (
            <iframe
              src={embed.src}
              className="nodrag h-full w-full"
              title={data.title || 'video'}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          ) : (
            <div className="placeholder">
              <IcVideo size={22} />
              {tx.scrollIntoViewTo}
            </div>
          )
        ) : embed?.kind === 'video' ? (
          <video
            ref={videoRef}
            src={embed.src}
            controls
            className="nodrag h-full w-full bg-black"
          />
        ) : (
          <div className="placeholder">
            <IcVideo size={22} />
            {tx.pasteAYoutubeVimeo}
          </div>
        )}
      </div>
    </CardChrome>
  )
}

/* ---------------- link ---------------- */

export function LinkCardNode({ data, selected }: Props) {
  const tx = boardCardCopy[useLocale()]
  return (
    <CardChrome
      data={data}
      selected={selected}
      icon={<IcLink size={13} />}
      title={data.title || tx.link}
      minWidth={200}
      minHeight={72}
    >
      {data.url ? (
        <a
          href={data.url}
          target="_blank"
          rel="noreferrer"
          className="nodrag flex h-full items-center gap-3 px-3 py-2 hover:bg-panel2"
        >
          <span
            className="flex h-8 w-8 flex-none items-center justify-center rounded-md text-white"
            style={{ background: CARD_COLORS[data.color] ?? CARD_COLORS.gray }}
          >
            <IcExternal size={14} />
          </span>
          <span className="min-w-0">
            <span className="block truncate font-medium">
              {data.title || hostnameOf(data.url)}
            </span>
            <span className="block truncate text-[11px] text-muted">
              {hostnameOf(data.url)}
            </span>
          </span>
        </a>
      ) : (
        <div className="placeholder">{tx.pasteAUrlIn}</div>
      )}
    </CardChrome>
  )
}

/* ---------------- file ---------------- */

export function FileCardNode({ data, selected }: Props) {
  const tx = boardCardCopy[useLocale()]
  const isPdf = data.mime === 'application/pdf' && isInlinePdf(data.src)
  return (
    <CardChrome
      data={data}
      selected={selected}
      icon={<IcFile size={13} />}
      title={data.fileName || data.title || tx.file}
      minWidth={180}
      minHeight={100}
    >
      {isPdf ? (
        <iframe
          src={data.src}
          className="nodrag nowheel h-full w-full"
          title={data.fileName || 'pdf'}
        />
      ) : (
        <div className="placeholder">
          <IcFile size={26} />
          <span className="max-w-full truncate font-medium text-ink">
            {data.fileName || tx.noFile}
          </span>
          <span className="text-[11px]">
            {data.mime || 'unknown type'}
            {data.size ? ` · ${formatBytes(data.size)}` : ''}
          </span>
        </div>
      )}
    </CardChrome>
  )
}

/* ---------------- 3D embed ---------------- */

export function ThreeDCardNode({ id, data, selected }: Props) {
  const tx = boardCardCopy[useLocale()]
  // three.js loads + animates only while the card is on-screen and within the
  // live-viewer budget; otherwise a stable placeholder holds the card size.
  const { ref, onScreen, active } = useInViewport<HTMLDivElement>()
  const hasSlot = useViewerSlot(id, onScreen)
  const mountScene = onScreen && hasSlot
  return (
    <CardChrome
      data={data}
      selected={selected}
      icon={<IcCube size={13} />}
      title={data.title || '3D embed'}
      minWidth={200}
      minHeight={160}
    >
      <div ref={ref} className="relative h-full w-full">
        {mountScene ? (
          <Suspense fallback={<ThreePlaceholder label={tx.loading3d} />}>
            <ThreeScene color={CARD_COLORS[data.color] ?? CARD_COLORS.orange} active={active} />
          </Suspense>
        ) : (
          <ThreePlaceholder
            label={tx.a3dPreview}
            hint={onScreen ? tx.pausedTooMany3d : tx.scrollIntoViewTo}
          />
        )}
        <span className="pointer-events-none absolute right-2 bottom-1.5 text-[10px] text-muted">
          drag to orbit · three.js
        </span>
      </div>
    </CardChrome>
  )
}
