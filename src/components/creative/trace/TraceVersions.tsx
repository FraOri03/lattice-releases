import { memo, useEffect, useState } from 'react'
import { useTimeAgo } from '@/lib/i18n'
import { confirmDialog } from '@/components/ui/ConfirmDialog'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { AUTO_VERSION_LABEL, BEFORE_RESTORE_LABEL } from '@/lib/creative/services/versions'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { VersionEntry } from '@/types/collab'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

/**
 * A drawing's versions (26.13), under its undo history: restore points with
 * a picture, not a list of timestamps. Each says what it is — saved by name,
 * kept as you worked, kept before a restore — who took it and when, what
 * changed since the one before (added, removed, changed objects), and shows
 * the drawing as it was. Restoring asks first, keeps the drawing as it is now
 * as a version, and is one step the person can undo; everyone in the drawing
 * sees it.
 *
 * As the v3 frame draws it (37.7): under a rule, VERSIONS with *Save a version*
 * at its right, and with none yet a dashed card that says how one comes to be.
 * Each version is a card of its own.
 */

const BUTTON =
  'flex h-7 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-bord bg-panel px-2.5 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-default disabled:opacity-40'
/** Save a version: the frame's framed button, its words in ink beside a plus. */
const SAVE = BUTTON.replace('bg-panel', 'bg-panel2').replace('text-muted', 'font-semibold text-ink')

export const TraceVersions = memo(function TraceVersions({ editor }: { editor: TraceEditor }) {
  usePanelVersion(editor)
  const { tt } = useTraceText()
  const v = tt.versions
  const ago = useTimeAgo()
  const service = editor.versionService
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [previews, setPreviews] = useState<Record<string, string | null>>({})
  const entries = editor.versions
  useEffect(() => {
    if (!service) return
    let cancelled = false
    for (const e of entries) {
      if (e.id in previews) continue
      void service.preview(e).then((p) => {
        if (!cancelled) setPreviews((prev) => ({ ...prev, [e.id]: p }))
      })
    }
    return () => {
      cancelled = true
    }
  }, [entries, previews, service])
  if (!service) return null
  const labelOf = (e: VersionEntry) => (e.label === AUTO_VERSION_LABEL ? v.auto : e.label === BEFORE_RESTORE_LABEL ? v.beforeRestore : e.label)
  const save = async () => {
    setBusy(true)
    try {
      await editor.saveVersion(name)
      setName('')
      setNaming(false)
    } finally {
      setBusy(false)
    }
  }
  const restore = async (e: VersionEntry) => {
    const label = labelOf(e)
    if (!(await confirmDialog({ title: v.restore, body: v.restoreConfirm(label), confirmLabel: v.confirm }))) return
    setBusy(true)
    try {
      await editor.restoreEntry(e)
    } finally {
      setBusy(false)
    }
  }
  const canSave = service.canSave(editor.projectId)
  const canRestore = service.canRestore(editor.projectId)
  return (
    <section className="mt-3 flex flex-col gap-2.5 border-t border-bord pt-3 text-[11px]" aria-label={v.title}>
      <div className="flex items-center gap-2">
        <h3 className="flex-1 text-[10px] font-semibold tracking-wide text-muted uppercase">{v.title}</h3>
        {canSave && !naming && (
          <button type="button" className={SAVE} onClick={() => setNaming(true)} disabled={busy}>
            <CreativeIcon id="ui.add" size={14} />
            {v.save}
          </button>
        )}
      </div>
      {naming && (
        <div className="flex items-center gap-1.5">
          <input
            autoFocus
            className="field h-7 min-w-0 flex-1 rounded-lg px-2 text-[11px]"
            aria-label={v.name}
            placeholder={v.defaultName}
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void save()
              if (e.key === 'Escape') setNaming(false)
            }}
          />
          <button type="button" className={SAVE} onClick={() => void save()} disabled={busy}>
            {busy ? v.saving : v.saveNow}
          </button>
        </div>
      )}
      {!entries.length && (
        <div className="flex flex-col gap-2 rounded-[10px] border border-dashed border-bord bg-panel2 p-3">
          <p className="flex items-center gap-2 text-[12px] leading-4 font-semibold text-ink">
            <span aria-hidden className="flex size-5 flex-none items-center justify-center rounded-full bg-bord text-muted">
              <CreativeIcon id="ui.clock" size={12} />
            </span>
            {v.noneTitle}
          </p>
          <p className="leading-[15px] text-muted">{v.none}</p>
        </div>
      )}
      <ol className="flex flex-col gap-2">
        {entries.map((e) => {
          const label = labelOf(e)
          const preview = previews[e.id]
          return (
            <li key={e.id} className="flex gap-2 rounded-[10px] border border-bord bg-panel2 p-2">
              <div className="flex h-12 w-18 flex-none items-center justify-center overflow-hidden rounded border border-bord bg-white">
                {preview ? <img src={preview} alt={v.preview(label)} className="max-h-full max-w-full" /> : null}
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate font-medium text-ink" title={label}>
                  {label}
                </span>
                <span className="text-[10px] text-muted">{v.by(e.createdByName, ago(e.createdAt))}</span>
                {e.changeSummary && <span className="text-[10px] text-muted">{e.changeSummary}</span>}
                {e.deviceOnly && <span className="text-[10px] text-muted">{v.deviceOnly}</span>}
                {canRestore && (
                  <button type="button" className={`${BUTTON} mt-1 self-start`} onClick={() => void restore(e)} disabled={busy}>
                    {v.restore}
                  </button>
                )}
              </div>
            </li>
          )
        })}
      </ol>
    </section>
  )
})
