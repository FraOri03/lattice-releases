import { lazy, Suspense } from 'react'
import type { NodeProps } from '@xyflow/react'
import type { BoardNode } from '@/types/model'
import { useStore } from '@/store/useStore'
import { IcDoc } from '@/components/Icons'
import { CardChrome } from './CardChrome'
import { boardCardCopy } from '@/lib/i18n/boardCardMessages'
import { useI18n, useLocale } from '@/lib/i18n'

// the text editor is not in the first load (40.14): an expanded card waits for it
const RichTextEditor = lazy(() => import('@/components/richdoc/RichTextEditor').then((m) => ({ default: m.RichTextEditor })))

/**
 * Rich document board card.
 *  - compact:  title + snippet + metadata (double-click → workspace)
 *  - expanded: live inline editor
 * Full mode is the document workspace itself (openDoc).
 */
export function RichDocCardNode({ data, selected }: NodeProps<BoardNode>) {
  const tx = boardCardCopy[useLocale()]
  const u = useI18n().units
  const meta = useStore((s) => (data.docId ? s.docs[data.docId] : undefined))
  const openDoc = useStore((s) => s.openDoc)

  if (!meta) {
    return (
      <CardChrome
        data={data}
        selected={selected}
        icon={<IcDoc size={13} />}
        title={tx.missingDocument}
        minWidth={180}
        minHeight={90}
      >
        <div className="placeholder">{tx.thisDocumentWasDeleted}</div>
      </CardChrome>
    )
  }

  const mode = data.mode ?? 'compact'

  return (
    <CardChrome
      data={data}
      selected={selected}
      icon={<IcDoc size={13} />}
      title={meta.title}
      minWidth={220}
      minHeight={120}
    >
      {mode === 'compact' ? (
        <div
          className="flex h-full cursor-default flex-col px-3 py-2"
          onDoubleClick={() => openDoc(meta.id)}
          title={tx.doubleClickToOpenInThe}
        >
          <p className="min-h-0 flex-1 overflow-hidden text-[12px] leading-relaxed text-muted">
            {meta.snippet || tx.emptyDocumentDoubleClick}
          </p>
          <div className="flex flex-none items-center gap-2 pt-1.5 text-[10.5px] text-muted">
            <span>{u.words(meta.wordCount)}</span>
            <span>·</span>
            <span>{u.edited(new Date(meta.updatedAt).toLocaleDateString())}</span>
            {meta.sourceAssetId && (
              <>
                <span>·</span>
                <span>{u.fromDocx}</span>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="h-full min-h-0">
          <Suspense fallback={<p className="px-3 py-2 text-[12px] leading-relaxed text-muted">{meta.snippet}</p>}>
            <RichTextEditor docId={meta.id} variant="mini" />
          </Suspense>
        </div>
      )}
    </CardChrome>
  )
}
