import { useEffect, useReducer, useRef } from 'react'
import { useTimeAgo } from '@/lib/i18n'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { creativeVersions } from '@/lib/creative/services/versions'
import { toast } from '@/components/ui/Toaster'
import { useStudio, useStudioState } from './context'
import { Dialog } from './Dialogs'

/**
 * The scene's revisions (28.16.4): the version history's list for this scene,
 * a revision taken now, and a restore — which the service begins by keeping
 * the current scene as a revision of its own, and which lands in the studio as
 * one step Ctrl+Z takes back.
 */
export function RevisionsDialog({ title, onClose }: { title: string; onClose(): void }) {
  const api = useStudio()
  const { words } = api
  const readOnly = useStudioState((s) => s.readOnly)
  const ago = useTimeAgo()
  const channel = creativeVersions()
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  const save = useRef<HTMLButtonElement>(null)
  useEffect(() => channel?.subscribe(refresh), [channel])
  const entries = channel ? channel.list(api.projectId, api.sceneId) : []
  const canSave = !!channel && !readOnly && channel.canSave(api.projectId)
  const canRestore = !!channel && !readOnly && channel.canRestore(api.projectId)
  return (
    <Dialog label={words.revisions.title} onClose={onClose} initial={save}>
      <div className="flex items-center justify-between gap-2 border-b border-bord px-3 py-2">
        <h2 className="min-w-0 truncate text-sm font-medium">{words.revisions.heading(title)}</h2>
        <button type="button" className="icon-btn" aria-label={words.assets.close} onClick={onClose}>
          <CreativeIcon id="studio3d.close" size={13} />
        </button>
      </div>
      <div className="space-y-2 p-3">
        {!channel && <p className="text-xs text-muted">{words.revisions.unavailable}</p>}
        <button
          ref={save}
          type="button"
          className="btn w-full"
          disabled={!canSave}
          onClick={() => {
            void channel?.save(api.projectId, api.sceneId, words.revisions.manualLabel).then((entry) => {
              if (entry) toast.success(words.revisions.saved)
              else toast.error(words.revisions.failed)
            })
          }}
        >
          {words.revisions.saveNow}
        </button>
        <ul className="max-h-72 overflow-auto rounded-md border border-bord" aria-label={words.revisions.list}>
          {!entries.length && <li className="px-3 py-3 text-xs text-muted">{words.revisions.none}</li>}
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-center gap-2 border-b border-bord px-3 py-2 text-xs last:border-b-0">
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{words.revisions.label(entry.label)}</span>
                <span className="block truncate text-[11px] text-muted">
                  {ago(entry.createdAt)}
                  {entry.createdByName ? ` · ${entry.createdByName}` : ''}
                  {entry.changeSummary ? ` · ${entry.changeSummary}` : ''}
                </span>
              </span>
              <button
                type="button"
                className="btn h-7 flex-none px-2"
                disabled={!canRestore}
                aria-label={words.revisions.restoreNamed(words.revisions.label(entry.label))}
                onClick={() => {
                  void channel?.restore(entry).then((ok) => {
                    if (ok) {
                      toast.success(words.revisions.restored)
                      onClose()
                    } else toast.error(words.revisions.failed)
                  })
                }}
              >
                {words.revisions.restore}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  )
}
