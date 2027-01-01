import { NodeViewWrapper, type NodeViewProps } from '@tiptap/react'
import { useStore } from '@/store/useStore'
import { useAssetBytes } from '@/lib/assets/AssetRegistry'
import { AiAssetBadge, useAssetReport, WithheldNotice } from '@/components/ai/ContentReport'
import { formatBytes } from '@/lib/media'
import { KIND_ICONS } from '@/components/assetKinds'
import { ThreeDViewer } from '@/components/preview/ThreeDViewerLazy'
import { MissingBytesNotice } from '@/components/preview/MissingBytesNotice'
import { IcExternal, IcX } from '@/components/Icons'
import { documentCopy } from '@/lib/i18n/documentMessages'
import { useLocale } from '@/lib/i18n'
import { importCopy } from '@/lib/i18n/importMessages'

/**
 * React NodeView for the assetEmbed node: any vault asset rendered
 * inline in a rich document. The slim header doubles as the block's
 * drag handle.
 */
export function AssetEmbedBlock({ node, selected, deleteNode }: NodeViewProps) {
  const locale = useLocale()
  const tx = documentCopy[locale]
  const assetId = String(node.attrs.assetId ?? '')
  const asset = useStore((s) => s.assets[assetId])
  const openAsset = useStore((s) => s.openAsset)
  const { url, missing } = useAssetBytes(asset?.id)
  const { report, withheld } = useAssetReport(asset)

  if (!asset) {
    return (
      <NodeViewWrapper className="asset-embed-block is-missing">
        <div className="embed-header" data-drag-handle>
          <span className="embed-title">{tx.missingAsset}</span>
          <button className="icon-btn h-6 w-6" onClick={deleteNode} title={tx.removeEmbed}>
            <IcX size={11} />
          </button>
        </div>
        <div className="placeholder">{tx.thisAssetWasRemoved}</div>
      </NodeViewWrapper>
    )
  }

  const Icon = KIND_ICONS[asset.kind]

  let body: React.ReactNode
  if (withheld && report) {
    // Withheld inside a document too (21.9). The block stays so the writer
    // can see something was removed from under them rather than finding a
    // paragraph that no longer makes sense.
    return (
      <NodeViewWrapper className={`asset-embed-block ${selected ? 'is-selected' : ''}`}>
        <div className="embed-header" data-drag-handle>
          <Icon size={12} />
          <span className="embed-title">{asset.name}</span>
          <button className="icon-btn h-6 w-6" onClick={deleteNode} title={tx.removeEmbed}>
            <IcX size={11} />
          </button>
        </div>
        <WithheldNotice report={report} />
      </NodeViewWrapper>
    )
  }
  // Why the bytes are not here, for the kinds that draw them (27.3.8).
  const lacking = missing ? <MissingBytesNotice reason={missing} /> : null
  switch (asset.kind) {
    case 'image':
      body = url ? (
        <img
          src={url}
          alt={asset.altText || asset.name}
          className="w-full rounded-b-lg"
          draggable={false}
        />
      ) : lacking
      break
    case 'pdf':
      body = url ? (
        <iframe src={url} title={asset.name} className="h-96 w-full border-0 bg-white" />
      ) : lacking
      break
    case 'video':
      body = url ? <video src={url} controls className="w-full bg-black" /> : lacking
      break
    case 'audio':
      body = url ? <audio src={url} controls className="w-full p-2" /> : lacking
      break
    case 'model3d':
      body = lacking ?? (
        <div className="h-72 w-full">
          <ThreeDViewer url={url} ext={asset.ext} asset={asset} />
        </div>
      )
      break
    default:
      body = (
        <div className="flex items-center gap-3 px-3 py-2.5 text-xs text-muted">
          <Icon size={16} />
          <span className="min-w-0 flex-1 truncate">
            {importCopy[locale].kind[asset.kind]} · {formatBytes(asset.size)}
          </span>
        </div>
      )
  }

  return (
    <NodeViewWrapper
      className={`asset-embed-block ${selected ? 'is-selected' : ''}`}
    >
      <div className="embed-header" data-drag-handle title={tx.dragToMoveThis}>
        <Icon size={12} />
        <span className="embed-title">{asset.name}</span>
        <button
          className="icon-btn h-6 w-6"
          onClick={() => openAsset(asset.id)}
          title={tx.openInPreview}
        >
          <IcExternal size={11} />
        </button>
        <button className="icon-btn h-6 w-6" onClick={deleteNode} title={tx.removeEmbed}>
          <IcX size={11} />
        </button>
      </div>
      <div className="relative">
        {body}
        <AiAssetBadge asset={asset} className="absolute top-1.5 right-1.5 z-10" />
      </div>
    </NodeViewWrapper>
  )
}
