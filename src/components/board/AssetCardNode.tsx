import { useState, type FC } from 'react'
import type { NodeProps } from '@xyflow/react'
import type { AssetDoc, AssetKind, BoardNode, CardData } from '@/types/model'
import { useI18n, type Catalog, useLocale } from '@/lib/i18n'
import { MediaPicture, mediaOf } from './MediaPicture'
import { MediaViewer, type MediaFact } from './MediaViewerLazy'
import { useStore } from '@/store/useStore'
import { useAssetBytes } from '@/lib/assets/AssetRegistry'
import { AiAssetBadge, useAssetReport, WithheldNotice } from '@/components/ai/ContentReport'
import { keptReasonOf } from '@/lib/convert/ConversionService'
import { formatBytes } from '@/lib/media'
import { KIND_ICONS } from '@/components/assetKinds'
import { ThreeDViewer } from '@/components/preview/ThreeDViewerLazy'
import { VideoConversionBadge } from '@/components/video/VideoConversionBadge'
import { retryVideoConversion } from '@/lib/video/videoUploadPipeline'
import { CardChrome } from './CardChrome'
import { MissingBytesNotice } from '@/components/preview/MissingBytesNotice'
import { importCopy } from '@/lib/i18n/importMessages'
import { boardCardCopy } from '@/lib/i18n/boardCardMessages'

interface BodyProps {
  asset: AssetDoc
  url?: string
  /** The card's own data: how a picture sits in it (36.27). */
  data?: CardData
}

const Loading = () => <div className="placeholder">{boardCardCopy[useLocale()].loading}</div>

const PdfBody: FC<BodyProps> = ({ asset, url }) =>
  url ? (
    <iframe
      src={`${url}#toolbar=0&navpanes=0`}
      title={asset.name}
      className="nodrag nowheel h-full w-full border-0 bg-white"
    />
  ) : (
    <Loading />
  )

/** An image file, as the card's display says (36.27): an SVG fitted whole, a photo filling. */
const ImageBody: FC<BodyProps> = ({ asset, url, data }) => (
  <MediaPicture
    src={url}
    alt={asset.altText || asset.name}
    media={mediaOf(data ?? { type: 'asset', color: 'gray' }, isVector(asset) ? 'vector' : 'raster')}
    caption={data?.caption}
    empty={<Loading />}
  />
)

const isVector = (asset: AssetDoc) => asset.mime === 'image/svg+xml' || asset.ext === 'svg'

const VideoBody: FC<BodyProps> = ({ asset, url }) => {
  if (!url) return <Loading />
  return (
    <div className="relative h-full w-full">
      <video
        src={url}
        controls
        poster={asset.thumbnailDataUrl}
        className="nodrag h-full w-full bg-black"
      />
      {asset.videoConversion && asset.videoConversion.status !== 'done' && (
        <div className="pointer-events-none absolute right-1.5 bottom-1.5 left-1.5 flex justify-center">
          <div className="pointer-events-auto">
            <VideoConversionBadge
              state={asset.videoConversion}
              onRetry={() => void retryVideoConversion(asset.id)}
            />
          </div>
        </div>
      )}
    </div>
  )
}

const AudioBody: FC<BodyProps> = ({ url }) => {
  const tx = boardCardCopy[useLocale()]
  const Icon = KIND_ICONS.audio
  return (
    <div className="flex h-full items-center gap-3 px-3">
      <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-panel2 text-muted">
        <Icon size={17} />
      </span>
      {url ? (
        <audio src={url} controls className="nodrag min-w-0 flex-1" />
      ) : (
        <span className="text-xs text-muted">{tx.loading}</span>
      )}
    </div>
  )
}

const Model3DBody: FC<BodyProps> = ({ asset, url }) => (
  <ThreeDViewer url={url} ext={asset.ext} asset={asset} />
)

/** Office files & generic attachments: a tile that says what it is honestly. */
const TileBody: FC<BodyProps> = ({ asset, data }) => {
  const locale = useLocale()
  const tx = boardCardCopy[locale]
  const Icon = KIND_ICONS[asset.kind]
  const kept = keptReasonOf(asset)
  const note = kept ? importCopy[locale].kept[kept] : undefined
  return (
    <div className="flex h-full items-center gap-3 px-4">
      <span className="flex h-12 w-12 flex-none items-center justify-center rounded-xl bg-panel2 text-muted">
        <Icon size={22} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12.5px] font-semibold">{data?.boardAttachment && typeof data.title === 'string' ? data.title : asset.name}</div>
        <div className="truncate text-[11px] text-muted">
          {asset.ext ? `${asset.ext.toUpperCase()} · ` : ''}
          {formatBytes(asset.size)}
        </div>
        <div className="mt-0.5 truncate text-[10.5px] text-muted" title={note}>
          {note ?? tx.doubleClickToPreview}
        </div>
      </div>
    </div>
  )
}

/** BoardCardRenderer registry: asset kind → card body. */
const cardBodyRegistry: Record<AssetKind, FC<BodyProps>> = {
  pdf: PdfBody,
  image: ImageBody,
  video: VideoBody,
  audio: AudioBody,
  model3d: Model3DBody,
  document: TileBody,
  spreadsheet: TileBody,
  presentation: TileBody,
  file: TileBody,
}

export function AssetCardNode({ data, selected }: NodeProps<BoardNode>) {
  const locale = useLocale()
  const tx = boardCardCopy[locale]
  const t = useI18n()
  const [viewing, setViewing] = useState(false)
  const asset = useStore((s) => (data.assetId ? s.assets[data.assetId] : undefined))
  const { url, missing } = useAssetBytes(asset?.id)
  const openAsset = useStore((s) => s.openAsset)
  // A reported asset is withheld on the board too (21.9). The card stays —
  // deleting it is the reviewer's decision, not a side effect of reporting.
  const { report, withheld } = useAssetReport(asset)

  if (!asset) {
    return (
      <CardChrome
        data={data}
        selected={selected}
        icon={<span />}
        title={tx.missingAsset}
        minWidth={160}
        minHeight={80}
      >
        <div className="placeholder">{tx.thisAssetWasRemoved}</div>
      </CardChrome>
    )
  }

  const Icon = KIND_ICONS[asset.kind]
  const Body = cardBodyRegistry[asset.kind]
  const picture = asset.kind === 'image'
  // Two imported filenames may name identical bytes; keep each card's own label.
  const cardName = data.boardAttachment && typeof data.title === 'string' ? data.title : asset.name
  const media = picture ? mediaOf(data, isVector(asset) ? 'vector' : 'raster') : null
  return (
    <CardChrome
      data={data}
      selected={selected}
      icon={<Icon size={13} />}
      title={cardName}
      minWidth={180}
      minHeight={90}
      frameless={!!media && !media.frame}
    >
      {withheld && report ? (
        <WithheldNotice report={report} />
      ) : (
        <div
          className="relative h-full"
          // a picture is looked at closer, in place (36.27); any other file opens its preview
          onDoubleClick={() => (picture ? setViewing(true) : openAsset(asset.id))}
          title={picture ? t.media.view(asset.name) : tx.openPreview(importCopy[locale].kind[asset.kind])}
        >
          {/* a body that draws the bytes says why they are not here (27.3.8) */}
          {missing && Body !== TileBody ? (
            <MissingBytesNotice reason={missing} />
          ) : (
            <Body asset={asset} url={url} data={data} />
          )}
          <AiAssetBadge asset={asset} className="absolute top-1 right-1 z-10" />
        </div>
      )}
      {viewing && picture ? (
        <MediaViewer
          src={url}
          title={asset.name}
          facts={assetFacts(asset, t)}
          onClose={() => setViewing(false)}
          actions={
            <button type="button" className="btn" onClick={() => openAsset(asset.id)}>
              {t.media.openIn('Lattice')}
            </button>
          }
        />
      ) : null}
    </CardChrome>
  )
}

/** What the viewer says about a file: its kind and its size on disk. */
function assetFacts(asset: AssetDoc, t: Catalog): MediaFact[] {
  const m = t.media
  return [
    { label: m.kind, value: isVector(asset) ? m.vector : m.raster(asset.ext.toUpperCase()) },
    { label: m.fileSize, value: formatBytes(asset.size) },
  ]
}
