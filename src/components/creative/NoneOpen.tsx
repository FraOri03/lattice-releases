import { useEffect, useRef } from 'react'
import { useStore } from '@/store/useStore'
import { useI18n } from '@/lib/i18n'
import { EmptyRegion } from '@/components/onboarding/EmptyRegion'
import { IcPlus } from '@/components/Icons'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { WorkbenchBridge } from '@/lib/creative/shell/workbench'
import { summaryTabKind, type CreativeTabKind } from '@/lib/tabs/drawingKind'

/**
 * An environment with none of its documents open: how to start one, and the
 * project's others, each opening in its tab. It is what entering Trace, Forge,
 * Folio or Flux shows in a project that has none — looking at a tool makes no
 * file — and what closing the last tab leaves.
 */
export function NoneOpen({
  modeId,
  kind,
  projectId,
  bridge,
  readOnly,
  title,
  body,
  newLabel,
  commands,
  file,
}: {
  modeId: string
  kind: CreativeTabKind
  projectId: string
  bridge: WorkbenchBridge
  readOnly: boolean
  title: string
  body: string
  newLabel: string
  /** What its keys still do here; the first one is the New button's. */
  commands: Record<string, () => void>
  /** The way in for a file of the computer's, where the environment opens one. */
  file?: { label: string; onClick: () => void }
}) {
  const t = useI18n()
  const drawings = useStore((s) => s.drawings)
  const open = useStore((s) => s.openCreativeDocument)
  const live = useRef({ commands, readOnly })
  live.current = { commands, readOnly }
  const ids = Object.keys(commands).join(' ')
  // no tools, no panels and no status while none is open: sixty controls with
  // nothing to act on hid the two that start something. Its own keys still answer
  useEffect(() => {
    bridge.set({
      nothingOpen: ids.split(' '),
      status: { persistence: { state: 'none' } },
      renderPanel: () => null,
      runCommand: (id) => {
        const run = live.current.commands[id]
        if (!run) return false
        if (!live.current.readOnly) run()
        return true
      },
    })
    return () => bridge.set({})
  }, [bridge, ids])
  const list = Object.entries(drawings)
    .filter(([, d]) => d.projectId === projectId && summaryTabKind(d) === kind)
    .sort((a, b) => b[1].modifiedAt - a[1].modifiedAt)
  const onNew = Object.values(commands)[0]
  return (
    <div className="flex min-h-0 flex-1 flex-col justify-center overflow-y-auto bg-bg">
      <EmptyRegion
        kind="none"
        icon={<CreativeIcon id={`mode.${modeId}`} size={26} />}
        title={title}
        body={body}
        action={readOnly ? undefined : { label: newLabel, icon: <IcPlus size={13} aria-hidden />, onClick: onNew }}
        secondary={readOnly ? undefined : file}
      >
        {list.length > 0 && (
          <div className="mt-2 w-full max-w-sm">
            <p className="mb-1 text-[11px] font-semibold text-muted">{t.emptyState.inProject}</p>
            <ul className="overflow-hidden rounded-lg border border-bord text-left">
              {list.slice(0, 8).map(([id, d]) => (
                <li key={id} className="border-b border-bord last:border-b-0">
                  <button
                    type="button"
                    className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-[12px] hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none focus-visible:ring-inset"
                    onClick={() => open(modeId, id, kind)}
                  >
                    <CreativeIcon id={`mode.${modeId}`} size={13} />
                    <span className="min-w-0 flex-1 truncate">{d.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
      </EmptyRegion>
    </div>
  )
}
