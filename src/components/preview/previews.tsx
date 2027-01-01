import { useRef, useState, type FC } from 'react'
import type { AssetDoc, AssetKind } from '@/types/model'
import { useAssetBytes } from '@/lib/assets/AssetRegistry'
import { downloadAsset } from '@/lib/assets/downloadAsset'
import { AiAssetBadge, useAssetReport, WithheldNotice } from '@/components/ai/ContentReport'
import { keptReasonOf } from '@/lib/convert/ConversionService'
import { ConversionError, RemoteConversionProvider } from '@/lib/convert/ConversionBackendProvider'
import { formatBytes } from '@/lib/media'
import { KIND_ICONS } from '@/components/assetKinds'
import { ActionIcon } from '@/components/ActionIcons'
import { VideoConversionBadge } from '@/components/video/VideoConversionBadge'
import { retryVideoConversion } from '@/lib/video/videoUploadPipeline'
import { ThreeDViewer } from './ThreeDViewerLazy'
import { MissingBytesNotice } from './MissingBytesNotice'
import { importCopy } from '@/lib/i18n/importMessages'
import { previewCopy } from '@/lib/i18n/previewMessages'
import { useLocale } from '@/lib/i18n'

export interface PreviewProps {
  asset: AssetDoc
  url?: string
}

const Loading = () => <div className="placeholder">{previewCopy[useLocale()].loading}</div>

export const PdfPreview: FC<PreviewProps> = ({ asset, url }) =>
  url ? (
    <iframe src={url} title={asset.name} className="h-full w-full border-0 bg-white" />
  ) : (
    <Loading />
  )

export const ImagePreview: FC<PreviewProps> = ({ asset, url }) =>
  url ? (
    <div className="flex h-full items-center justify-center overflow-auto bg-bg p-4">
      <img
        src={url}
        alt={asset.altText || asset.name}
        className="max-h-full max-w-full rounded-md object-contain shadow-lg"
      />
    </div>
  ) : (
    <Loading />
  )

export const VideoPreview: FC<PreviewProps> = ({ asset, url }) => {
  if (!url) return <Loading />
  return (
    <div className="relative flex h-full items-center justify-center bg-black">
      <video src={url} controls poster={asset.thumbnailDataUrl} className="max-h-full max-w-full" />
      {asset.videoConversion && asset.videoConversion.status !== 'done' && (
        <div className="absolute right-3 bottom-3">
          <VideoConversionBadge
            state={asset.videoConversion}
            onRetry={() => void retryVideoConversion(asset.id)}
          />
        </div>
      )}
    </div>
  )
}

export const AudioPreview: FC<PreviewProps> = ({ asset, url }) => {
  const Icon = KIND_ICONS.audio
  return (
    <div className="flex h-full flex-col items-center justify-center gap-5 p-6">
      <span className="flex h-20 w-20 items-center justify-center rounded-full bg-panel2 text-muted">
        <Icon size={34} />
      </span>
      <span className="max-w-full truncate text-sm font-semibold">{asset.name}</span>
      {url ? <audio src={url} controls className="w-full max-w-md" /> : <Loading />}
    </div>
  )
}

export const Model3DPreview: FC<PreviewProps> = ({ asset, url }) => (
  <ThreeDViewer url={url} ext={asset.ext} asset={asset} />
)

/** Files with no viewer of their own: what the file is, and why it does not open. */
export const GenericPreview: FC<PreviewProps> = ({ asset }) => {
  const locale = useLocale()
  const tx = previewCopy[locale]
  const w = importCopy[locale]
  const Icon = KIND_ICONS[asset.kind]
  const kept = keptReasonOf(asset)
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <span className="flex h-20 w-20 items-center justify-center rounded-2xl bg-panel2 text-muted">
        <Icon size={34} />
      </span>
      <span className="max-w-full truncate text-sm font-semibold">
        {asset.originalName}
      </span>
      <span className="text-xs text-muted">
        {w.kind[asset.kind]} · {asset.mime} · {formatBytes(asset.size)}
      </span>
      {kept && <p className="max-w-md text-[12px] leading-relaxed text-muted">{w.kept[kept]}</p>}
      <RemoteConvertAction asset={asset} />
      <button
        className="btn mt-2"
        title={tx.downloadTheOriginalFile}
        onClick={() => void downloadAsset(asset)}
      >
        <ActionIcon.DownloadLocal size={13} /> {tx.downloadOriginal}
      </button>
    </div>
  )
}

/**
 * Remote conversion affordance (Phase 8): only rendered when the
 * external conversion worker is configured AND can honestly handle this
 * format. Upload happens strictly after the consent dialog; progress
 * and cancellation are visible; the converted copy re-enters through
 * the normal import pipeline while the original stays untouched.
 */
function RemoteConvertAction({ asset }: { asset: AssetDoc }) {
  const locale = useLocale()
  const tx = previewCopy[locale]
  const w = importCopy[locale].remote
  const [busy, setBusy] = useState(false)
  const abortRef = useRef<AbortController | null>(null)
  const target = asset.ext === 'doc' ? 'docx' : asset.ext === 'ppt' ? 'pptx' : null
  if (!target || !RemoteConversionProvider.canConvert(asset.ext, target)) return null

  const run = async () => {
    const { confirmDialog } = await import('@/components/ui/ConfirmDialog')
    const ok = await confirmDialog({
      title: w.title(asset.originalName),
      body: w.body,
      confirmLabel: w.confirm,
      cancelLabel: w.cancel,
    })
    if (!ok) return
    setBusy(true)
    abortRef.current = new AbortController()
    const { toast } = await import('@/components/ui/Toaster')
    try {
      const { storage } = await import('@/lib/storage/StorageProvider')
      const file = await storage.getBlob(asset.id)
      if (!file) return void toast.error(w.failed, w.why.missing)
      const res = await RemoteConversionProvider.convertFile(
        {
          sourceAssetId: asset.id,
          sourceFormat: asset.ext,
          targetFormat: target,
          projectId: asset.projectId ?? '',
          file,
        },
        { uploadConsent: true, signal: abortRef.current.signal },
      )
      const { importFile } = await import('@/lib/import/ImportService')
      const converted = new File(
        [res.outputFile],
        asset.originalName.replace(/\.[^.]+$/, `.${res.outputFormat}`),
      )
      const outcome = await importFile(converted)
      const problem = outcome.kind === 'error' ? outcome.message : outcome.kind === 'asset' ? outcome.problem : undefined
      if (problem) return void toast.error(w.failed, problem)
      toast.success(
        w.done(res.conversionEngine, (res.durationMs / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })),
        res.warnings.length ? w.notes(res.warnings.join(' · ')) : undefined,
      )
    } catch (err) {
      console.error('Remote conversion failed', err)
      toast.error(w.failed, w.why[err instanceof ConversionError ? err.reason : 'failed'])
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }

  return busy ? (
    <button className="btn mt-1" onClick={() => abortRef.current?.abort()}>
      {tx.convertingClickToCancel}
    </button>
  ) : (
    <button
      className="btn mt-1"
      title={tx.uploadToTheConfigured}
      onClick={() => void run()}
    >
      {w.action(target)}
    </button>
  )
}

/** PreviewRenderer registry: asset kind → preview component. */
export const previewRegistry: Record<AssetKind, FC<PreviewProps>> = {
  pdf: PdfPreview,
  image: ImagePreview,
  video: VideoPreview,
  audio: AudioPreview,
  model3d: Model3DPreview,
  document: GenericPreview,
  spreadsheet: GenericPreview,
  presentation: GenericPreview,
  file: GenericPreview,
}

/**
 * Router: resolves the binary URL and dispatches to the right preview.
 *
 * The withholding gate for this whole surface (21.9). One place rather than
 * eight renderers each remembering: a reported asset that is still drawn by
 * the one preview nobody updated is the failure mode the report exists to
 * prevent.
 */
export function AssetPreview({ asset }: { asset: AssetDoc }) {
  const { url, missing } = useAssetBytes(asset.id)
  const { report, withheld } = useAssetReport(asset)
  const Renderer = previewRegistry[asset.kind]
  if (withheld && report) return <WithheldNotice report={report} />
  return (
    <div className="relative h-full w-full">
      {/* a preview that draws the bytes says why they are not here (27.3.8) */}
      {missing && Renderer !== GenericPreview ? (
        <MissingBytesNotice reason={missing} />
      ) : (
        <Renderer asset={asset} url={url} />
      )}
      <AiAssetBadge asset={asset} className="absolute top-2 right-2 z-10" />
    </div>
  )
}
