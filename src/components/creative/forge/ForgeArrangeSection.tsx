import { useEffect, useRef, useState } from 'react'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { ALIGN_EDGES, alignLayer, canArrange, fitInto, flipAbout, layerAngle, placedBounds, sizeTo, transformLayer, turnAbout, turnTo, type ArrangeWords } from '@/lib/creative/modes/forge/editor/arrange'
import { beginTransform, commitTransform, setTransformMatrix } from '@/lib/creative/modes/forge/editor/transformSession'
import type { ForgeLayer } from '@/lib/creative/modes/forge/model/types'
import type { ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'
import { useForgeText } from './useForgeText'
import { CommitField, IconButtons, Row, SectionTitle, SliderField, ToggleRow } from './forgeControls'
import { vectorWords } from './ForgeTypePanel'

/**
 * Where a layer is, how large, at what angle, and what it lines up with
 * (2026-12-31): the top of the owner's "Livello pixel" and "Oggetto avanzato"
 * panels. The numbers are the canvas's own; the icons are the acts the handles
 * would take several drags for.
 */

const arrangeWords = (text: ForgeCatalog): ArrangeWords => ({ transform: text.visual.transformStep, vector: vectorWords(text) })

const hundredths = (v: number) => Math.round(v * 100) / 100
const degrees = (v: number) => `${Math.round(v * 10) / 10}°`

/** An angle for a layer with none of its own: shown while it turns, zero again once its pixels are. */
function PixelRotation({ editor, layer, disabled }: { editor: ForgeEditor; layer: ForgeLayer; disabled: boolean }) {
  const text = useForgeText()
  const [angle, setAngle] = useState(0)
  // the session opens once, on the first move; what the slider says meanwhile is put on it when it is open
  const session = useRef<{ id: string; ready: Promise<boolean>; angle: number } | null>(null)
  const settle = () => {
    const s = session.current
    if (!s) return
    session.current = null
    void s.ready.then(async (ok) => {
      if (ok && editor.transform?.layerId === s.id) await commitTransform(editor, text.visual.transformStep)
      setAngle(0)
    })
  }
  // the panel gone, or another layer: what was being turned is finished, never left hanging
  const finish = useRef(settle)
  finish.current = settle
  useEffect(() => () => finish.current(), [layer.id])
  const turn = (v: number) => {
    setAngle(v)
    if (!session.current) {
      if (editor.transform) return
      session.current = { id: layer.id, ready: beginTransform(editor), angle: v }
    }
    const s = session.current
    s.angle = v
    void s.ready.then((ok) => {
      const t = editor.transform
      if (ok && t && t.layerId === s.id) setTransformMatrix(editor, turnAbout(s.angle, t.sourceRect))
    })
  }
  return <SliderField label={text.fields.rotation} value={angle} min={-180} max={180} disabled={disabled} format={degrees} onChange={turn} onSettle={settle} />
}

export function ArrangeSection({ editor, layer, readOnly }: { editor: ForgeEditor; layer: ForgeLayer; readOnly: boolean }) {
  const text = useForgeText()
  const f = text.fields
  const v = text.visual
  const [keep, setKeep] = useState(true)
  const p = editor.payload
  const bounds = placedBounds(editor, layer)
  if (!p) return null
  if (!bounds) return layer.domain.type === 'forge.pixel' ? <p className="text-[11px] text-muted">{text.properties.empty}</p> : null
  const words = arrangeWords(text)
  const movable = !readOnly && !layer.flags.locked && !layer.domain.locks.position
  const able = !readOnly && canArrange(editor, layer)
  const angle = layerAngle(layer)
  const move = (dx: number, dy: number) => movable && void editor.moveLayerBy(layer.id, dx, dy)
  const resize = (width: number, height: number) => able && void transformLayer(editor, layer.id, sizeTo(width, height, bounds), words)
  const isText = layer.domain.type === 'forge.text'
  return (
    <>
      {/* a text's own section has its origin, its size and its angle */}
      {!isText && (
        <>
          <Row>
            <CommitField label={f.positionX} value={hundredths(bounds.x)} unit="px" disabled={!movable} onCommit={(x) => move(x - bounds.x, 0)} />
            <CommitField label={f.positionY} value={hundredths(bounds.y)} unit="px" disabled={!movable} onCommit={(y) => move(0, y - bounds.y)} />
          </Row>
          <Row>
            <CommitField label={f.width} value={hundredths(bounds.width)} unit="px" min={1} max={30000} disabled={!able} onCommit={(w) => resize(w, keep ? (bounds.height * w) / bounds.width : bounds.height)} />
            <CommitField label={f.height} value={hundredths(bounds.height)} unit="px" min={1} max={30000} disabled={!able} onCommit={(h) => resize(keep ? (bounds.width * h) / bounds.height : bounds.width, h)} />
          </Row>
          {angle === null ? (
            <PixelRotation editor={editor} layer={layer} disabled={!able} />
          ) : (
            <SliderField label={f.rotation} value={angle} min={-180} max={180} disabled={!able} format={degrees} onChange={(d) => turnTo(editor, layer, d, words)} />
          )}
          <ToggleRow label={f.keepProportions} on={keep} onChange={setKeep} />
        </>
      )}
      <SectionTitle>{v.align.title}</SectionTitle>
      <IconButtons label={v.align.title} items={ALIGN_EDGES.map((edge) => ({ id: edge, icon: `forge.align.${edge}`, label: v.align[edge], disabled: !movable, onClick: () => void alignLayer(editor, layer.id, edge) }))} />
      {!isText && (
        <IconButtons
          label={v.transformStep}
          items={[
            { id: 'flipH', icon: 'forge.ui.flipH', label: v.flipH, disabled: !able, onClick: () => void transformLayer(editor, layer.id, flipAbout('horizontal', bounds), words) },
            { id: 'flipV', icon: 'forge.ui.flipV', label: v.flipV, disabled: !able, onClick: () => void transformLayer(editor, layer.id, flipAbout('vertical', bounds), words) },
            { id: 'fit', icon: 'forge.ui.fit', label: v.fit, disabled: !able, onClick: () => void transformLayer(editor, layer.id, fitInto(p.canvas, bounds), words) },
          ]}
        />
      )}
    </>
  )
}
