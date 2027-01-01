import { pieceOf } from '@/lib/creative/modes/folio/layout/standing'
import { commonValue } from '@/lib/creative/modes/folio/editor/common'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { convertFrames, fitSelection, linkTargets, readFrame, setFrames, threadInto, writeFrame, type FrameReading } from '@/lib/creative/modes/folio/editor/frames'
import { frameTitle } from '@/lib/creative/modes/folio/editor/describe'
import { runFolioCommand } from '@/lib/creative/modes/folio/editor/commands'
import { evenSides } from '@/lib/creative/modes/folio/model/document'
import { threadOf, unlinkAfter } from '@/lib/creative/modes/folio/model/threads'
import type { FrameDomain, FrameImage, FrameText, PageSides } from '@/lib/creative/modes/folio/model/types'
import { Action, Measure, Note, Num, optionsOf, Paint, Pair, Panel, Section, Select, Toggle, Words } from './folioFields'
import { PictureFacts } from './FolioPicturePanels'
import { AnchorSection, EffectsSection, FrameShapeSection, GradientFill } from './FolioFrameSections'
import { useFolio, useFolioText } from './useFolioText'

/** Everything about the frames selected (29.3), as the frame "Cornice di testo" lays it out: where they are, what is in them, how text goes round them. */
export function FolioFramePanel({ editor, readOnly, onPlace }: { editor: FolioEditor; readOnly: boolean; onPlace: () => void }) {
  useFolio(editor)
  const text = useFolioText()
  const f = text.frame
  const c = text.common
  // a story being typed shows its frame's settings
  const located = editor.selection()
  if (!located.length) return <Note>{f.nothing}</Note>
  const unit = editor.unit
  const ids = located.map((l) => l.frame.id)
  const disabled = readOnly || located.every((l) => l.frame.flags.locked)
  const ds = located.map((l) => l.frame.domain)
  const at = located.map((l) => readFrame(l.frame))
  const place = (key: keyof FrameReading) => ({ value: commonValue(at, (r) => r[key]), disabled, onCommit: (v: number) => void writeFrame(editor, ids, { [key]: v }) })
  const put = (change: Partial<FrameDomain>, label = editor.text.frame) => void setFrames(editor, change, label)
  const texts = ds.map((d) => d.text).filter((t): t is FrameText => !!t)
  const images = ds.map((d) => d.image).filter((i): i is FrameImage => !!i)
  const allText = texts.length === ds.length
  const setText = (change: Partial<FrameText>) => void setFrames(editor, (d) => (d.text ? { text: { ...d.text, ...change } } : {}), editor.text.text)
  const setImage = (change: Partial<FrameImage>) => void setFrames(editor, (d) => (d.image ? { image: { ...d.image, ...change } } : {}), editor.text.image)
  const only = located.length === 1 ? located[0] : null
  return (
    <Panel>
      <p className="flex items-center justify-between gap-2">
        <span className="truncate font-medium">{only ? frameTitle(editor, only.frame) : f.many(located.length)}</span>
        {only && editor.scope.kind === 'document' && <span className="flex-none text-[11px] text-muted">{c.page(only.placed.label)}</span>}
      </p>
      <Pair>
        <Measure label={c.x} unit={unit} {...place('x')} />
        <Measure label={c.y} unit={unit} {...place('y')} />
        <Measure label={c.width} unit={unit} min={1} {...place('width')} />
        <Measure label={c.height} unit={unit} min={1} {...place('height')} />
        <Num label={c.angle} suffix="°" angle {...place('angle')} />
        <Select label={f.content} disabled={disabled} value={commonValue(ds, (d) => d.content)} options={optionsOf(f.contents)} onChange={(v) => void convertFrames(editor, ids, v)} />
      </Pair>
      {allText && (
        <>
          <Pair>
            <Num label={c.columns} min={1} max={40} disabled={disabled} value={commonValue(texts, (t) => t.columns)} onCommit={(v) => setText({ columns: Math.round(v) })} />
            <Measure label={c.gutter} unit={unit} min={0} disabled={disabled} value={commonValue(texts, (t) => t.gutter)} onCommit={(v) => setText({ gutter: v })} />
          </Pair>
          <Insets label={f.insets} unit={unit} disabled={disabled} sides={texts.map((t) => t.insets)} onChange={(sides) => void setFrames(editor, (d) => (d.text ? { text: { ...d.text, insets: { ...d.text.insets, ...sides } } } : {}), editor.text.text)} />
          <Select label={f.align} disabled={disabled} value={commonValue(texts, (t) => t.align)} options={optionsOf(f.aligns)} onChange={(align) => setText({ align })} />
          <Pair>
            <Select label={f.firstBaseline} disabled={disabled} value={commonValue(texts, (t) => t.firstBaseline)} options={optionsOf(f.firstBaselines)} onChange={(firstBaseline) => setText({ firstBaseline })} />
            <Measure label={f.firstMin} unit={unit} min={0} disabled={disabled} value={commonValue(texts, (t) => t.firstBaselineMin)} onCommit={(firstBaselineMin) => setText({ firstBaselineMin })} />
          </Pair>
          <Toggle label={f.ignoreWrap} disabled={disabled} on={texts.every((t) => t.ignoreWrap)} onChange={(ignoreWrap) => setText({ ignoreWrap })} />
          {only && <Thread editor={editor} id={only.frame.id} readOnly={disabled} />}
        </>
      )}
      {(images.length > 0 || ds.every((d) => d.content === 'image')) && (
        <Section title={f.image}>
          {only && <Action icon="folio.tool.imageFrame" label={images.length ? f.replace : f.place} disabled={disabled} onClick={onPlace} />}
          {images.length > 0 && (
            <>
              <div className="flex flex-wrap gap-1">
                {(['fill', 'fit', 'stretch', 'center'] as const).map((fit) => (
                  <Action key={fit} label={f.fits[fit]} disabled={disabled} onClick={() => void fitSelection(editor, fit)} />
                ))}
                <Action label={text.commands.fitFrame} disabled={disabled} onClick={() => void fitSelection(editor, 'frame')} />
              </div>
              <Select label={f.autoFit} disabled={disabled} value={commonValue(images, (i) => i.autoFit)} options={optionsOf(f.fits)} onChange={(autoFit) => setImage({ autoFit })} />
              <Num label={f.scale} suffix="%" min={0.1} disabled={disabled} value={commonValue(images, (i) => (i.scaleX * 100 * 300) / 72)} onCommit={(v) => setImage({ scaleX: ((v / 100) * 72) / 300, scaleY: ((v / 100) * 72) / 300, autoFit: 'none' })} />
              <PictureFacts editor={editor} disabled={disabled} />
              {only && images[0] && <Words label={f.alt} disabled={disabled} value={images[0].alt} onCommit={(alt) => setImage({ alt })} />}
            </>
          )}
        </Section>
      )}
      <FrameShapeSection editor={editor} disabled={disabled} />
      <AnchorSection editor={editor} disabled={disabled} />
      <Section title={f.wrap}>
        <Select label={f.wrap} disabled={disabled} value={commonValue(ds, (d) => d.wrap.mode)} options={optionsOf(f.wraps)} onChange={(mode) => void setFrames(editor, (d) => ({ wrap: { ...d.wrap, mode } }), editor.text.wrap)} />
        {ds.some((d) => d.wrap.mode === 'box' || d.wrap.mode === 'contour') && <Select label={text.pictures.side} disabled={disabled} value={commonValue(ds, (d) => d.wrap.side)} options={optionsOf(text.pictures.sides)} onChange={(side) => void setFrames(editor, (d) => ({ wrap: { ...d.wrap, side } }), editor.text.wrap)} />}
        {ds.some((d) => d.wrap.mode !== 'none') && <Insets label={c.gutter} unit={unit} disabled={disabled} sides={ds.map((d) => d.wrap.offsets)} onChange={(sides) => void setFrames(editor, (d) => ({ wrap: { ...d.wrap, offsets: { ...d.wrap.offsets, ...sides } } }), editor.text.wrap)} />}
      </Section>
      <Section title={f.appearance}>
        <Paint editor={editor} label={f.fill} disabled={disabled} color={ds[0].fill} onChange={(fill) => put({ fill }, editor.text.appearance)} />
        <GradientFill editor={editor} disabled={disabled} />
        <Paint editor={editor} label={f.stroke} disabled={disabled} color={ds[0].stroke} onChange={(stroke) => void setFrames(editor, (d) => ({ stroke, strokeWidth: d.strokeWidth || 1 }), editor.text.appearance)} />
        <Pair>
          <Measure label={f.strokeWidth} unit="pt" min={0} disabled={disabled} value={commonValue(ds, (d) => d.strokeWidth)} onCommit={(strokeWidth) => put({ strokeWidth }, editor.text.appearance)} />
          <Num label={f.opacity} suffix="%" min={0} max={100} disabled={disabled} value={commonValue(ds, (d) => Math.round(d.opacity * 100))} onCommit={(v) => put({ opacity: v / 100 }, editor.text.appearance)} />
        </Pair>
      </Section>
      <EffectsSection editor={editor} disabled={disabled} />
    </Panel>
  )
}

/** Four distances; the first sets all four while they are the same. */
function Insets({ label, unit, sides, disabled, onChange }: { label: string; unit: FolioEditor['unit']; sides: readonly PageSides[]; disabled: boolean; onChange: (sides: Partial<PageSides>) => void }) {
  const c = useFolioText().common
  const field = (name: string, key: keyof PageSides) => (
    <Measure label={name} unit={unit} min={0} disabled={disabled} value={commonValue(sides, (s) => s[key])} onCommit={(v) => onChange({ [key]: v })} />
  )
  const even = commonValue(sides, (s) => (s.top === s.bottom && s.top === s.inside && s.top === s.outside ? s.top : NaN))
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="sr-only">{label}</legend>
      <Measure label={label} unit={unit} min={0} disabled={disabled} value={even !== null && Number.isFinite(even) ? even : null} onCommit={(v) => onChange(evenSides(v))} />
      <Pair>
        {field(c.top, 'top')}
        {field(c.bottom, 'bottom')}
        {field(c.left, 'inside')}
        {field(c.right, 'outside')}
      </Pair>
    </fieldset>
  )
}

/** Where a frame is in its story's thread, and whether the story fits. */
function Thread({ editor, id, readOnly }: { editor: FolioEditor; id: string; readOnly: boolean }) {
  const text = useFolioText()
  const f = text.frame
  const l = editor.locate(id)!
  const item = editor.layout.items(l.placed).find((i) => i.frame.id === id)
  const t = item && editor.layout.textOf(l.placed, item)
  // a table its text divides goes on where the text does
  if (!t || pieceOf(item.frame)) return null
  // where the thread goes on is the frames' own order: no text is set to know it
  const next = l.frame.domain.override?.keys.includes('story') === false ? undefined : threadOf(editor.payload!.tree, t.storyId)[t.position + 1]
  const page = next && editor.locate(next.id)?.placed.label
  const targets = next ? [] : linkTargets(editor, id)
  const named = (to: string) => {
    const q = editor.locate(to)
    return q ? `${frameTitle(editor, q.frame)} · ${text.common.page(q.placed.label)}` : ''
  }
  return (
    <Section title={f.flow}>
      <p className="flex items-center justify-between gap-2">
        <span>{f.frameOf(t.position + 1, t.count)}</span>
        {page && <span className="text-[11px] text-muted">{f.goesTo(page)}</span>}
      </p>
      {t.overset && (
        <p role="status" className="text-[11px] text-ink">
          {f.overset}
        </p>
      )}
      <Select
        label={f.continuesIn}
        disabled={readOnly || (!next && !targets.length)}
        value={next?.id ?? ''}
        options={[{ value: '', label: f.continuesNowhere }, ...(next ? [{ value: next.id, label: named(next.id) }] : targets.map((q) => ({ value: q.frame.id, label: named(q.frame.id) })))]}
        onChange={(to) => {
          if (!to) return void editor.apply(unlinkAfter(editor.payload!, id), editor.text.unlink)
          editor.threading = id
          threadInto(editor, { id: to })
          editor.select([id])
        }}
      />
      <div className="flex flex-wrap gap-1">
        <Action
          icon="folio.tool.thread"
          label={f.link}
          disabled={readOnly}
          onClick={() => {
            editor.threading = id
            editor.touch()
          }}
        />
        <Action icon="folio.unlink" label={f.unlink} disabled={readOnly || !next} onClick={() => void editor.apply(unlinkAfter(editor.payload!, id), editor.text.unlink)} />
        <Action icon="folio.autoflow" label={f.autoflow} disabled={readOnly || !t.overset || editor.scope.kind === 'master'} onClick={() => void runFolioCommand(editor, 'folio.autoflow', true)} />
      </div>
    </Section>
  )
}
