import { useId, useMemo, useState } from 'react'
import { creativeFonts } from '@/lib/creative/services/fonts'
import { BUNDLED_FACES } from '@/lib/creative/services/fonts'
import {
  addShapeLayer,
  addTextLayer,
  defaultShape,
  selectFromLayerPath,
  setShape,
  setText,
  setTextAttributes,
  setTextContent,
  textPlain,
} from '@/lib/creative/modes/forge/editor/vectorLayers'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { solidFill, type FillSpec } from '@/lib/creative/modes/forge/model/fill'
import { isShapeLayer, isTextLayer, type ForgeLayer } from '@/lib/creative/modes/forge/model/types'
import type { ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'
import { SOLID_STROKE } from '@/lib/creative/modes/trace/geometry/stroke'
import type { MenuEntry } from '@/components/ui/ContextMenu'
import { creativeClipboard } from '@/lib/creative/services/clipboard'
import { copyShapeAsVector, pasteVectorShapes } from '@/lib/creative/modes/forge/editor/vectorPaste'
import { announce } from './ForgeLayerKindPanels'
import { setTextOnPath } from '@/lib/creative/modes/forge/editor/textEditing'
import { PathTextSection, vectorWords } from './ForgeTypePanel'
import { useForgeText } from './useForgeText'
import { NumberField, Row, SectionTitle, SelectField, ToggleRow } from './forgeControls'
import { Footer, ForgeDialog } from './ForgeDialogs'

/**
 * Shape layers and text layers in the interface (28.11): the Layer menu's
 * entries, the Properties sections that edit them, and the dialogue that makes
 * a text. Each edit goes through `editor/vectorLayers.ts`, one undoable step
 * (a drag through a value, one step); nothing here draws, lays out or flattens a
 * curve — the shared engines do, and this only says what to ask of them.
 */

const LINE_JOINS_FOR_UI = ['miter', 'round', 'bevel'] as const
const LINE_CAPS_FOR_UI = ['butt', 'round', 'square'] as const

export { vectorWords }

/** The entries the Layer menu adds for shapes, text and paths. */
export function vectorMenu(editor: ForgeEditor, text: ForgeCatalog, readOnly: boolean, onNewText: () => void): MenuEntry[] {
  const v = text.vector
  const words = vectorWords(text)
  const active = editor.activeLayer
  const hasPath = !!active && (isShapeLayer(active) || isTextLayer(active))
  const canvas = editor.payload?.canvas ?? { width: 0, height: 0 }
  const onPath = textAndShape(editor)
  const kinds = ['rect', 'ellipse', 'polygon', 'star', 'line'] as const
  return [
    {
      id: 'shape',
      label: v.menu.newShape,
      disabled: readOnly,
      submenu: kinds.map((k) => ({ id: k, label: v.shapes[k], onSelect: () => addShapeLayer(editor, defaultShape(k, canvas), words) })),
    },
    { id: 'newText', label: v.menu.newText, disabled: readOnly, onSelect: onNewText },
    onPath || !(active && isTextLayer(active) && active.domain.text.mode === 'path')
      ? { id: 'textOnPath', label: v.menu.textOnPath, disabled: readOnly || !onPath, onSelect: () => onPath && setTextOnPath(editor, onPath.text, onPath.shape, words) }
      : { id: 'textOnPath', label: v.menu.textOffPath, disabled: readOnly, onSelect: () => setText(editor, active.id, offPath(active), words, false) },
    { id: 'fromPath', label: v.menu.selectFromPath, disabled: readOnly || !hasPath, onSelect: () => active && selectFromLayerPath(editor, active.id, words) },
    { id: 'copyPath', label: v.menu.copyPath, disabled: !active || !isShapeLayer(active), onSelect: () => void copyShapeAsVector(editor) },
    {
      id: 'pastePath',
      label: v.menu.pastePath,
      disabled: readOnly || !creativeClipboard.read(),
      onSelect: () => {
        const r = pasteVectorShapes(editor, words)
        announce(editor, r.status === 'pasted' ? v.paste.pasted(r.count) : r.status === 'refused' ? v.paste.refused : v.paste.empty)
      },
    },
  ]
}

/** The text and the shape selected together, when that is what is selected: what "text along the path" acts on. */
function textAndShape(editor: ForgeEditor): { text: string; shape: string } | null {
  const layers = [...editor.selectedLayers].map((id) => editor.payload?.tree.objects[id])
  if (layers.length !== 2) return null
  const t = layers.find((l) => isTextLayer(l))
  const s = layers.find((l) => isShapeLayer(l))
  return t && s ? { text: t.id, shape: s.id } : null
}

/** A path's text as a point's, starting where the path did. */
function offPath(layer: ForgeLayer): Parameters<typeof setText>[2] {
  if (!isTextLayer(layer)) return {}
  const { path, x, y } = layer.domain.text
  const first = path?.geometry.subpaths[0]?.pts ?? [0, 0]
  return { mode: 'point', path: undefined, x: x + first[0], y: y + first[1] }
}

/** What a layer's row says about it when it is a shape or a text. */
export function vectorBadge(layer: ForgeLayer, text: ForgeCatalog): string | null {
  if (isShapeLayer(layer)) return text.vector.kinds.shape
  if (isTextLayer(layer)) return text.vector.kinds.text
  return null
}

/* ------------------------------------------------------------------ */
/* Shared little controls                                              */
/* ------------------------------------------------------------------ */

function HexInput({ label, value, onChange, disabled }: { label: string; value: string; onChange: (hex: string) => void; disabled?: boolean }) {
  return (
    <label className="flex items-center justify-between text-[12px] text-ink">
      {label}
      <input type="color" value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className="h-7 w-10 cursor-pointer rounded border border-bord bg-panel2 disabled:cursor-not-allowed" />
    </label>
  )
}

const hexOf = (paint: FillSpec | null): string => (paint?.kind === 'solid' ? paint.color : '#000000')

/* ------------------------------------------------------------------ */
/* Shape                                                               */
/* ------------------------------------------------------------------ */

/** A shape layer's properties: its fill, its stroke, and the rule that decides what is inside. */
export function ShapeSection({ editor, layer, readOnly }: { editor: ForgeEditor; layer: ForgeLayer; readOnly: boolean }) {
  const text = useForgeText()
  const v = text.vector
  const words = vectorWords(text)
  if (!isShapeLayer(layer)) return null
  const shape = layer.domain.shape
  const set = (change: Parameters<typeof setShape>[2], merge = true) => !readOnly && setShape(editor, layer.id, change, words, merge)
  const stroke = shape.stroke
  return (
    <>
      <SectionTitle>{v.shape.title}</SectionTitle>
      <SelectField
        label={v.shape.fill}
        value={shape.fill ? 'solid' : 'none'}
        options={[
          { value: 'none', label: v.shape.none },
          { value: 'solid', label: v.shape.solid },
        ]}
        onChange={(k) => set({ fill: k === 'solid' ? solidFill(hexOf(shape.fill)) : null }, false)}
      />
      {shape.fill?.kind === 'solid' && <HexInput label={v.shape.fillColor} value={shape.fill.color} disabled={readOnly} onChange={(hex) => set({ fill: solidFill(hex, shape.fill?.kind === 'solid' ? shape.fill.alpha : 1) })} />}
      <SelectField
        label={v.shape.stroke}
        value={stroke ? 'solid' : 'none'}
        options={[
          { value: 'none', label: v.shape.none },
          { value: 'solid', label: v.shape.solid },
        ]}
        onChange={(k) => set({ stroke: k === 'solid' ? { paint: solidFill('#000000'), style: { ...SOLID_STROKE, width: 4 } } : null }, false)}
      />
      {stroke && (
        <>
          <HexInput label={v.shape.strokeColor} value={hexOf(stroke.paint)} disabled={readOnly} onChange={(hex) => set({ stroke: { ...stroke, paint: solidFill(hex) } })} />
          <NumberField label={v.shape.width} value={stroke.style.width} unit="px" min={0} max={1000} onChange={(w) => Number.isFinite(w) && set({ stroke: { ...stroke, style: { ...stroke.style, width: Math.max(0, w) } } })} />
          <Row>
            <SelectField label={v.shape.join} value={stroke.style.join} options={LINE_JOINS_FOR_UI.map((j) => ({ value: j, label: v.shape.joins[j] }))} onChange={(j) => set({ stroke: { ...stroke, style: { ...stroke.style, join: LINE_JOINS_FOR_UI.find((x) => x === j) ?? 'miter' } } }, false)} />
            <SelectField label={v.shape.cap} value={stroke.style.cap} options={LINE_CAPS_FOR_UI.map((c) => ({ value: c, label: v.shape.caps[c] }))} onChange={(c) => set({ stroke: { ...stroke, style: { ...stroke.style, cap: LINE_CAPS_FOR_UI.find((x) => x === c) ?? 'butt' } } }, false)} />
          </Row>
          <SelectField
            label={v.shape.align}
            value={stroke.align ?? 'center'}
            options={(['center', 'inside', 'outside'] as const).map((a) => ({ value: a, label: v.shape.aligns[a] }))}
            onChange={(a) => {
              const { align: _was, ...rest } = stroke
              set({ stroke: a === 'inside' || a === 'outside' ? { ...rest, align: a } : rest }, false)
            }}
          />
          <Row>
            <NumberField label={v.shape.dash} value={stroke.style.dash[0] ?? 0} unit="px" min={0} max={10000} onChange={(d) => Number.isFinite(d) && set({ stroke: { ...stroke, style: { ...stroke.style, dash: d > 0 ? [d, stroke.style.dash[1] ?? d] : [] } } })} />
            <NumberField label={v.shape.gap} value={stroke.style.dash[1] ?? 0} unit="px" min={0} max={10000} disabled={!stroke.style.dash.length} onChange={(g) => Number.isFinite(g) && g >= 0 && stroke.style.dash.length > 0 && set({ stroke: { ...stroke, style: { ...stroke.style, dash: [stroke.style.dash[0], g] } } })} />
          </Row>
        </>
      )}
      <ToggleRow label={v.shape.evenOdd} on={shape.rule === 'evenodd'} onChange={(on) => set({ rule: on ? 'evenodd' : 'nonzero' }, false)} />
    </>
  )
}

/* ------------------------------------------------------------------ */
/* Text                                                                */
/* ------------------------------------------------------------------ */

/** The families a text can be set in: the bundled faces first, then what the project's fonts add. */
export function textFamilies(): string[] {
  const out: string[] = []
  for (const face of [...BUNDLED_FACES, ...creativeFonts.available()]) if (!out.includes(face.family)) out.push(face.family)
  return out
}

/** A text layer's properties: its characters, its face and size, its colour, where it is and how it is set. */
export function TextSection({ editor, layer, readOnly }: { editor: ForgeEditor; layer: ForgeLayer; readOnly: boolean }) {
  const text = useForgeText()
  const v = text.vector
  const words = vectorWords(text)
  const id = useId()
  const families = useMemo(textFamilies, [])
  if (!isTextLayer(layer)) return null
  const spec = layer.domain.text
  const first = spec.content[0]?.attributes
  const set = (change: Parameters<typeof setText>[2], merge = true) => !readOnly && setText(editor, layer.id, change, words, merge)
  return (
    <>
      <SectionTitle>{v.text.title}</SectionTitle>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-content`} className="text-[10px] leading-[14px] font-medium text-muted">
          {v.text.content}
        </label>
        <textarea
          id={`${id}-content`}
          value={textPlain(spec)}
          disabled={readOnly}
          rows={3}
          onChange={(e) => !readOnly && setTextContent(editor, layer.id, e.target.value, words)}
          className="min-h-[3.5rem] w-full resize-y rounded-md border border-bord bg-panel2 px-2 py-1 text-[13px] text-ink outline-none focus:border-accent disabled:opacity-60"
        />
      </div>
      <SelectField label={v.text.family} value={first?.family ?? families[0]} options={families.map((f) => ({ value: f, label: f }))} onChange={(f) => !readOnly && setTextAttributes(editor, layer.id, { family: f }, words)} />
      <Row>
        <NumberField label={v.text.size} value={first?.size ?? 16} unit="px" min={1} max={2000} onChange={(s) => Number.isFinite(s) && s > 0 && !readOnly && setTextAttributes(editor, layer.id, { size: s }, words)} />
        <SelectField
          label={v.text.weight}
          value={String(first?.weight ?? 400)}
          options={[300, 400, 500, 600, 700].map((w) => ({ value: String(w), label: String(w) }))}
          onChange={(w) => !readOnly && setTextAttributes(editor, layer.id, { weight: Number(w) }, words)}
        />
      </Row>
      <HexInput label={v.text.color} value={hexOf(spec.paint)} disabled={readOnly} onChange={(hex) => set({ paint: solidFill(hex) })} />
      <Row>
        <NumberField label={v.text.x} value={Math.round(spec.x * 100) / 100} unit="px" onChange={(x) => Number.isFinite(x) && set({ x })} />
        <NumberField label={v.text.y} value={Math.round(spec.y * 100) / 100} unit="px" onChange={(y) => Number.isFinite(y) && set({ y })} />
      </Row>
      <SelectField
        label={v.text.mode}
        value={spec.mode}
        options={[
          { value: 'point', label: v.text.point },
          { value: 'area', label: v.text.area },
          // a path is given from the Layer menu, with the shape that has it
          ...(spec.path ? [{ value: 'path', label: v.text.onPath }] : []),
        ]}
        onChange={(m) => set(m === 'area' ? { mode: 'area', width: spec.width || 300, height: spec.height || 150 } : { mode: m === 'path' ? 'path' : 'point' }, false)}
      />
      {spec.mode === 'area' && (
        <Row>
          <NumberField label={v.text.width} value={Math.round(spec.width)} unit="px" min={1} onChange={(w) => Number.isFinite(w) && w > 0 && set({ width: w })} />
          <NumberField label={v.text.height} value={Math.round(spec.height)} unit="px" min={1} onChange={(h) => Number.isFinite(h) && h > 0 && set({ height: h })} />
        </Row>
      )}
      <PathTextSection editor={editor} layer={layer} readOnly={readOnly} />
      <NumberField label={v.text.rotation} value={Math.round(spec.rotation * 10) / 10} unit="°" min={-360} max={360} onChange={(r) => Number.isFinite(r) && set({ rotation: r })} />
    </>
  )
}

/* ------------------------------------------------------------------ */
/* The new-text dialogue                                               */
/* ------------------------------------------------------------------ */

export function NewTextDialog({ editor, onClose }: { editor: ForgeEditor; onClose: () => void }) {
  const text = useForgeText()
  const v = text.vector
  const words = vectorWords(text)
  const families = useMemo(textFamilies, [])
  const [content, setContent] = useState('')
  const [family, setFamily] = useState(families[0] ?? '')
  const canvas = editor.payload?.canvas ?? { width: 1000, height: 1000 }
  const [size, setSize] = useState(Math.max(12, Math.round(Math.min(canvas.width, canvas.height) / 12)))
  const id = useId()
  const create = () => {
    if (!content.trim()) return
    if (addTextLayer(editor, { text: content, family, size }, words)) onClose()
  }
  return (
    <ForgeDialog title={v.menu.newText} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          create()
        }}
      >
        <div className="flex flex-col gap-1">
          <label htmlFor={`${id}-text`} className="text-[10px] leading-[14px] font-medium text-muted">
            {v.text.content}
          </label>
          <textarea
            id={`${id}-text`}
            autoFocus
            value={content}
            rows={3}
            onChange={(e) => setContent(e.target.value)}
            className="min-h-[4rem] w-full resize-y rounded-md border border-bord bg-panel2 px-2 py-1 text-[13px] text-ink outline-none focus:border-accent"
          />
        </div>
        <SelectField label={v.text.family} value={family} options={families.map((f) => ({ value: f, label: f }))} onChange={setFamily} />
        <NumberField label={v.text.size} value={size} unit="px" min={1} max={2000} onChange={(s) => Number.isFinite(s) && s > 0 && setSize(s)} />
        <Footer cancel={text.newImage.cancel} apply={v.dialog.create} onCancel={onClose} onApply={() => undefined} disabled={!content.trim()} />
      </form>
    </ForgeDialog>
  )
}

