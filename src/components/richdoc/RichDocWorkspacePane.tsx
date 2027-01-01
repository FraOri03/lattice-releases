import type { RichDocMeta } from '@/types/model'
import { useStore } from '@/store/useStore'
import { useCollabStore } from '@/lib/collab/collabStore'
import { useOpenCommentCount, usePeers, useReadOnly } from '@/lib/collab/useCollab'
import { IcDoc, IcHistory, IcMessage, IcX } from '@/components/Icons'
import { TitleInput } from '@/components/ui/TitleInput'
import { RichTextEditor } from './RichTextEditor'
import { PageSetupMenu } from './PageSetupMenu'
import { documentBarCopy } from '@/lib/i18n/documentBarMessages'
import { useI18n, useLocale } from '@/lib/i18n'

/**
 * Center pane of the document workspace: title bar + full editor.
 * Phase 7: shows who else is editing this document, plus direct access
 * to its comments and version history.
 */
export function RichDocWorkspacePane({ doc }: { doc: RichDocMeta }) {
  const tx = documentBarCopy[useLocale()]
  const { units, untitled } = useI18n()
  const updateDocMeta = useStore((s) => s.updateDocMeta)
  const closeDoc = useStore((s) => s.closeDoc)
  const setPanel = useCollabStore((s) => s.setPanel)
  const readOnly = useReadOnly()
  const commentCount = useOpenCommentCount(doc.id)
  const peers = usePeers()
  const editingPeer = peers.find((p) => p.editing?.kind === 'doc' && p.editing.id === doc.id)

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col border-r border-bord bg-panel">
      <div className="flex flex-none items-center gap-2 border-b border-bord px-4 py-2">
        <IcDoc size={15} className="flex-none text-muted" />
        <TitleInput
          className="min-h-6 min-w-0 flex-1 bg-transparent text-[15px] font-bold outline-none"
          value={doc.title}
          fallback={untitled.doc}
          created={{ id: doc.id, at: doc.createdAt }}
          disabled={readOnly}
          onSave={(title) => updateDocMeta(doc.id, { title })}
          aria-label={tx.documentTitle}
        />
        {editingPeer && (
          <span
            className="flex flex-none items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium"
            style={{ borderColor: editingPeer.color, color: editingPeer.color }}
          >
            <span className="h-1.5 w-1.5 animate-pulse rounded-full" style={{ background: editingPeer.color }} />
            {tx.isEditing(editingPeer.name)}
          </span>
        )}
        <span className="flex-none text-[11px] text-muted">
          {units.words(doc.wordCount)}
        </span>
        <PageSetupMenu doc={doc} disabled={readOnly} />
        <button
          className="icon-btn relative"
          title={tx.commentsOnThisDocument}
          aria-label={tx.comments(commentCount)}
          onClick={() => setPanel('comments')}
        >
          <IcMessage size={14} />
          {commentCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-[var(--active-fill)] px-0.5 text-[8.5px] font-bold text-[var(--on-active-fill)]">
              {commentCount}
            </span>
          )}
        </button>
        <button
          className="icon-btn"
          title={tx.versionHistory}
          aria-label={tx.versionHistory}
          onClick={() => setPanel('versions')}
        >
          <IcHistory size={14} />
        </button>
        <button className="icon-btn" title={tx.closeDocument} aria-label={tx.closeDocument} onClick={closeDoc}>
          <IcX size={14} />
        </button>
      </div>
      <div className="min-h-0 flex-1">
        <RichTextEditor docId={doc.id} variant="full" />
      </div>
    </section>
  )
}
