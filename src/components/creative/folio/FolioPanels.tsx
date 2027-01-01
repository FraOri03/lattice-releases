import { memo, useEffect, useMemo, useState, useSyncExternalStore, type ReactElement, type ReactNode } from 'react'
import { downloadText } from '@/lib/download'
import { nid } from '@/lib/id'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { arrange, renameFrame, restack, setFlags, takeFromMaster } from '@/lib/creative/modes/folio/editor/frames'
import { frameTitle } from '@/lib/creative/modes/folio/editor/describe'
import { enterFrame } from '@/lib/creative/modes/folio/editor/gestures'
import { updateAll } from '@/lib/creative/modes/folio/editor/book'
import { goToPicture } from '@/lib/creative/modes/folio/editor/links'
import { goToText } from '@/lib/creative/modes/folio/editor/long'
import { placePicture } from '@/lib/creative/modes/folio/editor/place'
import { currentMaster, deleteMaster, detachSelected, newMasterPage, putMaster, resetSelected, saveAsMaster, setMaster, setPages, targetPages } from '@/lib/creative/modes/folio/editor/pages'
import { fillPlaceholder, formatCharacters, formatStoryParagraphs, formattedStories, replaceFamily, setStyles, typeInto } from '@/lib/creative/modes/folio/editor/story'
import { TABLE_STYLE_KINDS } from '@/lib/creative/modes/folio/editor/tableStyles'
import { fontsArrived, onFontsArrived, requestFonts } from '@/lib/creative/modes/folio/layout/fonts'
import { masterName, pagesUsing, wouldLoop } from '@/lib/creative/modes/folio/model/masters'
import { formatPageRange, parsePageRange } from '@/lib/creative/modes/folio/model/pageOps'
import { mastersOf, pagesOf } from '@/lib/creative/modes/folio/model/spreads'
import { isMaster, type FolioFrame } from '@/lib/creative/modes/folio/model/types'
import { requestPanel } from '@/lib/creative/shell/panelRequests'
import { childrenOf } from '@/lib/creative/object/tree'
import { creativeFonts, registerBundledFaces } from '@/lib/creative/services/fonts'
import { faceFeatures, faceUnicodes } from '@/lib/creative/services/harfbuzz'
import { projectHyphenation } from '@/lib/creative/services/projectHyphenation'
import { projectFonts } from '@/lib/creative/services/projectFonts'
import type { SpanAttributes } from '@/lib/creative/services/richText'
import type { CharacterAttributes, TypeStyles } from '@/lib/creative/services/typeStyles'
import { HistoryPanel } from '../CreativePanels'
import { ProjectNavigator } from '../ProjectNavigator'
import { LayerTree, type LayerTreeItem } from '../LayerTree'
import { ProjectStylesSection } from '../type/ProjectStyles'
import { fontChoices, readType, useCssFamily } from '../type/typeReading'
import { HyphenationSection, JustificationSection } from '../type/ComposePanels'
import { FlowSection } from './FolioFlowSection'
import { CharacterPanel, FontsSection, GlyphsSection, ParagraphPanel, TypePreview, TypeStylesSection, useTypeText } from '../type/TypePanels'
import { Action, Note, optionsOf, Pair, Panel, Section, Select, Toggle, Words } from './folioFields'
import { FolioFramePanel } from './FolioFramePanel'
import { FolioLinksPanel } from './FolioLinksPanel'
import { FolioAssetsPanel, FolioPackagePanel, FolioPlacePanel, readAsset } from './FolioPicturePanels'
import { FolioPagesPanel } from './FolioPagesPanel'
import { FolioDocumentPanel, FolioGridsPanel, FolioGuidesPanel, FolioMarginsPanel, FolioSectionsPanel } from './FolioSetupPanels'
import { FolioStylesPanel } from './FolioStylesPanel'
import { FolioTablePanel } from './FolioTablePanel'
import { FolioBookPanel, FolioContentsPanel, FolioFindPanel, FolioIndexPanel } from './FolioBookPanels'
import { FolioConditionsPanel, FolioNotesPanel, FolioReferencesPanel, FolioVariablesPanel } from './FolioLongPanels'
import { FolioAttributesPanel, FolioColourPanel, FolioFlattenerPanel, FolioInksPanel, FolioMarksPanel, FolioPrintProfilePanel, FolioSeparationsPanel, FolioSwatchesPanel } from './FolioPrepressPanels'
import { FolioBookletPanel, FolioImagesPanel, FolioPdfPanel, FolioPrintingPanel, FolioStructurePanel, FolioSummaryPanel } from './FolioPdfPanels'
import { FolioChangesPanel, FolioCommentsPanel, FolioVersions } from './FolioReviewPanels'
import { useFolio, useFolioText } from './useFolioText'

export interface PanelActions {
  /** Choose a picture's file, for the frame selected. */
  place: () => void
}

const same = (a: object, b: object) => Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => (b as Record<string, unknown>)[k] === v)
/** A panel, rendered again by what it reads and not by a zoom, which the shell round it does render for: the bar says how large. */
const Still = memo(
  ({ of }: { of: ReactElement<object> }) => of,
  (a, b) => a.of.type === b.of.type && same(a.of.props, b.of.props),
)

/** The body of each of Folio's panels, by id. */
export function renderFolioPanel(id: string, editor: FolioEditor, readOnly: boolean, actions: PanelActions): ReactNode {
  const body = bodyOf(id, editor, readOnly, actions)
  return body && <Still of={body} />
}

const open = (panelId: string) => requestPanel({ panelId })

function bodyOf(id: string, editor: FolioEditor, readOnly: boolean, actions: PanelActions): ReactElement<object> | null {
  if (editor.phase.kind !== 'ready') return null
  const props = { editor, readOnly }
  switch (id) {
    case 'folio.pages':
      return <FolioPagesPanel {...props} />
    case 'core.layers':
      return <FolioObjectsPanel {...props} />
    case 'folio.frame':
    case 'core.properties':
      return <FolioFramePanel {...props} onPlace={actions.place} />
    case 'core.typography':
      return <FolioTypePanel {...props} />
    case 'folio.styles':
      return <FolioStylesPanel {...props} />
    case 'folio.table':
      return <FolioTablePanel {...props} />
    case 'folio.tableStyles':
      return <FolioStylesPanel {...props} kinds={TABLE_STYLE_KINDS} />
    case 'folio.masters':
      return <FolioMastersPanel {...props} />
    case 'folio.margins':
      return <FolioMarginsPanel {...props} />
    case 'folio.guides':
      return <FolioGuidesPanel {...props} />
    case 'folio.grids':
      return <FolioGridsPanel {...props} />
    case 'folio.document':
      return <FolioDocumentPanel {...props} />
    case 'folio.sections':
      return <FolioSectionsPanel {...props} />
    case 'folio.contents':
      return <FolioContentsPanel {...props} />
    case 'folio.index':
      return <FolioIndexPanel {...props} />
    case 'folio.notes':
      return <FolioNotesPanel {...props} />
    case 'folio.references':
      return <FolioReferencesPanel {...props} />
    case 'folio.variables':
      return <FolioVariablesPanel {...props} />
    case 'folio.conditions':
      return <FolioConditionsPanel {...props} />
    case 'folio.book':
      return <FolioBookPanel {...props} />
    // the suite's own colour panels show the publication's: an empty one would be a dead end
    case 'core.colors':
    case 'core.swatches':
    case 'folio.swatches':
      return <FolioSwatchesPanel {...props} />
    case 'folio.separations':
      return <FolioSeparationsPanel {...props} />
    case 'folio.inks':
      return <FolioInksPanel {...props} />
    case 'folio.attributes':
      return <FolioAttributesPanel {...props} />
    case 'folio.colour':
      return <FolioColourPanel {...props} onOpen={open} />
    case 'folio.flattener':
      return <FolioFlattenerPanel {...props} />
    case 'folio.marks':
      return <FolioMarksPanel {...props} />
    case 'folio.printProfile':
      return <FolioPrintProfilePanel {...props} onOpen={open} />
    case 'folio.pdf':
      return <FolioPdfPanel {...props} onOpen={open} />
    case 'folio.imagesFonts':
      return <FolioImagesPanel {...props} />
    case 'folio.summary':
      return <FolioSummaryPanel {...props} onOpen={open} />
    case 'folio.structure':
      return <FolioStructurePanel {...props} />
    case 'folio.booklet':
      return <FolioBookletPanel {...props} />
    case 'folio.printing':
      return <FolioPrintingPanel {...props} />
    case 'folio.find':
      return <FolioFindPanel {...props} />
    case 'folio.checks':
      return <FolioChecksPanel {...props} />
    case 'core.links':
      return <FolioLinksPanel {...props} />
    case 'core.assets':
      return <FolioAssetsPanel {...props} />
    case 'core.navigator':
      return (
        <ProjectNavigator
          projectId={editor.projectId}
          onPlace={readOnly ? undefined : (assetId) => void readAsset(editor, assetId, 'link').then((image) => (image ? placePicture(editor, image) : editor.say('notHere', '')))}
        />
      )
    case 'folio.place':
      return <FolioPlacePanel {...props} />
    case 'folio.package':
      return <FolioPackagePanel {...props} />
    case 'core.history':
      return <FolioHistory editor={editor} />
    case 'core.comments':
      return <FolioCommentsPanel {...props} />
    case 'folio.changes':
      return <FolioChangesPanel {...props} />
    default:
      return null
  }
}

function FolioHistory({ editor }: { editor: FolioEditor }) {
  useFolio(editor)
  return (
    <Panel>
      <HistoryPanel entries={[...editor.history.past].reverse()} origin={editor.origin} />
      <FolioVersions editor={editor} />
    </Panel>
  )
}

interface PanelProps {
  editor: FolioEditor
  readOnly: boolean
}

/* ------------------------------ objects ------------------------------ */

/** What is on the spread, front to back, page by page. */
function FolioObjectsPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const p = editor.payload!
  const spread = editor.layout.pages.spreads[editor.currentPage?.spread ?? 0]
  const pages = new Set(spread?.pages.map((pl) => pl.page.id))
  const wrong = new Map(editor.problems().flatMap((q) => (q.frameId ? [[q.frameId, q.kind] as const] : [])))
  // a table divided by its text is one frame in several places: it is listed where it begins
  const listed = new Set<string>()
  const once = (id: string) => !listed.has(id) && !!listed.add(id)
  const items = (spread?.pages ?? []).flatMap((pl): LayerTreeItem[] => [
    { id: pl.page.id, parentId: null, depth: 0, name: text.common.page(pl.label), kind: 'page', kindLabel: text.panel.pages, iconId: 'folio.panel.pages', container: true, defaultExpanded: true, hidden: false, locked: false, hiddenByParent: false, lockedByParent: false },
    ...[...editor.layout.items(pl)]
      .reverse()
      .filter((i) => i.origin !== 'master' && once(i.frame.id))
      .map(({ frame: f, origin }): LayerTreeItem => ({
        id: f.id,
        parentId: pl.page.id,
        depth: 1,
        name: frameTitle(editor, f),
        kind: f.domain.content,
        kindLabel: text.frame.contents[f.domain.content],
        iconId: `folio.content.${f.domain.content}`,
        container: false,
        defaultExpanded: false,
        hidden: f.flags.hidden,
        locked: f.flags.locked,
        hiddenByParent: false,
        lockedByParent: false,
        badges: [...(origin === 'override' ? [text.masters.fromMaster] : []), ...(wrong.has(f.id) ? [text.checks.kinds[wrong.get(f.id)!]] : [])],
      })),
  ])
  const frames = (ids: string[]) => ids.filter((id) => !pages.has(id))
  const parent = (id: string) => p.tree.objects[id]?.parentId
  return (
    <LayerTree
      items={items}
      selected={editor.selected}
      label={text.panel.pages}
      readOnly={readOnly}
      kinds={optionsOf(text.frame.contents).map(({ value, label }) => ({ id: value, label }))}
      onSelect={(ids) => {
        const only = ids.find((id) => pages.has(id))
        editor.select(frames(ids))
        if (only && !frames(ids).length) editor.setCurrentPage(only)
      }}
      onToggleHidden={(ids, hidden) => void setFlags(editor, frames(ids), { hidden }, editor.text.visibility)}
      onToggleLocked={(ids, locked) => void setFlags(editor, frames(ids), { locked }, editor.text.lock)}
      onRename={(id, name) => {
        // the words a frame begins with stand in for a name it was not given: leaving them is not giving it
        if (name !== items.find((i) => i.id === id)?.name) renameFrame(editor, id, name)
      }}
      canDrop={(ids, target, position) => position !== 'inside' && !pages.has(target) && ids.every((id) => !pages.has(id) && parent(id) === parent(target))}
      onDrop={(ids, target, position) => restack(editor, ids, target, position === 'before' ? 'above' : 'below')}
      onNudge={(_, direction) => (direction === 'up' ? arrange(editor, 'forward') : direction === 'down' ? arrange(editor, 'backward') : false)}
      onActivate={(id) => {
        if (pages.has(id)) return editor.revealPage(id)
        if (!readOnly) enterFrame(editor, id)
      }}
    />
  )
}

/* ------------------------------ typography ------------------------------ */

/** The suite's type panels (26.8), on the characters or the stories selected; with none, on the text typed next. */
function FolioTypePanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const t = useTypeText()
  const text = useFolioText()
  const epoch = useSyncExternalStore(onFontsArrived, fontsArrived)
  registerBundledFaces()
  const [message, setMessage] = useState<string | null>(null)
  const p = editor.payload!
  const { styles } = p
  const te = editor.textEdit
  const edited = te && p.stories[te.storyId] ? { content: p.stories[te.storyId].content, caret: { ...te.caret, typing: te.pending } } : null
  const targets = formattedStories(editor)
  const r = readType({ styles, edited, texts: edited ? [] : targets.map((s) => s.content), defaults: editor.textDefaults })
  const { family, weight, italic } = r.character
  const face = creativeFonts.resolve({ family, weight, italic }).resolved
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read again when the face's bytes arrive
  const features = useMemo(() => new Set(faceFeatures(face)), [face, epoch])
  const cssFamily = useCssFamily(face)
  const choices = fontChoices()
  useEffect(() => requestFonts([family]), [family])

  const put = (next: TypeStyles) => void setStyles(editor, next)
  const own = () => {
    const { cs: _cs, p: _p, ps: _ps, ...rest } = r.character as CharacterAttributes & SpanAttributes
    return rest
  }
  const create = (kind: 'paragraph' | 'character') => {
    const id = nid('tsty')
    const name = t.styleName(styles[kind].length + 1)
    if (kind === 'character') {
      put({ ...styles, character: [...styles.character, { id, name, basedOn: null, attributes: own() }] })
      formatCharacters(editor, { cs: id })
    } else {
      put({ ...styles, paragraph: [...styles.paragraph, { id, name, basedOn: null, paragraph: r.paragraph, character: own() }] })
      formatStoryParagraphs(editor, { ps: id, p: {}, clearP: true })
    }
  }
  const redefine = (kind: 'paragraph' | 'character', id: string) =>
    put(
      kind === 'character'
        ? { ...styles, character: styles.character.map((s) => (s.id === id ? { ...s, attributes: own() } : s)) }
        : { ...styles, paragraph: styles.paragraph.map((s) => (s.id === id ? { ...s, paragraph: r.paragraph, character: own() } : s)) },
    )
  const without = <S extends { id: string; basedOn: string | null }>(list: readonly S[], id: string) => list.filter((s) => s.id !== id).map((s) => (s.basedOn === id ? { ...s, basedOn: null } : s))
  const remove = (kind: 'paragraph' | 'character', id: string) => put(kind === 'character' ? { ...styles, character: without(styles.character, id) } : { ...styles, paragraph: without(styles.paragraph, id) })
  const overset = te && editor.problems().some((q) => q.kind === 'overset' && q.frameId && editor.locate(q.frameId)?.frame.domain.text?.storyId === te.storyId)
  const empty = targets.length > 0 && targets.every((s) => s.to === 0 && s.content.every((x) => !x.insert))
  const missing = editor.layout.missingFonts().map((name) => ({ family: name, count: Object.values(p.stories).filter((s) => s.content.some((x) => x.attributes?.family === name)).length || 1 }))
  return (
    <div className="flex flex-col gap-3">
      {r.scope === 'defaults' && <p className="text-[10px] text-muted">{t.forNewText}</p>}
      {overset && (
        <p role="status" className="text-[10px] text-ink">
          {text.frame.overset}
        </p>
      )}
      {empty && <Action label={text.placeholder} disabled={readOnly} onClick={() => void fillPlaceholder(editor, text.placeholderText)} />}
      <TypePreview character={r.character} characterMixed={r.characterMixed} paragraph={r.paragraph} paragraphMixed={r.paragraphMixed} fonts={choices} sampleStyle={cssFamily ? { fontFamily: cssFamily, fontVariationSettings: face.weightRange ? `'wght' ${weight}` : undefined } : undefined} />
      <TypeStylesSection paragraphStyles={styles.paragraph} characterStyles={styles.character} currentParagraph={r.ps} currentCharacter={r.cs} readOnly={readOnly} onApply={(kind, id) => void (kind === 'character' ? formatCharacters(editor, { cs: id }) : formatStoryParagraphs(editor, { ps: id }))} onCreate={create} onRedefine={redefine} onDelete={remove} />
      <CharacterPanel value={r.character} mixed={r.characterMixed} fonts={choices} features={features} readOnly={readOnly} onChange={(c) => void formatCharacters(editor, c)} />
      <ParagraphPanel value={r.paragraph} mixed={r.paragraphMixed} readOnly={readOnly} onChange={(change) => void formatStoryParagraphs(editor, { p: change })} />
      <FlowSection value={r.paragraph} mixed={r.paragraphMixed} readOnly={readOnly} onChange={(change) => void formatStoryParagraphs(editor, { p: change })} />
      <JustificationSection value={r.paragraph} mixed={r.paragraphMixed} readOnly={readOnly} onChange={(change) => void formatStoryParagraphs(editor, { p: change })} />
      <HyphenationSection
        value={r.paragraph}
        mixed={r.paragraphMixed}
        language={r.character.language}
        readOnly={readOnly}
        onChange={(change) => void formatStoryParagraphs(editor, { p: change })}
        words={styles.hyphenation?.[r.character.language]}
        onWords={(words) => put({ ...styles, hyphenation: { ...styles.hyphenation, [r.character.language]: words } })}
        hasPatterns={!!projectHyphenation.get(editor.projectId)[r.character.language]}
        onPatterns={async (file) => {
          const ok = projectHyphenation.setLanguage(editor.projectId, r.character.language, file && (await file.text()))
          if (ok) editor.recompose()
          return ok
        }}
      />
      <ProjectStylesSection projectId={editor.projectId} styles={styles} readOnly={readOnly} onStyles={put} />
      <GlyphsSection codePoints={faceUnicodes(face)} cssFamily={cssFamily} disabled={readOnly || !te} onInsert={(ch) => void typeInto(editor, ch)} />
      <FontsSection
        missing={missing}
        families={choices.map((c) => c.family)}
        readOnly={readOnly}
        message={message}
        onReplace={(from, to) => void replaceFamily(editor, from, to)}
        onAdd={async (file) => {
          const added = await projectFonts.add(editor.projectId, await file.arrayBuffer(), file.name)
          setMessage(added ? t.fontAdded(added.family) : t.fontRejected)
        }}
      />
    </div>
  )
}

/* ------------------------------ masters ------------------------------ */

function FolioMastersPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const m = text.masters
  const p = editor.payload!
  const masters = mastersOf(p.tree)
  const [picked, setPicked] = useState<string | null>(null)
  const id = picked && isMaster(p.tree.objects[picked]) ? picked : (currentMaster(editor) ?? masters[0]?.id ?? null)
  const master = id ? p.tree.objects[id] : undefined
  const pages = pagesOf(p.tree)
  const [bad, setBad] = useState(false)
  const inDocument = editor.scope.kind === 'document'
  const all = editor.layout.pages.pages
  const used = isMaster(master) && inDocument ? pagesUsing(p, master.id, pages).map((q) => editor.layout.pages.byId.get(q.id)!.index) : []
  const placed = inDocument ? editor.currentPage : null
  return (
    <Panel>
      {isMaster(master) && (
        <>
          <Select label={text.pages.masters} value={master.id} options={masters.map((q) => ({ value: q.id, label: masterName(p.tree, q.id) }))} onChange={setPicked} />
          <Pair>
            <Words label={m.prefix} disabled={readOnly} value={master.domain.prefix} onCommit={(prefix) => void setMaster(editor, master.id, { prefix: prefix.slice(0, 4) })} />
            <Words label={text.common.name} disabled={readOnly} value={master.name} onCommit={(name) => void setMaster(editor, master.id, { name })} />
          </Pair>
          <Select
            label={m.basedOn}
            disabled={readOnly}
            value={master.domain.basedOn ?? ''}
            options={[{ value: '', label: text.common.none }, ...masters.filter((q) => q.id !== master.id && !wouldLoop(p.tree, master.id, q.id)).map((q) => ({ value: q.id, label: masterName(p.tree, q.id) }))]}
            onChange={(v) => void setMaster(editor, master.id, { basedOn: v || null })}
          />
          {inDocument && (
            <>
              <Words
                label={m.applyTo}
                disabled={readOnly}
                placeholder={m.applyHint}
                value={formatPageRange(used, (i) => all[i].label)}
                onCommit={(v) => {
                  const ids = parsePageRange(v, all)
                  setBad(!ids)
                  if (ids) putMaster(editor, master.id, ids)
                }}
              />
              {bad && (
                <p role="alert" className="text-[11px] text-ink">
                  {m.badRange}
                </p>
              )}
            </>
          )}
          <Note>{m.usage(pagesUsing(p, master.id, pages).length)}</Note>
          <div className="flex flex-wrap gap-1">
            {inDocument ? <Action icon="folio.panel.masters" label={m.edit} onClick={() => editor.editMaster(master.id)} /> : <Action label={text.canvas.backToPages} onClick={() => editor.editMaster(null)} />}
            <Action icon="folio.delete" label={m.remove} disabled={readOnly} onClick={() => void deleteMaster(editor, master.id)} />
          </div>
        </>
      )}
      <div className="flex flex-wrap gap-1">
        <Action icon="ui.add" label={m.newMaster} disabled={readOnly} onClick={() => setPicked(newMasterPage(editor, m.defaultName))} />
        {inDocument && <Action icon="folio.duplicate" label={m.fromPage} disabled={readOnly || !targetPages(editor).length} onClick={() => setPicked(saveAsMaster(editor, m.defaultName))} />}
      </div>
      {placed?.page.domain.masterId && <MasterItems editor={editor} readOnly={readOnly} />}
    </Panel>
  )
}

/** What the master puts on the current page, and what the page has made of it. */
function MasterItems({ editor, readOnly }: PanelProps) {
  const text = useFolioText()
  const m = text.masters
  const placed = editor.currentPage!
  const tree = editor.payload!.tree
  const page = placed.page.id
  const list = editor.layout.items(placed).filter((i) => i.origin !== 'page')
  const removed = childrenOf(tree, page).filter((o): o is FolioFrame => o.domain.type === 'folio.frame' && !!o.domain.override?.removed)
  const changed = [...list.filter((i) => i.origin === 'override').map((i) => i.frame.id), ...removed.map((f) => f.id)]
  const row = (id: string, name: string, state: string, actions: ReactNode) => (
    <li key={id} className="flex min-h-8 items-center gap-1">
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate">{name}</span>
        <span className="text-[10px] text-muted">{state}</span>
      </span>
      {actions}
    </li>
  )
  const reset = (id: string) => <Action icon="folio.reset" label={m.reset} hideLabel disabled={readOnly} onClick={() => void resetSelected(editor, [id])} />
  return (
    <Section title={m.items}>
      <Toggle label={m.show} on={!placed.page.domain.hideMaster} disabled={readOnly} onChange={(on) => void setPages(editor, [page], { hideMaster: !on }, editor.text.pageOptions)} />
      {!list.length && !removed.length && <Note>{m.noItems}</Note>}
      <ul className="flex flex-col">
        {list.map(({ frame, origin }) =>
          row(
            frame.id,
            frame.name,
            origin === 'master' ? m.fromMaster : m.changedHere,
            origin === 'master' ? (
              <Action
                icon="folio.override"
                label={m.override}
                hideLabel
                disabled={readOnly}
                onClick={() => {
                  const made = takeFromMaster(editor, page, frame.id)
                  if (made) editor.select([made])
                }}
              />
            ) : (
              <>
                {reset(frame.id)}
                <Action icon="folio.unlink" label={m.detach} hideLabel disabled={readOnly} onClick={() => void detachSelected(editor, [frame.id])} />
              </>
            ),
          ),
        )}
        {removed.map((f) => row(f.id, f.name || (tree.objects[f.domain.override!.itemId]?.name ?? ''), m.removedHere, reset(f.id)))}
      </ul>
      {changed.length > 0 && <Action label={m.resetAll} disabled={readOnly} onClick={() => void resetSelected(editor, changed)} />}
    </Section>
  )
}

/* ------------------------------ checks ------------------------------ */

function FolioChecksPanel({ editor, readOnly }: PanelProps) {
  useFolio(editor)
  const text = useFolioText()
  const c = text.checks
  const [on, setOn] = useState(-1)
  const list = editor.problems()
  const show = (i: number) => {
    const q = list[i]
    if (!q) return
    if (!q.frameId) {
      // of a whole page, such as the ink it takes
      if (q.pageId) editor.revealPage(q.pageId)
      return setOn(i)
    }
    setOn(i)
    if (q.at) return void goToText(editor, q.at.storyId, q.at.offset, q.at.offset + 1)
    if (q.pageId) return goToPicture(editor, { frameId: q.frameId, pageId: q.pageId, masterId: q.masterId ?? null })
    editor.select([q.frameId])
    editor.revealPage(editor.locate(q.frameId)?.placed.page.id ?? null)
  }
  // a missing font is of no one frame
  const step = (by: number) => {
    for (let k = 1, i = on; k <= list.length; k++) {
      i = i < 0 ? (by > 0 ? 0 : list.length - 1) : (i + by + list.length) % list.length
      if (list[i].frameId || list[i].pageId) return show(i)
    }
  }
  const { errors, warnings } = editor.health()
  const { report } = text.prepress
  const save = () => {
    const lines = list.map((q) => {
      const page = q.page ?? (q.frameId ? editor.locate(q.frameId)?.placed.label : '')
      return [report.severity[q.severity], c.kinds[q.kind], q.detail, page ? report.page(page) : ''].filter(Boolean).join(' · ')
    })
    downloadText(`${editor.title}.txt`, [report.title(editor.title), list.length ? c.counted(errors, warnings) : c.none, '', ...lines, ''].join('\n'))
  }
  return (
    <Panel>
      <p role="status" className="font-medium">
        {list.length ? c.counted(errors, warnings) : c.none}
      </p>
      {list.some((q) => q.frameId) && (
        <div className="flex flex-wrap gap-1">
          <Action label={text.long.checks.previous} onClick={() => step(-1)} />
          <Action label={text.long.checks.next} onClick={() => step(1)} />
          {(['staleText', 'staleReference'] as const).some((k) => list.some((q) => q.kind === k)) && <Action label={text.long.updateAll} disabled={readOnly} onClick={() => void updateAll(editor)} />}
        </div>
      )}
      <ul className="flex flex-col gap-0.5">
        {list.map((q, i) => {
          const page = q.page ?? (q.frameId ? editor.locate(q.frameId)?.placed.label : '')
          return (
            <li key={`${q.kind}|${q.frameId}|${i}`}>
              <button
                type="button"
                disabled={!q.frameId && !q.pageId}
                className="flex w-full cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-default"
                aria-current={i === on || undefined}
                onClick={() => show(i)}
              >
                <CreativeIcon id={q.severity === 'error' ? 'folio.error' : 'folio.warning'} size={14} className="flex-none text-muted" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">
                    <span className="sr-only">{report.severity[q.severity]}: </span>
                    {c.kinds[q.kind]}
                  </span>
                  <span className="truncate text-[10px] text-muted">{q.detail}</span>
                </span>
                {page && <span className="flex-none text-[11px] text-muted">{page}</span>}
              </button>
            </li>
          )
        })}
      </ul>
      <Action label={report.save} onClick={save} />
      <Note>{c.scope(editor.payload!.setup.minPpi)}</Note>
    </Panel>
  )
}
