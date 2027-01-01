import { useCollabStore } from '@/lib/collab/collabStore'
import { useMyRole, useReadOnly } from '@/lib/collab/useCollab'
import { useStore } from '@/store/useStore'
import { useI18n, useLocale } from '@/lib/i18n'
import { IcEye, IcLock, IcMessage, IcX } from '@/components/Icons'
import { collabPanelCopy } from '@/lib/i18n/collabPanelMessages'

/**
 * ReadOnlyBanner — a thin strip under the top bar whenever the effective
 * role cannot edit. Tells the user WHY the UI is read-only instead of
 * letting controls silently fail, and offers the comment path when the
 * role allows it. Also the escape hatch for the owner's "view as" preview.
 *
 * From 22.15 it carries one more case, and carries it first: the server
 * told this session, mid-edit, that its access to the project is gone. That
 * is not "you are a viewer" — the work on screen is not being saved
 * anywhere — so it gets its own sentence and its own colour rather than
 * being folded into the read-only line.
 */
export function ReadOnlyBanner() {
  const tx = collabPanelCopy[useLocale()]
  const t = useI18n()
  const readOnly = useReadOnly()
  const role = useMyRole()
  const projectId = useStore((s) => s.activeProjectId)
  const removed = useCollabStore((s) => s.accessRemoved[projectId])
  const viewAsRole = useCollabStore((s) => s.viewAsRole)
  const setViewAsRole = useCollabStore((s) => s.setViewAsRole)
  const setPanel = useCollabStore((s) => s.setPanel)

  if (removed) {
    return (
      <div
        role="status"
        aria-live="assertive"
        className="flex h-8 flex-none items-center gap-2 border-b border-[#f24822]/40 bg-[#f24822]/10 px-3 text-[11.5px]"
      >
        <IcLock size={13} className="flex-none text-danger" />
        <span className="min-w-0 truncate">
          <b>{t.realtime.accessRemoved}</b> — {t.realtime.accessRemovedBody}
        </span>
      </div>
    )
  }

  if (!readOnly) return null

  return (
    <div className="flex h-8 flex-none items-center gap-2 border-b border-[#ffa629]/30 bg-[#ffa629]/10 px-3 text-[11.5px]">
      <IcEye size={13} className="flex-none text-warn" />
      <span className="min-w-0 truncate">
        {viewAsRole ? (
          tx.previewing(t.roles[role])
        ) : (
          tx.readOnlyFor(t.roles[role], role === 'commenter')
        )}
      </span>
      <div className="flex-1" />
      {role === 'commenter' && (
        <button
          className="flex cursor-pointer items-center gap-1 text-[11px] font-medium text-accent hover:underline"
          onClick={() => setPanel('comments')}
        >
          <IcMessage size={11} /> {tx.comment}
        </button>
      )}
      {viewAsRole && (
        <button
          className="flex cursor-pointer items-center gap-1 rounded-md border border-bord px-1.5 py-0.5 text-[11px] font-medium hover:border-accent"
          onClick={() => setViewAsRole(null)}
        >
          <IcX size={10} /> {tx.exitPreview}
        </button>
      )}
    </div>
  )
}
