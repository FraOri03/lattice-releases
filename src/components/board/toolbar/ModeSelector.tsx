import type { ReactElement } from 'react'
import { IcLatticeAi } from '@/components/IconsWorkbench'
import { IcSuiteFlux } from '@/components/IconsSuite'
import { IcBoardModeBoard } from '@/components/lattice-glyphs/board'
import { IcDocumentModeDocument } from '@/components/lattice-glyphs/document'
import { TOOLBAR_CONTROL_ATTR } from '@/components/ui/toolbar'
import type { ToolbarMode } from '@/lib/board/toolbarMode'

type Icon = (p: { size?: number }) => ReactElement

/** The board's modes, and Motion, which is Flux's bar's (`FluxToolbar`). */
export type BarMode = ToolbarMode | 'motion'

const ICON: Record<BarMode, Icon> = {
  board: IcBoardModeBoard,
  document: IcDocumentModeDocument,
  ai: IcLatticeAi,
  motion: IcSuiteFlux,
}

/**
 * What each mode is drawn in when it is the one in force: the mode's own colour
 * on the bar's ground — the tokens the frames name for them (`--tool-active`,
 * `--kind-present`, `--kind-sheet`, `--group-pink`), each of which clears 3:1
 * against the panel in every palette (`toolbarModeColors.test.ts`).
 */
export const MODE_INK: Record<BarMode, string> = {
  board: 'var(--tool-active)',
  document: 'var(--kind-present)',
  ai: 'var(--kind-sheet)',
  motion: 'var(--group-pink)',
}

/**
 * The selector at the end of the bar (the frames' "Modes"): 28 px
 * buttons in a `--panel2` well, the one in force raised onto the panel with a
 * border and its glyph in the mode's colour. It is a group of pressed buttons
 * inside the toolbar, so it is part of the bar's one tab stop and its arrow
 * keys, like every other control on it.
 */
export function ModeSelector<M extends BarMode>({
  modes,
  mode,
  label,
  names,
  onChange,
}: {
  modes: readonly M[]
  mode: M
  label: string
  names: Record<M, string>
  onChange: (mode: M) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-none items-center gap-0.5 rounded-md bg-panel2 p-0.5">
      {modes.map((m) => {
        const Glyph: Icon = ICON[m]
        const on = m === mode
        return (
          <button
            key={m}
            type="button"
            {...{ [TOOLBAR_CONTROL_ATTR]: '' }}
            aria-pressed={on}
            aria-label={names[m]}
            title={names[m]}
            data-mode={m}
            onClick={() => onChange(m)}
            style={on ? { color: MODE_INK[m] } : undefined}
            className={`flex size-7 flex-none cursor-pointer items-center justify-center rounded-md border transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
              on ? 'border-bord bg-panel' : 'border-transparent text-muted hover:text-ink'
            }`}
          >
            <Glyph size={16} />
          </button>
        )
      })}
    </div>
  )
}
