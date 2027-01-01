import { announce } from '@/lib/a11y/announcer'
import { useI18n } from '@/lib/i18n'
import {
  availableWorkModes,
  readOnlyReason,
  WORK_MODE_HINT_KEYS,
  WORK_MODE_LABEL_KEYS,
  type WorkMode,
  type WorkModeContext,
} from '@/lib/creative/shell/workMode'
import { creativeText } from '@/lib/creative/tools/terminology'

/**
 * The work-mode cluster: Edit · Review · Present (25.9).
 *
 * It sits beside the environment switcher in the creative bar, which is where
 * the Trace prototype puts it, and it is a separate axis from the environment
 * — the same document in the same environment, in a different posture.
 *
 * ## A viewer does not get an Edit button
 *
 * `availableWorkModes` reads the ACL and returns two modes rather than three
 * for somebody with view access. Rendering Edit and disabling it would offer a
 * thing that is never going to work, and the sentence a viewer needs is not
 * "this is disabled" but "you have view access", which is what the tooltip
 * says.
 *
 * ## Switching is announced
 *
 * Entering Review takes the tools away. That is a change to what the whole
 * surface can do, and a change of that size with no announcement is a change a
 * screen-reader user discovers by finding that nothing works.
 */
export function WorkModeCluster({
  mode,
  ctx,
  onChange,
}: {
  mode: WorkMode
  ctx: WorkModeContext
  onChange: (mode: WorkMode) => void
}) {
  const t = useI18n()
  const modes = availableWorkModes(ctx)
  const reason = readOnlyReason(mode, ctx)

  return (
    <div
      className="flex rounded-lg border border-bord bg-panel2 p-0.5"
      role="group"
      aria-label={t.creative.workMode.label}
    >
      {modes.map((candidate) => {
        const label = creativeText(t, WORK_MODE_LABEL_KEYS[candidate])
        const active = candidate === mode
        return (
          <button
            key={candidate}
            type="button"
            aria-pressed={active}
            aria-label={label}
            title={
              candidate === 'edit' && reason === 'role'
                ? t.creative.workMode.readOnlyByRole
                : creativeText(t, WORK_MODE_HINT_KEYS[candidate])
            }
            onClick={() => {
              if (active) return
              onChange(candidate)
              announce(t.creative.workMode.changed(label))
            }}
            className={`flex cursor-pointer items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
              active ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'
            }`}
          >
            {/* the active mode carries a marker as well as a background, so the
                state is not a colour difference alone */}
            {active && <span aria-hidden className="h-1 w-1 rounded-full bg-accent" />}
            {label}
          </button>
        )
      })}
    </div>
  )
}

/**
 * The banner shown while the document cannot be edited, saying **which** of the
 * two reasons it is. Conflating "I chose Review" with "I only have view
 * access" would leave one of the two audiences with no way back and no
 * explanation of why.
 */
export function WorkModeBanner({
  mode,
  ctx,
  onEdit,
}: {
  mode: WorkMode
  ctx: WorkModeContext
  onEdit: () => void
}) {
  const t = useI18n()
  const reason = readOnlyReason(mode, ctx)
  if (!reason || mode === 'present') return null
  return (
    <div className="flex items-center gap-2 border-b border-bord bg-panel2 px-3 py-1 text-[11px] text-muted">
      <span>
        {reason === 'intent'
          ? t.creative.workMode.readOnlyByIntent
          : t.creative.workMode.readOnlyByRole}
      </span>
      {reason === 'intent' && (
        <button
          type="button"
          onClick={onEdit}
          className="cursor-pointer rounded px-1.5 py-0.5 font-medium text-ink underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          {t.creative.workMode.edit}
        </button>
      )}
    </div>
  )
}
