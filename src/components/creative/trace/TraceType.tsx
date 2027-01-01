import { memo, useEffect, useMemo, useState, type CSSProperties } from 'react'
import { nid } from '@/lib/id'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { missingFonts, replaceFont, selectedTextObjects } from '@/lib/creative/modes/trace/editor/typeOps'
import { ProjectStylesSection } from '../type/ProjectStyles'
import { fontsEpoch, requestFaces, typeStylesOf } from '@/lib/creative/modes/trace/model/text'
import type { TextDomain } from '@/lib/creative/modes/trace/model/types'
import { creativeFonts, registerBundledFaces } from '@/lib/creative/services/fonts'
import { faceFeatures, faceUnicodes } from '@/lib/creative/services/harfbuzz'
import { projectFonts } from '@/lib/creative/services/projectFonts'
import type { SpanAttributes } from '@/lib/creative/services/richText'
import {
  EMPTY_TYPE_STYLES,
  type CharacterAttributes,
  type ParagraphAttributes,
  type TypeStyles,
} from '@/lib/creative/services/typeStyles'
import { HyphenationSection, JustificationSection } from '../type/ComposePanels'
import {
  CharacterPanel,
  FontsSection,
  GlyphsSection,
  ParagraphPanel,
  TypeCheck,
  TypeNumber,
  TypePreview,
  TypeSection,
  TypeSelect,
  TypeStylesSection,
  useTypeText,
  type CharacterChange,
} from '../type/TypePanels'
import { fontChoices, readType, useCssFamily } from '../type/typeReading'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

/**
 * Trace's Typography panel (26.8): the shared type panels, filled from what
 * is being set — the selection inside the text being edited, the caret (then
 * a change applies to what is typed next), the text objects selected, or,
 * with nothing selected, the next text made.
 */

export const TraceTypePanel = memo(function TraceTypePanel({ editor, readOnly = false }: { editor: TraceEditor; readOnly?: boolean }) {
  const { tt } = useTraceText()
  const t = useTypeText()
  usePanelVersion(editor)
  // 37.5: the faces that ship with the app are on offer before any text has
  // been laid out — until then a drawing with no text listed Inter as missing.
  // Registering is idempotent, so the first render already has them.
  registerBundledFaces()
  const [message, setMessage] = useState<string | null>(null)
  const payload = editor.payload
  const styles = payload ? typeStylesOf(payload.tree) : EMPTY_TYPE_STYLES
  const edited = editor.editedText()
  const r = readType({
    styles,
    edited: editor.textEdit && edited ? { content: edited.domain.content, caret: editor.textEdit } : null,
    texts: editor.selectedTexts().map((o) => (o.domain as TextDomain).content),
    defaults: editor.textDefaults,
  })
  // resolved again when a face or HarfBuzz arrives: the face the panel first saw may have been a fallback
  const epoch = fontsEpoch()
  const face = useMemo(
    () => creativeFonts.resolve({ family: r.character.family, weight: r.character.weight, italic: r.character.italic }).resolved,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the epoch is what changes underneath
    [r.character.family, r.character.weight, r.character.italic, epoch],
  )
  const features = useMemo(() => new Set(faceFeatures(face)), [face])
  const cssFamily = useCssFamily(face)
  // 37.5: the quick preview set in the face itself, at the weight asked of a variable one
  const sampleStyle: CSSProperties | undefined = cssFamily
    ? { fontFamily: cssFamily, fontVariationSettings: face.weightRange ? `'wght' ${r.character.weight}` : undefined }
    : undefined
  const choices = fontChoices()
  const missing = payload ? missingFonts(payload) : []
  const h = editor.text.history

  // the project's own fonts, registered when the panel first shows
  useEffect(() => {
    void projectFonts.activate(editor.projectId)
  }, [editor.projectId])
  // 37.5: the faces the panel shows, ready though no text has been laid out yet
  useEffect(() => {
    requestFaces([r.character.family])
  }, [r.character.family])

  const onChar = (change: CharacterChange) => editor.formatText(change)
  const onPara = (change: Partial<ParagraphAttributes>) => editor.formatParagraph({ p: change })

  const setStyles = (next: TypeStyles) => editor.commit({ op: 'setTypeStyles', typeStyles: next }, h.typeStyles)
  const createStyle = (kind: 'paragraph' | 'character') => {
    const id = nid('tsty')
    const n = (kind === 'paragraph' ? styles.paragraph.length : styles.character.length) + 1
    const { cs: _cs, p: _p, ps: _ps, ...character } = r.character as CharacterAttributes & SpanAttributes
    if (kind === 'character') {
      setStyles({ ...styles, character: [...styles.character, { id, name: t.styleName(n), basedOn: null, attributes: character }] })
      editor.formatText({ cs: id })
    } else {
      setStyles({ ...styles, paragraph: [...styles.paragraph, { id, name: t.styleName(n), basedOn: null, paragraph: r.paragraph, character }] })
      editor.formatParagraph({ ps: id, p: {}, clearP: true })
    }
  }
  const redefine = (kind: 'paragraph' | 'character', id: string) => {
    const { cs: _cs, p: _p, ps: _ps, ...character } = r.character as CharacterAttributes & SpanAttributes
    if (kind === 'character') setStyles({ ...styles, character: styles.character.map((s) => (s.id === id ? { ...s, attributes: character } : s)) })
    else setStyles({ ...styles, paragraph: styles.paragraph.map((s) => (s.id === id ? { ...s, paragraph: r.paragraph, character } : s)) })
  }
  const remove = (kind: 'paragraph' | 'character', id: string) => {
    // a deleted style's text keeps how it looks: its characters are its own again
    if (kind === 'character') setStyles({ ...styles, character: styles.character.filter((s) => s.id !== id).map((s) => (s.basedOn === id ? { ...s, basedOn: null } : s)) })
    else setStyles({ ...styles, paragraph: styles.paragraph.filter((s) => s.id !== id).map((s) => (s.basedOn === id ? { ...s, basedOn: null } : s)) })
  }

  const scopeLine = r.scope === 'defaults' ? t.forNewText : null
  const texts = selectedTextObjects(payload ?? { tree: { objects: {} } } as never, editor.selection)
  const pathText = !editor.textEdit && texts.length === 1 && (texts[0].domain as TextDomain).kind === 'path' ? texts[0] : null
  const shape = editor.editedText()?.shape

  return (
    <div className="flex flex-col gap-3">
      {scopeLine && <p className="text-[10px] text-muted">{scopeLine}</p>}
      {shape?.layout.pending && <p role="status" className="text-[10px] text-muted">{tt.text.pending}</p>}
      {shape && shape.layout.fallbackCharacters > 0 && <p className="text-[10px] text-muted">{tt.text.fallback(shape.layout.fallbackCharacters)}</p>}
      {shape?.overflow && <p role="status" className="text-[10px] text-ink">{tt.text.overflow}</p>}
      {/* 37.5: the v4 frame opens the panel on what the text will look like */}
      <TypePreview
        character={r.character}
        characterMixed={r.characterMixed}
        paragraph={r.paragraph}
        paragraphMixed={r.paragraphMixed}
        fonts={choices}
        sampleStyle={sampleStyle}
      />
      <CharacterPanel value={r.character} mixed={r.characterMixed} fonts={choices} features={features} readOnly={readOnly} onChange={onChar} />
      <ParagraphPanel value={r.paragraph} mixed={r.paragraphMixed} readOnly={readOnly} onChange={onPara} />
      <JustificationSection value={r.paragraph} mixed={r.paragraphMixed} readOnly={readOnly} onChange={onPara} />
      <HyphenationSection value={r.paragraph} mixed={r.paragraphMixed} language={r.character.language} readOnly={readOnly} onChange={onPara} />
      {pathText && <PathOptions editor={editor} id={pathText.id} readOnly={readOnly} />}
      <TypeStylesSection
        paragraphStyles={styles.paragraph}
        characterStyles={styles.character}
        currentParagraph={r.ps}
        currentCharacter={r.cs}
        readOnly={readOnly}
        onApply={(kind, id) => (kind === 'character' ? editor.formatText({ cs: id }) : editor.formatParagraph({ ps: id }))}
        onCreate={createStyle}
        onRedefine={redefine}
        onDelete={remove}
      />
      <ProjectStylesSection projectId={editor.projectId} styles={styles} readOnly={readOnly} onStyles={setStyles} />
      <GlyphsSection codePoints={faceUnicodes(face)} cssFamily={cssFamily} disabled={readOnly || !editor.textEdit} onInsert={(ch) => editor.typeText(ch)} />
      <FontsSection
        missing={missing}
        families={choices.map((c) => c.family)}
        readOnly={readOnly}
        message={message}
        onReplace={(from, to) => payload && editor.applyEdit(replaceFont(payload, from, to), h.replaceFont)}
        onAdd={async (file) => {
          const bytes = await file.arrayBuffer()
          const added = await projectFonts.add(editor.projectId, bytes, file.name)
          setMessage(added ? t.fontAdded(added.family) : t.fontRejected)
        }}
      />
    </div>
  )
})

/** A path text's options: where it runs along the path, which side, how far. */
function PathOptions({ editor, id, readOnly }: { editor: TraceEditor; id: string; readOnly?: boolean }) {
  const { tt } = useTraceText()
  const o = editor.payload?.tree.objects[id]
  if (!o || o.domain.type !== 'trace.text' || !o.domain.path) return null
  const d = o.domain
  const path = d.path!
  const set = (change: Partial<typeof path>) => editor.commit({ op: 'setDomain', entries: [{ id, domain: { ...d, path: { ...path, ...change } } }] }, editor.text.history.textFormat)
  return (
    // 37.5: a card of the panel, its fields and toggle as the v4 frame draws the others
    <TypeSection title={tt.text.path}>
      <div className="grid grid-cols-2 gap-x-2 gap-y-2.5">
        <TypeNumber label={tt.text.pathStart} value={Math.round(path.start * 100)} min={0} suffix="%" disabled={readOnly} onCommit={(v) => v !== 'auto' && set({ start: Math.min(100, v) / 100 })} />
        <TypeNumber label={tt.text.pathEnd} value={Math.round(path.end * 100)} min={0} suffix="%" disabled={readOnly} onCommit={(v) => v !== 'auto' && set({ end: Math.min(100, v) / 100 })} />
        <TypeNumber label={tt.text.spacing} value={path.spacing} suffix="pt" disabled={readOnly} onCommit={(v) => v !== 'auto' && set({ spacing: v })} />
        <TypeNumber label={tt.text.offset} value={path.offset} suffix="pt" disabled={readOnly} onCommit={(v) => v !== 'auto' && set({ offset: v })} />
        <TypeSelect
          label={tt.text.pathAlign}
          value={path.align}
          disabled={readOnly}
          options={(['baseline', 'ascender', 'descender', 'center'] as const).map((a) => ({ value: a, label: tt.text.pathAligns[a] }))}
          onChange={(align) => set({ align })}
        />
        <div className="flex min-w-0 flex-col justify-end">
          <TypeCheck label={tt.text.flip} level checked={path.flip} disabled={readOnly} onChange={(flip) => set({ flip })} />
        </div>
      </div>
    </TypeSection>
  )
}
