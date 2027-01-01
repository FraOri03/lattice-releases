import { useMemo, useRef, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import { creativeDocuments } from '@/lib/creative/core/persistence'
import type { StyleConflict } from '@/lib/creative/services/styleMerge'
import { styleWouldLoop } from '@/lib/creative/services/typeStyles'
import { FOLIO_COMMANDS, runFolioCommand } from '@/lib/creative/modes/folio/editor/commands'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { applyStyle, breakStyle, clearOverrides, createStyle, currentStyle, deleteStyle, editStyle, importStyles, redefineStyle, STYLE_KINDS, stylesOf, TABLE_STYLE_KINDS, styleOverrides, usesOfStyle, type FolioStyle, type FolioStyleKind } from '@/lib/creative/modes/folio/editor/styles'
import { loadFolio } from '@/lib/creative/modes/folio/model/serialize'
import type { FolioPayload } from '@/lib/creative/modes/folio/model/types'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { useTypeText } from '../type/TypePanels'
import { Action, Note, optionsOf, Pair, Panel, Primary, Section, Select, Words } from './folioFields'
import { useFolio, useFolioText } from './useFolioText'

const found = (name: string, query: string) => {
  const q = query.trim().toLocaleLowerCase()
  return !q || q.split(/\s+/).every((w) => name.toLocaleLowerCase().includes(w))
}

function useAttributeName(): (key: string) => string {
  const type = useTypeText() as unknown as Record<string, unknown> & { compose: Record<string, unknown> }
  const { looks } = useFolioText()
  return (key) => looks.attributes[key] ?? [type[key], type.compose[key]].find((v): v is string => typeof v === 'string') ?? key
}

/** The publication's styles: found, applied, changed, and what was done by hand over them (29.6). */
export function FolioStylesPanel({ editor, readOnly, kinds = STYLE_KINDS }: { editor: FolioEditor; readOnly: boolean; kinds?: readonly FolioStyleKind[] }) {
  useFolio(editor)
  const t = useFolioText().looks
  const name = useAttributeName()
  const p = editor.payload!
  const [kind, setKind] = useState<FolioStyleKind>(kinds !== STYLE_KINDS ? kinds[0] : editor.textEdit ? 'paragraph' : 'object')
  const [query, setQuery] = useState('')
  const [into, setInto] = useState('')
  const list = stylesOf(p, kind)
  const current = currentStyle(editor, kind)
  const style = list.find((s) => s.id === current)
  const changed = style || kind !== 'object' ? styleOverrides(editor, kind) : []
  const shown = list.filter((s) => found(`${s.group ?? ''} ${s.name}`, query))
  const groups = [...new Set(shown.map((s) => s.group ?? ''))].sort((a, b) => a.localeCompare(b))
  const uses = style ? usesOfStyle(p, kind, style.id) : 0
  const others = (none: string) => [{ value: '', label: none }, ...list.filter((s) => s.id !== style?.id).map((s) => ({ value: s.id, label: s.name }))]
  const option = (id: string | null, label: string) => {
    const on = current === id
    return (
      <li key={id ?? ''} role="presentation">
        <button type="button" role="option" aria-selected={on} disabled={readOnly || current === undefined} onClick={() => void applyStyle(editor, kind, id)} className={`flex h-7 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed ${on ? 'bg-panel2 text-ink' : 'text-muted hover:text-ink'}`}>
          <span aria-hidden className="w-2.5 flex-none">
            {on && <CreativeIcon id="ui.check" size={10} />}
          </span>
          <span className="truncate">{label}</span>
          {on && changed.length > 0 && (
            <span title={t.changed} aria-label={t.changed} role="img">
              +
            </span>
          )}
        </button>
      </li>
    )
  }
  return (
    <Panel>
      <Select label={t.kind} value={kind} options={kinds.map((value) => ({ value, label: t.kinds[value] }))} onChange={setKind} />
      <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t.search} aria-label={t.search} className="field h-7 w-full px-2 text-[12px]" />
      <div role="listbox" aria-label={t.kinds[kind]} className="flex flex-col gap-1">
        <ul role="presentation">{!query && option(null, t.none)}</ul>
        {groups.map((g) => (
          <ul key={g} role="group" aria-label={g || t.kinds[kind]}>
            {g && (
              <li role="presentation" className="px-2 pt-1 text-[10px] text-muted">
                {g}
              </li>
            )}
            {shown.filter((s) => (s.group ?? '') === g).map((s) => option(s.id, s.name))}
          </ul>
        ))}
        {!shown.length && query && <Note>{t.noneFound}</Note>}
      </div>
      {current === undefined && <Note>{t.nothing}</Note>}
      <Action icon="ui.add" label={t.create} disabled={readOnly || current === undefined} onClick={() => void createStyle(editor, kind, freeName(list, t.kinds[kind]))} />
      {changed.length > 0 && (
        <Section title={t.changed}>
          <div className="flex flex-wrap gap-1">
            {changed.map((k) => (
              <button key={k} type="button" disabled={readOnly} aria-label={t.clear(name(k))} title={t.clear(name(k))} onClick={() => void clearOverrides(editor, kind, [k])} className="flex h-6 cursor-pointer items-center gap-1 rounded border border-bord px-1.5 text-[11px] text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
                {name(k)} <span aria-hidden>×</span>
              </button>
            ))}
          </div>
          <Action label={t.clearAll} disabled={readOnly} onClick={() => void clearOverrides(editor, kind)} />
        </Section>
      )}
      {style && (
        <Section title={style.name}>
          <Note>{t.uses(uses)}</Note>
          {changed.length > 0 && <Primary label={t.redefine(uses)} disabled={readOnly} onClick={() => void redefineStyle(editor, kind, style.id)} />}
          <Pair>
            <Words label={t.kinds[kind]} disabled={readOnly} value={style.name} onCommit={(v) => void editStyle(editor, kind, style.id, { name: v })} />
            <Words label={t.group} placeholder={t.groupHint} disabled={readOnly} value={style.group ?? ''} onCommit={(group) => void editStyle(editor, kind, style.id, { group })} />
          </Pair>
          <Select label={t.basedOn} disabled={readOnly} value={style.basedOn ?? ''} options={others(t.none).filter((o) => !o.value || !styleWouldLoop(list, style.id, o.value))} onChange={(v) => void editStyle(editor, kind, style.id, { basedOn: v || null })} />
          {kind === 'paragraph' && <Select label={t.next} disabled={readOnly} value={(style as { next?: string | null }).next ?? ''} options={others(t.sameNext)} onChange={(v) => void editStyle(editor, kind, style.id, { next: v || null })} />}
          <Action icon="folio.unlink" label={t.breakLink} disabled={readOnly} onClick={() => void breakStyle(editor, kind)} />
          {uses > 0 && list.length > 1 && <Select label={t.replaceBy} disabled={readOnly} value={list.some((s) => s.id === into && s.id !== style.id) ? into : ''} options={others(t.keepLook)} onChange={setInto} />}
          <Action icon="folio.delete" label={t.remove} disabled={readOnly} onClick={() => void deleteStyle(editor, kind, style.id, list.some((s) => s.id === into && s.id !== style.id) ? into : null)} />
        </Section>
      )}
      <ImportStyles editor={editor} readOnly={readOnly} />
    </Panel>
  )
}

function freeName(list: readonly FolioStyle[], base: string): string {
  let n = list.length + 1
  while (list.some((s) => s.name === `${base} ${n}`)) n++
  return `${base} ${n}`
}

function ImportStyles({ editor, readOnly }: { editor: FolioEditor; readOnly: boolean }) {
  const text = useFolioText()
  const t = text.looks
  const drawings = useStore((s) => s.drawings)
  const others = Object.entries(drawings).filter(([id, d]) => d.projectId === editor.projectId && d.kind === 'layout' && id !== editor.documentId)
  const [from, setFrom] = useState('')
  const [policy, setPolicy] = useState<StyleConflict>('keep')
  const id = others.some(([o]) => o === from) ? from : (others[0]?.[0] ?? '')
  return (
    <Section title={t.importTitle}>
      {!others.length ? (
        <Note>{t.noOthers}</Note>
      ) : (
        <>
          <Select label={t.importFrom} value={id} options={others.map(([value, d]) => ({ value, label: d.title }))} onChange={setFrom} />
          <Select label={t.conflict} value={policy} options={optionsOf(t.conflicts)} onChange={setPolicy} />
          <Action
            label={t.importNow}
            disabled={readOnly}
            onClick={() =>
              void readPublication(editor.projectId, id).then((p) => {
                const met = p && importStyles(editor, p, policy)
                editor.say(p ? 'stylesIn' : 'notHere', met?.join(', ') ?? '')
              })
            }
          />
        </>
      )}
    </Section>
  )
}

export async function readPublication(projectId: string, documentId: string): Promise<FolioPayload | null> {
  try {
    const [meta, stored] = await Promise.all([creativeDocuments.meta(documentId), creativeDocuments.payload(documentId)])
    return meta?.projectId === projectId && stored ? loadFolio(stored.raw, stored.schema) : null
  } catch {
    return null
  }
}

/** Find a style or a command by typing, and apply it with Enter: nothing leaves the keyboard. */
export function FolioQuickApply({ editor, readOnly, onClose }: { editor: FolioEditor; readOnly: boolean; onClose: () => void }) {
  const text = useFolioText()
  const t = text.looks
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const surface = useRef<HTMLDivElement | null>(null)
  useFocusTrap({ open: true, surface })
  const all = useMemo(() => {
    const p = editor.payload!
    const kinds = [...STYLE_KINDS, ...TABLE_STYLE_KINDS].filter((k) => currentStyle(editor, k) !== undefined)
    const words = text.commands as Record<string, string>
    return [
      ...(readOnly ? [] : kinds.flatMap((kind) => [{ id: null, name: t.none, group: undefined }, ...stylesOf(p, kind)].map((s) => ({ key: `${kind}:${s.id}`, name: s.name, note: t.kinds[kind], run: () => void applyStyle(editor, kind, s.id) })))),
      ...FOLIO_COMMANDS.filter((c) => c.name !== 'quickApply' && words[c.name] && !(readOnly && c.mutates)).map((c) => ({ key: c.id, name: words[c.name], note: t.command, run: () => void runFolioCommand(editor, c.id, !readOnly) })),
    ]
  }, [editor, readOnly, t, text])
  const shown = all.filter((x) => found(x.name, query)).slice(0, 12)
  const on = Math.min(at, shown.length - 1)
  const go = (i: number) => {
    const x = shown[i]
    onClose()
    x?.run()
  }
  return (
    <div className="absolute inset-0 z-20 flex justify-center bg-black/10 pt-16" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={surface} role="dialog" aria-modal aria-label={t.quick} className="flex h-fit w-80 flex-col gap-1 rounded-lg border border-bord bg-panel p-2 text-[12px] text-ink shadow-xl">
        <input
          type="text"
          role="combobox"
          aria-expanded
          aria-controls="folio-quick"
          aria-activedescendant={on >= 0 ? `folio-quick-${on}` : undefined}
          aria-label={t.quick}
          placeholder={t.quickHint}
          value={query}
          className="field h-8 w-full px-2"
          onChange={(e) => {
            setQuery(e.target.value)
            setAt(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose()
            else if (e.key === 'Enter') go(on)
            else if (e.key === 'ArrowDown') setAt(Math.min(shown.length - 1, on + 1))
            else if (e.key === 'ArrowUp') setAt(Math.max(0, on - 1))
            else return
            e.preventDefault()
            e.stopPropagation()
          }}
        />
        <ul id="folio-quick" role="listbox" aria-label={t.quick}>
          {shown.map((x, i) => (
            <li key={x.key} id={`folio-quick-${i}`} role="option" aria-selected={i === on} onClick={() => go(i)} className={`flex h-7 cursor-pointer items-center gap-2 rounded px-2 ${i === on ? 'bg-panel2' : ''}`}>
              <span className="min-w-0 flex-1 truncate">{x.name}</span>
              <span className="text-[10px] text-muted">{x.note}</span>
            </li>
          ))}
        </ul>
        {!shown.length && <Note>{t.quickNone}</Note>}
      </div>
    </div>
  )
}
