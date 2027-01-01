import type { AssetDoc } from '@/types/model'
import { useStore } from '@/store/useStore'
import { downloadAsset } from '@/lib/assets/downloadAsset'
import { formatBytes } from '@/lib/media'
import { KIND_ICONS } from '@/components/assetKinds'
import { IcX } from '@/components/Icons'
import { ActionIcon } from '@/components/ActionIcons'
import { AssetPreview } from './previews'
import { ViewingPeers } from '@/components/collab/EntityPresence'
import { TitleInput } from '@/components/ui/TitleInput'
import { importCopy } from '@/lib/i18n/importMessages'
import { previewCopy } from '@/lib/i18n/previewMessages'
import { useLocale } from '@/lib/i18n'

/** Full asset preview pane — takes the document editor's slot when an asset is open. */
export function AssetPreviewPane({ asset }: { asset: AssetDoc }) {
  const locale = useLocale()
  const tx = previewCopy[locale]
  const renameAsset = useStore((s) => s.renameAsset)
  const closeAsset = useStore((s) => s.closeAsset)
  const Icon = KIND_ICONS[asset.kind]

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col border-r border-bord bg-panel">
      <div className="flex flex-none items-center gap-2 border-b border-bord px-4 py-2">
        <Icon size={15} className="flex-none text-muted" />
        <TitleInput
          className="min-h-6 min-w-0 flex-1 bg-transparent text-[15px] font-bold outline-none"
          value={asset.name}
          fallback={asset.originalName || tx.untitledAsset}
          onSave={(name) => renameAsset(asset.id, name)}
          aria-label={tx.fileName}
        />
        <ViewingPeers entityId={asset.id} />
        <span className="flex-none text-[11px] text-muted">
          {importCopy[locale].kind[asset.kind]} · {formatBytes(asset.size)}
        </span>
        <button
          className="icon-btn"
          title={tx.downloadOriginalFile}
          aria-label={tx.downloadOriginalFile}
          onClick={() => void downloadAsset(asset)}
        >
          <ActionIcon.DownloadLocal size={14} />
        </button>
        <button className="icon-btn" title={tx.closePreview} aria-label={tx.closePreview} onClick={closeAsset}>
          <IcX size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1">
        <AssetPreview asset={asset} />
      </div>
    </section>
  )
}
