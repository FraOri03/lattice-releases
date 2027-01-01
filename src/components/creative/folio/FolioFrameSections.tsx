import { useState } from 'react'
import { BLACK } from '@/lib/creative/services/color'
import type { Gradient } from '@/lib/creative/services/gradients'
import { FRAME_GRADIENTS, firstGradient, frameGradient } from '@/lib/creative/modes/folio/model/gradient'
import { GradientEditor } from '../paint/GradientEditor'
import { W3C_BLEND_MODES } from '@/lib/creative/services/blendModes'
import { commonValue } from '@/lib/creative/modes/folio/editor/common'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { releaseFrames, setFrames } from '@/lib/creative/modes/folio/editor/frames'
import { addPoint, deletePoint, editShape, setShape, togglePoint, type ReadyOrPlain } from '@/lib/creative/modes/folio/editor/shapeEdit'
import { radiiOf } from '@/lib/creative/modes/folio/model/shape'
import type { FrameAnchor, FrameDomain, FrameShadow } from '@/lib/creative/modes/folio/model/types'
import { Action, Measure, Note, Num, optionsOf, Paint, Pair, Section, Select, Toggle } from './folioFields'
import { useFolioText } from './useFolioText'

interface Props {
  editor: FolioEditor
  disabled: boolean
}

/** A frame's edge (29.3): which shape, how its corners are, and its points when it is a free one. */
export function FrameShapeSection({ editor, disabled }: Props) {
  const text = useFolioText()
  const t = text.frames
  const located = editor.selection()
  const ds = located.map((l) => l.frame.domain)
  const only = located.length === 1 ? located[0] : null
  const rects = ds.every((d) => d.shape === 'rect')
  const each = rects && ds.some((d) => d.corners)
  const put = (change: Partial<FrameDomain>) => void setFrames(editor, change, editor.text.shape)
  const { path: _p, ...ready } = t.shapes
  const shapes = ds.some((d) => d.shape === 'path') ? t.shapes : ready
  return (
    <Section title={t.shape}>
      <Select label={t.shape} disabled={disabled} value={commonValue(ds, (d) => d.shape) as ReadyOrPlain | null} options={optionsOf(shapes)} onChange={(s) => void setShape(editor, s as ReadyOrPlain)} />
      {rects && (
        <>
          <Pair>
            {!each && <Measure label={text.frame.corner} unit={editor.unit} min={0} disabled={disabled} value={commonValue(ds, (d) => d.cornerRadius)} onCommit={(cornerRadius) => put({ cornerRadius })} />}
            <Select label={t.corner} disabled={disabled} value={commonValue(ds, (d) => d.corner)} options={optionsOf(t.corners)} onChange={(corner) => put({ corner })} />
          </Pair>
          <Toggle label={t.each} disabled={disabled} on={each} onChange={(on) => void setFrames(editor, (d) => (on ? { corners: [...radiiOf(d)] as unknown as FrameDomain['corners'] } : { corners: null, cornerRadius: d.corners?.[0] ?? d.cornerRadius }), editor.text.shape)} />
          {each && (
            <Pair>
              {t.radii.map((label, i) => (
                <Measure key={label} label={label} unit={editor.unit} min={0} disabled={disabled} value={commonValue(ds, (d) => radiiOf(d)[i])} onCommit={(v) => void setFrames(editor, (d) => ({ corners: radiiOf(d).map((r, k) => (k === i ? v : r)) as unknown as FrameDomain['corners'] }), editor.text.shape)} />
              ))}
            </Pair>
          )}
        </>
      )}
      {only && (!editor.shapeOf || editor.shapeOf.of) && <Action icon="folio.tool.pen" label={t.editPoints} disabled={disabled} onClick={() => void editShape(editor, only.frame.id)} />}
      {editor.shapeOf && !editor.shapeOf.of && (
        <>
          <Note>{t.pointsHint}</Note>
          <div className="flex flex-wrap gap-1">
            <Action label={t.addPoint} disabled={disabled} onClick={() => void addPoint(editor, null)} />
            <Action label={t.togglePoint} disabled={disabled || !editor.shapeOf.point} onClick={() => void togglePoint(editor)} />
            <Action label={t.removePoint} disabled={disabled || !editor.shapeOf.point} onClick={() => void deletePoint(editor)} />
          </div>
        </>
      )}
    </Section>
  )
}

/** Where a frame that stands in a text is put by it. */
export function AnchorSection({ editor, disabled }: Props) {
  const text = useFolioText()
  const t = text.frames
  const anchors = editor.selection().map((l) => l.frame.domain.anchor)
  const all = anchors.filter((a): a is FrameAnchor => !!a)
  if (!all.length || all.length !== anchors.length) return null
  const put = (change: Partial<FrameAnchor>) => void setFrames(editor, (d) => (d.anchor ? { anchor: { ...d.anchor, ...change } } : {}), editor.text.anchor)
  const inline = all.every((a) => a.mode === 'inline')
  const measure = (key: 'shift' | 'dx' | 'dy', label: string) => <Measure label={label} unit={editor.unit} disabled={disabled} value={commonValue(all, (a) => a[key])} onCommit={(v) => put({ [key]: v })} />
  return (
    <Section title={t.anchor}>
      <Select label={t.anchorMode} disabled={disabled} value={commonValue(all, (a) => a.mode)} options={optionsOf(t.anchorModes)} onChange={(mode) => put({ mode })} />
      {inline ? (
        measure('shift', t.shift)
      ) : (
        <Pair>
          <Select label={t.overX} disabled={disabled} value={commonValue(all, (a) => a.overX)} options={optionsOf(t.overXs)} onChange={(overX) => put({ overX })} />
          <Select label={t.overXs.column} disabled={disabled} value={commonValue(all, (a) => a.x)} options={optionsOf(t.xs)} onChange={(x) => put({ x })} />
          <Select label={t.overY} disabled={disabled} value={commonValue(all, (a) => a.overY)} options={optionsOf(t.overYs)} onChange={(overY) => put({ overY })} />
          <Select label={t.overYs.line} disabled={disabled} value={commonValue(all, (a) => a.y)} options={optionsOf(t.ys)} onChange={(y) => put({ y })} />
          {measure('dx', t.dx)}
          {measure('dy', t.dy)}
        </Pair>
      )}
      <Action icon="folio.unlink" label={t.release} disabled={disabled} onClick={() => void releaseFrames(editor)} />
    </Section>
  )
}

const DEGREE = 180 / Math.PI

/** The gradient a frame is filled with instead of a colour: the suite's own editor, and where it lies in the frame. */
export function GradientFill({ editor, disabled }: Props) {
  const t = useFolioText().frames
  const [stop, setStop] = useState<number | null>(null)
  const ds = editor.selection().map((l) => l.frame.domain)
  const shown = ds.find((d) => d.fill && d.gradient)?.gradient
  const put = (gradient: Gradient) => void setFrames(editor, (d) => ({ fill: d.fill ?? gradient.stops[0].color, gradient: frameGradient(gradient) }), editor.text.appearance)
  return (
    <>
      <Toggle label={t.gradient} disabled={disabled} on={!!shown && ds.every((d) => d.fill && d.gradient)} onChange={(on) => void setFrames(editor, (d) => (on ? { fill: d.fill ?? BLACK, gradient: d.gradient ?? firstGradient(d.fill ?? BLACK) } : { gradient: null }), editor.text.appearance)} />
      {shown && (
        <>
          <GradientEditor gradient={shown} selected={stop !== null && stop < shown.stops.length ? stop : null} onSelect={setStop} disabled={disabled} kinds={FRAME_GRADIENTS} onCommit={put} />
          {shown.kind !== 'radial' && <Num label={t.gradientAngle} suffix="°" angle disabled={disabled} value={Math.round(shown.angle * DEGREE * 100) / 100} onCommit={(v) => put({ ...shown, angle: v / DEGREE })} />}
        </>
      )}
    </>
  )
}

const NEW_SHADOW: FrameShadow = { color: BLACK, opacity: 0.35, x: 2, y: 2, blur: 4 }

export function EffectsSection({ editor, disabled }: Props) {
  const text = useFolioText()
  const t = text.frames
  const ds = editor.selection().map((l) => l.frame.domain)
  const shadows = ds.map((d) => d.shadow).filter((s): s is FrameShadow => !!s)
  const put = (change: Partial<FrameShadow>) => void setFrames(editor, (d) => ({ shadow: { ...(d.shadow ?? NEW_SHADOW), ...change } }), editor.text.effects)
  const measure = (key: 'x' | 'y' | 'blur', label: string) => <Measure label={label} unit="pt" min={key === 'blur' ? 0 : undefined} disabled={disabled} value={commonValue(shadows, (s) => s[key])} onCommit={(v) => put({ [key]: v })} />
  return (
    <Section title={t.effects}>
      <Select label={t.blend} disabled={disabled} value={commonValue(ds, (d) => d.blend)} options={W3C_BLEND_MODES.map((value) => ({ value, label: t.blends[value] ?? value }))} onChange={(blend) => void setFrames(editor, { blend }, editor.text.effects)} />
      <Toggle label={t.shadow} disabled={disabled} on={shadows.length > 0 && shadows.length === ds.length} onChange={(on) => void setFrames(editor, (d) => ({ shadow: on ? (d.shadow ?? NEW_SHADOW) : null }), editor.text.effects)} />
      {shadows.length > 0 && (
        <>
          <Paint editor={editor} label={t.shadowColor} disabled={disabled} color={shadows[0].color} onChange={(color) => color && put({ color })} />
          <Pair>
            {measure('x', t.shadowX)}
            {measure('y', t.shadowY)}
            {measure('blur', t.blur)}
            <Num label={t.shadowOpacity} suffix="%" min={0} max={100} disabled={disabled} value={commonValue(shadows, (s) => Math.round(s.opacity * 100))} onCommit={(v) => put({ opacity: v / 100 })} />
          </Pair>
        </>
      )}
    </Section>
  )
}
