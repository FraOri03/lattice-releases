import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { childrenOf } from '@/lib/creative/object/tree'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { runTraceCommand } from '@/lib/creative/modes/trace/editor/commands'
import {
  dropTarget,
  isWithin,
  layerOptions,
  moveObjects,
  nudgeInTree,
  renameObject,
  setFlag,
  setLayerOptions,
  setOpacityMask,
  type LayerOptions,
} from '@/lib/creative/modes/trace/editor/structure'
import { objectSelection } from '@/lib/creative/modes/trace/model/selection'
import { LAYER_COLORS } from '@/lib/creative/modes/trace/model/document'
import type { TracePayload } from '@/lib/creative/modes/trace/model/types'
import type { TraceCatalog } from '@/lib/creative/modes/trace/i18n/messages'
import { LayerTree, type LayerTreeItem } from '../LayerTree'
import { textSnippet } from '@/lib/creative/modes/trace/editor/textEdit'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

/**
 * Trace's Layers panel (26.7): the shared layer tree, filled with a drawing's
 * layers, sublayers, groups and paths.
 *
 * ## Selecting a row targets what the row is
 *
 * A path's row selects the path. A group's row selects the group — so the
 * appearance panel edits the *group's* appearance (26.6), which is what
 * targeting means. A layer's row selects the layer, and whatever acts on a
 * selection acts on what the layer holds: a layer has no appearance of its
 * own. Rows reach every level at once, so selecting one leaves an entered
 * group — unless the row is inside it.
 *
 * ## What a row says about itself
 *
 * Its kind in words (a clipping path, a masked group, a sublayer), its
 * layer's colour by name, "Template" and "Non-printing" on the layers that
 * are, and hidden or locked — its own or inherited from what contains it.
 */

export function traceLayerItems(payload: TracePayload | null, tt: TraceCatalog): LayerTreeItem[] {
  if (!payload) return []
  const tree = payload.tree
  const out: LayerTreeItem[] = []
  const k = tt.layers.kinds
  const visit = (parentId: string | null, depth: number, hiddenAbove: boolean, lockedAbove: boolean) => {
    const kids = childrenOf(tree, parentId)
    const parent = parentId ? tree.objects[parentId] : null
    const masked = parent?.domain.type === 'trace.group' && (parent.domain.clip || parent.domain.mask) ? parent.domain : null
    const special = masked ? kids[kids.length - 1]?.id : null
    // topmost first, as every layer panel lists a stack
    for (let i = kids.length - 1; i >= 0; i--) {
      const o = kids[i]
      const d = o.domain
      let kind = 'path'
      let kindLabel = k.path
      let iconId = 'trace.layers.path'
      let container = false
      let color: string | undefined
      let colorName: string | undefined
      const badges: string[] = []
      if (d.type === 'trace.layer') {
        kind = 'layer'
        kindLabel = parent?.domain.type === 'trace.layer' ? k.sublayer : k.layer
        iconId = 'ui.layers'
        container = true
        color = d.color
        const at = LAYER_COLORS.indexOf(d.color)
        colorName = at >= 0 ? tt.layers.colors[at] : d.color
        if (d.template) badges.push(tt.layers.template)
        if (!d.printable) badges.push(tt.layers.nonPrinting)
      } else if (d.type === 'trace.group') {
        container = true
        if (d.boolean) {
          kind = 'group'
          kindLabel = k.compoundShape
          iconId = 'trace.layers.compound'
        } else if (d.clip) {
          kind = 'mask'
          kindLabel = k.clipGroup
          iconId = 'ui.frame'
        } else if (d.mask) {
          kind = 'mask'
          kindLabel = k.maskGroup
          iconId = 'trace.layers.mask'
        } else if (d.component) {
          // a component's main (37.10): the component itself, on the canvas
          kind = 'instance'
          kindLabel = k.mainComponent
          iconId = 'trace.panel.symbols'
        } else {
          kind = 'group'
          kindLabel = k.group
          iconId = 'trace.layers.group'
        }
      } else if (d.type === 'trace.path') {
        if (d.shape) kindLabel = k.shape
        else if (d.geometry.subpaths.length > 1) kindLabel = k.compoundPath
      } else if (d.type === 'trace.instance') {
        // an instance of a symbol (26.9): one object, its content is the symbol's
        kind = 'instance'
        kindLabel = k.instance
        iconId = 'trace.layers.instance'
      } else if (d.type === 'trace.text') {
        // a text is found by its words (26.8): they are its name until it has one
        kind = 'text'
        kindLabel = d.kind === 'area' ? k.areaText : d.kind === 'path' ? k.pathText : k.pointText
        iconId = 'tool.text'
      }
      if (o.id === special) {
        // the clip or the mask of its group: said in words, not by position alone
        kind = 'mask'
        kindLabel = masked?.clip ? k.clipPath : k.maskArt
      }
      out.push({
        id: o.id,
        parentId,
        depth,
        name: d.type === 'trace.text' && (o.name === tt.doc.text || !o.name) ? textSnippet(d.content) || o.name : o.name,
        kind,
        kindLabel,
        iconId,
        container,
        defaultExpanded: d.type === 'trace.layer',
        hidden: o.flags.hidden,
        locked: o.flags.locked,
        hiddenByParent: hiddenAbove,
        lockedByParent: lockedAbove,
        ...(color ? { color, colorName } : {}),
        ...(badges.length ? { badges } : {}),
      })
      if (container) visit(o.id, depth + 1, hiddenAbove || o.flags.hidden, lockedAbove || o.flags.locked)
    }
  }
  visit(null, 0, false, false)
  return out
}

export const TraceLayers = memo(function TraceLayers({ editor, readOnly = false }: { editor: TraceEditor; readOnly?: boolean }) {
  const { t, tt } = useTraceText()
  const version = usePanelVersion(editor)
  const [optionsFor, setOptionsFor] = useState<string | null>(null)
  // the items follow the document, not the selection: at fifty thousand
  // objects a selection change must not rebuild them (nor the tree's indexes)
  const doc = editor.payload
  const items = useMemo(() => traceLayerItems(doc, tt), [doc, tt])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const selected = useMemo(() => new Set(editor.selection.objects), [editor, version])
  const h = editor.text.history
  const payload = editor.payload
  const layers = items.filter((i) => i.kind === 'layer').length
  const kinds = [
    { id: 'layer', label: tt.layers.filters.layer },
    { id: 'group', label: tt.layers.filters.group },
    { id: 'path', label: tt.layers.filters.path },
    { id: 'text', label: tt.layers.filters.text },
    { id: 'mask', label: tt.layers.filters.mask },
    { id: 'instance', label: tt.layers.filters.instance },
  ]
  const button =
    'flex h-6 w-6 cursor-pointer items-center justify-center rounded text-muted hover:bg-panel hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-default disabled:opacity-40'
  return (
    <div className="flex h-full min-h-48 flex-col gap-2">
      <div className="min-h-0 flex-1">
        <LayerTree
          items={items}
          selected={selected}
          label={t.creative.panel.layers}
          readOnly={readOnly}
          kinds={kinds}
          onSelect={(ids) => {
            const p = editor.payload
            if (!p) return
            // a row inside the entered group keeps the person there
            const scope = editor.selection.scope
            const inside = !!scope && ids.every((id) => id !== scope && isWithin(p.tree, id, scope))
            editor.setSelection(objectSelection(ids, inside ? scope : null))
          }}
          onToggleHidden={(ids, hidden) => {
            const p = editor.payload
            if (!p) return
            const keep = editor.selection.objects.filter((id) => !hidden || !ids.includes(id))
            editor.applyEdit({ patch: setFlag(p, ids, 'hidden', hidden), selection: objectSelection(keep, editor.selection.scope) }, hidden ? h.hide : h.show)
          }}
          onToggleLocked={(ids, locked) => {
            const p = editor.payload
            if (p) editor.applyEdit({ patch: setFlag(p, ids, 'locked', locked) }, locked ? h.lock : h.unlock)
          }}
          onRename={(id, name) => {
            const p = editor.payload
            if (p) editor.applyEdit(renameObject(p, id, name), h.rename)
          }}
          canDrop={(ids, target, position) => !!editor.payload && dropTarget(editor.payload, ids, target, position) !== null}
          onDrop={(ids, target, position) => !!editor.payload && editor.applyEdit(moveObjects(editor.payload, ids, target, position), h.reorder)}
          onNudge={(ids, direction) => !!editor.payload && editor.applyEdit(nudgeInTree(editor.payload, ids, direction), h.reorder)}
          onOpen={(id) => editor.setSelection({ objects: [], parts: {}, scope: id })}
          rowExtra={(item) =>
            item.kind === 'layer' && !readOnly ? (
              <button
                type="button"
                tabIndex={-1}
                aria-label={tt.layers.optionsFor(item.name)}
                title={tt.structure.layerOptions}
                onClick={() => setOptionsFor(item.id)}
                className="flex h-6 w-6 flex-none cursor-pointer items-center justify-center rounded opacity-60 hover:bg-panel hover:opacity-100"
              >
                <CreativeIcon id="ui.more" size={11} />
              </button>
            ) : null
          }
        />
      </div>
      {optionsFor && payload && layerOptions(payload, optionsFor) && (
        <LayerOptionsForm
          key={optionsFor}
          name={payload.tree.objects[optionsFor].name}
          initial={layerOptions(payload, optionsFor)!}
          onApply={(change) => {
            const p = editor.payload
            if (p) editor.applyEdit(setLayerOptions(p, optionsFor, change), h.layerOptions)
            setOptionsFor(null)
          }}
          onCancel={() => setOptionsFor(null)}
        />
      )}
      <div role="toolbar" aria-label={tt.structure.menu} className="flex flex-none items-center gap-0.5 border-t border-bord pt-1">
        <button type="button" className={button} disabled={readOnly} aria-label={tt.structure.newLayer} title={tt.structure.newLayer} onClick={() => runTraceCommand(editor, 'trace.layer.new')}>
          <CreativeIcon id="ui.add" size={13} />
        </button>
        <button type="button" className={button} disabled={readOnly} aria-label={tt.structure.newSublayer} title={tt.structure.newSublayer} onClick={() => runTraceCommand(editor, 'trace.layer.newSub')}>
          <CreativeIcon id="ui.layers" size={13} />
        </button>
        <button type="button" className={button} disabled={readOnly} aria-label={tt.structure.clipMake} title={tt.structure.clipMake} onClick={() => runTraceCommand(editor, 'trace.clip.make')}>
          <CreativeIcon id="ui.frame" size={13} />
        </button>
        <button
          type="button"
          className={button}
          disabled={readOnly || layers <= 1}
          aria-label={tt.structure.deleteLayer}
          title={layers <= 1 ? tt.layers.lastLayer : tt.structure.deleteLayer}
          onClick={() => runTraceCommand(editor, 'trace.layer.delete')}
        >
          <CreativeIcon id="ui.delete" size={13} />
        </button>
        <span className="flex-1" />
        <span className="text-[10px] text-ink">{tt.layers.layerCount(layers)}</span>
      </div>
    </div>
  )
})

function LayerOptionsForm({
  name,
  initial,
  onApply,
  onCancel,
}: {
  name: string
  initial: LayerOptions
  onApply: (change: Partial<LayerOptions>) => void
  onCancel: () => void
}) {
  const { tt } = useTraceText()
  const [value, setValue] = useState(initial)
  const first = useRef<HTMLInputElement | null>(null)
  useEffect(() => first.current?.focus(), [])
  const field = 'h-6 rounded border border-bord bg-panel px-1 text-[11px] text-ink'
  const check = (key: 'template' | 'printable' | 'locked' | 'hidden', label: string, hint?: string) => (
    <label className="flex items-start gap-1.5 text-[11px] text-ink" title={hint}>
      <input
        type="checkbox"
        checked={value[key]}
        // making a template locks it, visibly, as the option says
        onChange={(e) => setValue({ ...value, [key]: e.target.checked, ...(key === 'template' && e.target.checked ? { locked: true } : {}) })}
        className="mt-0.5"
      />
      <span>
        {label}
        {hint && <span className="block text-[10px] text-muted">{hint}</span>}
      </span>
    </label>
  )
  return (
    <form
      role="group"
      aria-label={tt.layers.optionsFor(name)}
      className="flex flex-none flex-col gap-1.5 rounded border border-bord bg-panel2 p-2"
      onSubmit={(e) => {
        e.preventDefault()
        onApply(value)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation()
          onCancel()
        }
      }}
    >
      <p className="text-[11px] font-semibold text-ink">{tt.layers.optionsFor(name)}</p>
      <label className="flex items-center gap-1.5 text-[11px] text-muted">
        <span className="w-14 flex-none">{tt.layers.name}</span>
        <input ref={first} value={value.name} onChange={(e) => setValue({ ...value, name: e.target.value })} className={`${field} min-w-0 flex-1`} />
      </label>
      <label className="flex items-center gap-1.5 text-[11px] text-muted">
        <span className="w-14 flex-none">{tt.layers.color}</span>
        <span aria-hidden className="h-3 w-3 flex-none rounded-sm border border-bord" style={{ background: value.color }} />
        <select value={value.color} onChange={(e) => setValue({ ...value, color: e.target.value })} className={`${field} min-w-0 flex-1`}>
          {LAYER_COLORS.map((c, i) => (
            <option key={c} value={c}>
              {tt.layers.colors[i]}
            </option>
          ))}
          {!LAYER_COLORS.includes(value.color) && <option value={value.color}>{value.color}</option>}
        </select>
      </label>
      {check('template', tt.layers.template, tt.layers.templateHint)}
      {check('printable', tt.layers.printable, tt.layers.printableHint)}
      {check('locked', tt.layers.lockedOption)}
      {check('hidden', tt.layers.hiddenOption)}
      <div className="flex justify-end gap-1">
        <button type="button" onClick={onCancel} className="h-6 cursor-pointer rounded px-2 text-[11px] text-muted hover:text-ink">
          {tt.layers.cancel}
        </button>
        <button type="submit" className="h-6 cursor-pointer rounded bg-[var(--active-fill)] px-2 text-[11px] text-[var(--on-active-fill)]">
          {tt.layers.apply}
        </button>
      </div>
    </form>
  )
}

/**
 * A clipping or masked group in Properties (26.7): what it is, in words, and
 * for an opacity mask its three options — each one undoable step.
 */
export const TraceMaskOptions = memo(function TraceMaskOptions({ editor, readOnly = false }: { editor: TraceEditor; readOnly?: boolean }) {
  const { tt } = useTraceText()
  usePanelVersion(editor)
  const payload = editor.payload
  if (!payload) return null
  const ids = editor.selection.objects.length === 1 ? editor.selection.objects : editor.selection.scope ? [editor.selection.scope] : []
  const group = ids.length === 1 ? payload.tree.objects[ids[0]] : undefined
  if (!group || group.domain.type !== 'trace.group' || !(group.domain.clip || group.domain.mask)) return null
  const d = group.domain
  if (d.clip) {
    return (
      <section aria-label={tt.structure.clipGroup}>
        <h3 className="mb-1 text-[10px] font-semibold tracking-wide text-muted uppercase">{tt.structure.clipGroup}</h3>
        <p className="text-[11px] leading-snug text-muted">{tt.structure.clipGroupHint}</p>
      </section>
    )
  }
  const mask = d.mask!
  const toggle = (key: 'invert' | 'clip' | 'linked', label: string, hint: string) => (
    <label className="flex items-start gap-1.5 text-[11px] text-ink" title={hint}>
      <input
        type="checkbox"
        checked={mask[key]}
        disabled={readOnly}
        onChange={(e) => {
          const p = editor.payload
          if (p) editor.applyEdit(setOpacityMask(p, group.id, { [key]: e.target.checked }), editor.text.history.maskOptions)
        }}
        className="mt-0.5"
      />
      <span>
        {label}
        <span className="block text-[10px] text-muted">{hint}</span>
      </span>
    </label>
  )
  return (
    <section aria-label={tt.structure.opacityMask} className="flex flex-col gap-1.5">
      <h3 className="text-[10px] font-semibold tracking-wide text-muted uppercase">{tt.structure.opacityMask}</h3>
      <p className="text-[11px] leading-snug text-muted">{tt.structure.maskHint}</p>
      {toggle('invert', tt.structure.maskInvert, tt.structure.maskHint)}
      {toggle('clip', tt.structure.maskClip, tt.structure.maskClipHint)}
      {toggle('linked', tt.structure.maskLinked, tt.structure.maskLinkedHint)}
    </section>
  )
})
