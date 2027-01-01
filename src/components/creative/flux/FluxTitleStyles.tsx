import { useCallback, useId, useState, useSyncExternalStore } from 'react'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { setGraphic } from '@/lib/creative/modes/flux/editor/motion'
import { giveStyle, leavesOut, shareStyle, styleState } from '@/lib/creative/modes/flux/editor/titleStyles'
import type { TextGraphic } from '@/lib/creative/modes/flux/model/look'
import { projectTypeStyles, type StyleKind } from '@/lib/creative/services/projectTypeStyles'
import { newObjectId } from '@/lib/creative/object/node'
import { Action, FOCUS, Note, Section, Select } from './fluxFields'
import { useFluxText } from './useFlux'

/** The project's type styles, on the titles selected (30.10): the ones Trace, Forge and Folio set theirs in. */
export function FluxTitleStyles({ editor, ids, all, off }: { editor: FluxEditor; ids: readonly string[]; all: readonly TextGraphic[]; off: boolean }) {
  const w = useFluxText().titles.styles
  const { projectId } = editor
  const styles = useSyncExternalStore(
    useCallback((fn: () => void) => projectTypeStyles.subscribe(projectId, fn), [projectId]),
    () => projectTypeStyles.get(projectId),
  )
  const [naming, setNaming] = useState<string | null>(null)
  const field = useId()
  const [g] = all
  const alike = all.every((x) => x.style?.id === g.style?.id && x.style?.kind === g.style?.kind)
  const state = alike ? styleState(g, styles) : 'none'
  const value = alike && g.style ? `${g.style.kind}:${g.style.id}` : '-'
  const options = [{ value: '-', label: w.none }, ...styles.paragraph.map((s) => ({ value: `paragraph:${s.id}`, label: s.name })), ...styles.character.map((s) => ({ value: `character:${s.id}`, label: `${s.name} · ${w.character}` }))]
  if (state === 'gone') options.push({ value, label: w.gone })
  const give = (v: string) => {
    if (v === '-') return void setGraphic(editor, { style: undefined }, ids)
    const at = v.indexOf(':')
    void giveStyle(editor, v.slice(0, at) as StyleKind, v.slice(at + 1), ids)
  }
  const share = () => {
    const name = naming?.trim()
    setNaming(null)
    if (!name) return
    const id = newObjectId()
    shareStyle(editor, g, name, id)
    setGraphic(editor, { style: { kind: 'paragraph', id } }, ids)
  }
  return (
    <Section title={w.title}>
      <Select label={w.style} value={value} options={options} disabled={off} onChange={give} />
      {state === 'different' && (
        <div className="flex items-center justify-between gap-2">
          <Note>{w.differs}</Note>
          <Action label={w.update} disabled={off} onClick={() => give(value)} />
        </div>
      )}
      {g.style?.kind === 'paragraph' && state !== 'gone' && leavesOut(styles, g.style.id) && <Note>{w.leaves}</Note>}
      {naming === null ? (
        all.length === 1 && <Action icon="flux.add" label={w.share} disabled={off} onClick={() => setNaming('')} />
      ) : (
        <form
          className="flex items-end gap-1"
          onSubmit={(e) => {
            e.preventDefault()
            share()
          }}
        >
          <span className="min-w-0 flex-1">
            <label htmlFor={field} className="mb-1 block text-[11px] text-muted">
              {w.name}
            </label>
            <input id={field} autoFocus maxLength={80} value={naming} onChange={(e) => setNaming(e.currentTarget.value)} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setNaming(null))} className={`h-7 w-full rounded-md border border-bord bg-panel2 px-2 text-[11px] text-ink ${FOCUS}`} />
          </span>
          <Action label={w.keep} disabled={!naming.trim()} onClick={share} />
        </form>
      )}
    </Section>
  )
}
