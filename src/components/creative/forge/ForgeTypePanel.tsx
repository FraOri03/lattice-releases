import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { nid } from '@/lib/id'
import { fontsEpoch, onFontsChanged, requestFamilies } from '@/lib/creative/modes/forge/computed/textEngine'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { editedText, formatText, formatTextParagraphs, imageTypeStyles, replaceFont, selectedTexts, setImageTypeStyles, textOverflows, typeInText } from '@/lib/creative/modes/forge/editor/textEditing'
import { setText, type VectorWords } from '@/lib/creative/modes/forge/editor/vectorLayers'
import { isTextLayer, type ForgeLayer } from '@/lib/creative/modes/forge/model/types'
import type { ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'
import { creativeFonts, registerBundledFaces } from '@/lib/creative/services/fonts'
import { faceFeatures, faceUnicodes } from '@/lib/creative/services/harfbuzz'
import { projectFonts } from '@/lib/creative/services/projectFonts'
import type { SpanAttributes } from '@/lib/creative/services/richText'
import { EMPTY_TYPE_STYLES, type CharacterAttributes, type TypeStyles } from '@/lib/creative/services/typeStyles'
import { CharacterPanel, FontsSection, GlyphsSection, ParagraphPanel, TypeCheck, TypeNumber, TypePreview, TypeSection, TypeSelect, TypeStylesSection, useTypeText } from '../type/TypePanels'
import { ProjectStylesSection } from '../type/ProjectStyles'
import { fontChoices, readType, useCssFamily } from '../type/typeReading'
import { useForgeText } from './useForgeText'

/** The history's words for shapes and text. */
export function vectorWords(text: ForgeCatalog): VectorWords {
  const v = text.vector
  return {
    newShape: v.history.newShape,
    editShape: v.history.editShape,
    newText: v.history.newText,
    editText: v.history.editText,
    selectFromPath: v.history.selectFromPath,
    pastePath: v.history.pastePath,
    shapeName: (kind) => v.shapes[kind],
    textName: v.textName,
  }
}

/**
 * Forge's Typography panel (28.11): the suite's type panels, the very ones
 * Trace shows, filled from what is being set here — the characters selected in
 * the text being edited, the caret (then a change applies to what is typed
 * next), the text layers selected, or the next text made.
 */
export function ForgeTypePanel({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  const t = useTypeText()
  const text = useForgeText()
  const words = vectorWords(text)
  useSyncExternalStore(
    (fn) => editor.subscribe(fn),
    () => editor.panelVersion(),
  )
  // resolved again when the engine or a face arrives
  const epoch = useSyncExternalStore(onFontsChanged, fontsEpoch)
  registerBundledFaces()
  const [message, setMessage] = useState<string | null>(null)
  const payload = editor.payload
  const styles = payload ? imageTypeStyles(payload) : EMPTY_TYPE_STYLES
  const edited = editedText(editor)
  const targets = selectedTexts(editor)
  const r = readType({ styles, edited: edited && { content: edited.spec.content, caret: edited.caret }, texts: targets.map((x) => x.spec.content), defaults: editor.textDefaults })
  const { family, weight, italic } = r.character
  const face = creativeFonts.resolve({ family, weight, italic }).resolved
  const features = useMemo(() => new Set(faceFeatures(face)), [face, epoch])
  const cssFamily = useCssFamily(face)
  const sampleStyle: CSSProperties | undefined = cssFamily ? { fontFamily: cssFamily, fontVariationSettings: face.weightRange ? `'wght' ${weight}` : undefined } : undefined
  const choices = fontChoices()

  useEffect(() => {
    void projectFonts.activate(editor.projectId)
  }, [editor.projectId])
  useEffect(() => {
    requestFamilies([family])
  }, [family])

  const setStyles = (next: TypeStyles) => setImageTypeStyles(editor, next, words)
  const character = () => {
    const { cs: _cs, p: _p, ps: _ps, ...own } = r.character as CharacterAttributes & SpanAttributes
    return own
  }
  const createStyle = (kind: 'paragraph' | 'character') => {
    const id = nid('tsty')
    const n = styles[kind].length + 1
    if (kind === 'character') {
      setStyles({ ...styles, character: [...styles.character, { id, name: t.styleName(n), basedOn: null, attributes: character() }] })
      formatText(editor, { cs: id }, words)
    } else {
      setStyles({ ...styles, paragraph: [...styles.paragraph, { id, name: t.styleName(n), basedOn: null, paragraph: r.paragraph, character: character() }] })
      formatTextParagraphs(editor, { ps: id, p: {}, clearP: true }, words)
    }
  }
  const redefine = (kind: 'paragraph' | 'character', id: string) =>
    setStyles(
      kind === 'character'
        ? { ...styles, character: styles.character.map((s) => (s.id === id ? { ...s, attributes: character() } : s)) }
        : { ...styles, paragraph: styles.paragraph.map((s) => (s.id === id ? { ...s, paragraph: r.paragraph, character: character() } : s)) },
    )
  const remove = (kind: 'paragraph' | 'character', id: string) =>
    setStyles(
      kind === 'character'
        ? { ...styles, character: styles.character.filter((s) => s.id !== id).map((s) => (s.basedOn === id ? { ...s, basedOn: null } : s)) }
        : { ...styles, paragraph: styles.paragraph.filter((s) => s.id !== id).map((s) => (s.basedOn === id ? { ...s, basedOn: null } : s)) },
    )

  const families = choices.map((c) => c.family)
  const layers = Object.values(payload?.tree.objects ?? {}).filter((l) => isTextLayer(l))
  const absent = new Map<string, number>()
  for (const l of layers) if (isTextLayer(l)) for (const f of new Set(l.domain.text.content.map((s) => s.attributes?.family))) if (f && !families.includes(f)) absent.set(f, (absent.get(f) ?? 0) + 1)
  const missing = [...absent].map(([family, count]) => ({ family, count }))
  const single = edited?.spec ?? (targets.length === 1 ? targets[0].spec : null)
  return (
    <div className="flex flex-col gap-3">
      {r.scope === 'defaults' && <p className="text-[10px] text-muted">{t.forNewText}</p>}
      {single && textOverflows(single) && (
        <p role="status" className="text-[10px] text-ink">
          {text.vector.text.overflow}
        </p>
      )}
      <TypePreview character={r.character} characterMixed={r.characterMixed} paragraph={r.paragraph} paragraphMixed={r.paragraphMixed} fonts={choices} sampleStyle={sampleStyle} />
      <CharacterPanel value={r.character} mixed={r.characterMixed} fonts={choices} features={features} readOnly={readOnly} onChange={(c) => formatText(editor, c, words)} />
      <ParagraphPanel value={r.paragraph} mixed={r.paragraphMixed} readOnly={readOnly} onChange={(p) => formatTextParagraphs(editor, { p }, words)} />
      <TypeStylesSection
        paragraphStyles={styles.paragraph}
        characterStyles={styles.character}
        currentParagraph={r.ps}
        currentCharacter={r.cs}
        // the image's styles live in its texts: with none, there is nothing to keep one
        readOnly={readOnly || !layers.length}
        onApply={(kind, id) => (kind === 'character' ? formatText(editor, { cs: id }, words) : formatTextParagraphs(editor, { ps: id }, words))}
        onCreate={createStyle}
        onRedefine={redefine}
        onDelete={remove}
      />
      <ProjectStylesSection projectId={editor.projectId} styles={styles} readOnly={readOnly} canTake={layers.length > 0} onStyles={setStyles} />
      <GlyphsSection codePoints={faceUnicodes(face)} cssFamily={cssFamily} disabled={readOnly || !edited} onInsert={(ch) => typeInText(editor, ch, words)} />
      <FontsSection
        missing={missing}
        families={families}
        readOnly={readOnly}
        message={message}
        onReplace={(from, to) => replaceFont(editor, from, to, words)}
        onAdd={async (file) => {
          const added = await projectFonts.add(editor.projectId, await file.arrayBuffer(), file.name)
          setMessage(added ? t.fontAdded(added.family) : t.fontRejected)
        }}
      />
    </div>
  )
}

/** Where a path's text runs along its path, which side of it, how far from it. */
export function PathTextSection({ editor, layer, readOnly }: { editor: ForgeEditor; layer: ForgeLayer; readOnly: boolean }) {
  const text = useForgeText()
  const v = text.vector.path
  if (!isTextLayer(layer) || layer.domain.text.mode !== 'path' || !layer.domain.text.path) return null
  const path = layer.domain.text.path
  const set = (change: Partial<typeof path>) => setText(editor, layer.id, { path: { ...path, ...change } }, vectorWords(text), false)
  return (
    <TypeSection title={v.title}>
      <div className="grid grid-cols-2 gap-x-2 gap-y-2.5">
        <TypeNumber label={v.start} value={Math.round(path.start * 100)} min={0} suffix="%" disabled={readOnly} onCommit={(n) => n !== 'auto' && set({ start: Math.min(100, n) / 100 })} />
        <TypeNumber label={v.end} value={Math.round(path.end * 100)} min={0} suffix="%" disabled={readOnly} onCommit={(n) => n !== 'auto' && set({ end: Math.min(100, n) / 100 })} />
        <TypeNumber label={v.spacing} value={path.spacing} suffix="px" disabled={readOnly} onCommit={(n) => n !== 'auto' && set({ spacing: n })} />
        <TypeNumber label={v.offset} value={path.offset} suffix="px" disabled={readOnly} onCommit={(n) => n !== 'auto' && set({ offset: n })} />
        <TypeSelect label={v.align} value={path.align} disabled={readOnly} options={(['baseline', 'ascender', 'descender', 'center'] as const).map((a) => ({ value: a, label: v.aligns[a] }))} onChange={(align) => set({ align })} />
        <div className="flex min-w-0 flex-col justify-end">
          <TypeCheck label={v.flip} level checked={path.flip} disabled={readOnly} onChange={(flip) => set({ flip })} />
        </div>
      </div>
    </TypeSection>
  )
}
