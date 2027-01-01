import { useMemo } from 'react'
import { editMesh } from '@/lib/studio3d/editor'
import { stats } from '@/lib/studio3d/mesh/topology'
import { useStudio, useStudioShallow } from './context'
import type { ModalInfo } from './viewport/interaction'

/**
 * The line along the bottom: what the mouse buttons and the nearest keys do
 * right now — they change with the tool, the mode and the operation in
 * progress — and what the scene holds.
 */

function Hint({ keys, label }: { keys: string; label: string }) {
  return (
    <span className="flex flex-none items-center gap-1">
      <kbd className="rounded border border-bord bg-panel2 px-1 font-sans text-[10px] text-ink">{keys}</kbd>
      <span>{label}</span>
    </span>
  )
}

export function StatusBar({ modal }: { modal: ModalInfo | null }) {
  const api = useStudio()
  const { words } = api
  const st = words.status
  const s = useStudioShallow((state) => {
    const target = editMesh(state)
    return {
      mode: state.mode,
      tool: state.tool,
      objects: state.doc.order.length,
      selected: state.selection.ids.length,
      mesh: target?.mesh ?? null,
      verts: target?.edit.selection.verts.size ?? 0,
      faces: target?.edit.selection.faces.size ?? 0,
    }
  })
  const counts = useMemo(() => (s.mesh ? stats(s.mesh) : null), [s.mesh])
  const lattice = api.navigation === 'lattice'
  const m = words.mouse
  const L = m.left
  const M = m.middle
  const R = m.right
  const drag = (button: string) => `${button} ${m.drag}`

  let hints: { keys: string; label: string }[]
  if (modal && modal.kind === 'box') {
    hints = [{ keys: drag(L), label: st.box }, { keys: 'Esc', label: st.cancel }]
  } else if (modal && modal.kind === 'circle') {
    hints = [{ keys: drag(L), label: st.circleAdd }, { keys: `⇧ ${M}`, label: st.circleTake }, { keys: `+ − ${m.wheel}`, label: st.circleSize }, { keys: `↵ ${R} Esc`, label: st.confirm }]
  } else if (modal && modal.kind === 'knife') {
    hints = [{ keys: L, label: st.knifePoint }, { keys: '↵', label: st.knifeCut }, { keys: '⌫', label: st.knifeBack }, { keys: `${R} Esc`, label: st.cancel }]
  } else if (modal && modal.kind === 'loopcut') {
    hints = [{ keys: L, label: st.confirm }, { keys: `+ − ${m.wheel}`, label: st.cuts }, { keys: `${R} Esc`, label: st.cancel }]
  } else if (modal) {
    hints = [
      { keys: `${L} ↵`, label: st.confirm },
      { keys: `${R} Esc`, label: st.cancel },
      ...(modal.kind === 'inset'
        ? [{ keys: 'D', label: st.depthKey }]
        : [
            { keys: 'X Y Z', label: st.axis },
            { keys: '⇧ X Y Z', label: st.plane },
          ]),
      { keys: '0–9', label: st.type },
      { keys: 'Ctrl', label: st.snapKey },
      { keys: '⇧', label: st.precise },
    ]
  } else {
    hints = [
      { keys: L, label: s.tool === 'cursor' ? st.cursor : st.select },
      { keys: drag(L), label: lattice && s.tool !== 'box' ? st.orbit : st.box },
      { keys: drag(M), label: lattice ? st.pan : st.orbit },
      { keys: lattice ? `Ctrl ${m.wheel}` : m.wheel, label: st.zoom },
      { keys: R, label: st.menu },
      { keys: `⇧ ${R}`, label: st.cursor },
      ...(s.mode === 'edit' ? [{ keys: `Alt ${L}`, label: st.loop }] : [{ keys: '⇧ A', label: st.add }]),
      { keys: 'F3', label: st.search },
    ]
  }

  return (
    <footer className="flex h-6 flex-none items-center gap-3 overflow-hidden border-t border-bord bg-panel px-2 text-[11px] text-muted">
      <div className="flex min-w-0 flex-1 items-center gap-3 overflow-hidden whitespace-nowrap">
        {hints.map((hint) => (
          <Hint key={`${hint.keys}-${hint.label}`} keys={hint.keys} label={hint.label} />
        ))}
      </div>
      <div className="flex flex-none items-center gap-3 tabular-nums">
        {counts ? (
          <>
            <span>{st.verts(s.verts, counts.verts)}</span>
            <span>{st.faces(s.faces, counts.faces)}</span>
            <span>{st.tris(counts.tris)}</span>
          </>
        ) : (
          <span>{st.objects(s.selected, s.objects)}</span>
        )}
      </div>
    </footer>
  )
}
