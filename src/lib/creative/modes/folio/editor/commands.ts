import { requestPanel } from '../../../shell/panelRequests'
import { unlinkAfter } from '../model/threads'
import { VAR_PAGE_COUNT, VAR_PAGE_NUMBER, VAR_SECTION_MARKER } from '../model/types'
import type { FolioEditor } from './editor'
import { addPoint, deletePoint, editShape, setShape, togglePoint } from './shapeEdit'
import { arrange, canPaste, copySelection, deleteSelection, duplicateSelection, fitSelection, insertFrame, paste, pasteInText, pasteShapes, releaseFrames, selectAll, setFlags, unlockAll } from './frames'
import { enterFrame } from './gestures'
import { updateAll } from './book'
import { updateLinks } from './links'
import { insertNote } from './long'
import { runPrintChecks, setOutput } from './output'
import { addPages, copyPages, deletePages, removeGuide, setSetup } from './pages'
import { newAnchor, stepComment } from './comments'
import { openPdfDialog } from './pdf'
import { decideHere, setSuggesting, stepChange } from './review'
import { saveCheckpoint } from './versions'
import { breakStyle, clearAllOverrides } from './styles'
import { autoflow, convertQuotes, insertVariable } from './story'
import { addColumns, addRows, clearCells, deleteColumns, deleteRows, distribute, fitTable, fitTableFrame, merge, sortTable, split } from './tables'
import { updateTables } from './tableSource'

/**
 * What Folio's keys, menus and buttons do, in one table (25.4): the name a
 * command is shown by, the key it is on, whether it writes, and what it runs.
 * `install.ts` registers it, and the menus read it, so a menu never says a key
 * the command is not on.
 */

export interface FolioCommandSpec {
  id: string
  /** The key in the catalogue: `folio.commands.<name>`. */
  name: string
  key?: string
  mutates: boolean
  run(editor: FolioEditor): boolean | void
}

export const folioPanel = (name: string) => `folio.${name}`

const cmd = (name: string, mutates: boolean, run: FolioCommandSpec['run'], key?: string): FolioCommandSpec => ({ id: `folio.${name}`, name, mutates, run, key })
const one = (e: FolioEditor) => (e.selected.size === 1 ? [...e.selected][0] : null)
const panel = (name: string) => () => requestPanel({ panelId: folioPanel(name) })

const TABLE = [
  /* pages */
  cmd('addPage', true, (e) => addPages(e), 'mod+shift+p'),
  cmd('duplicatePages', true, (e) => copyPages(e)),
  cmd('deletePages', true, (e) => deletePages(e)),
  cmd('nextSpread', false, (e) => e.turn(1), 'alt+pagedown'),
  cmd('previousSpread', false, (e) => e.turn(-1), 'alt+pageup'),
  /* view */
  cmd('preview', false, (e) => {
    e.preview = !e.preview
    e.touch()
  }, 'w'),
  cmd('fitPage', false, (e) => e.fitPage(), 'mod+alt+0'),
  cmd('actualSize', false, (e) => e.actualSize(), 'mod+1'),
  cmd('frameEdges', false, (e) => {
    e.frameEdges = !e.frameEdges
    e.touch()
  }, 'mod+shift+h'),
  cmd('showThreads', false, (e) => {
    e.showThreads = !e.showThreads
    e.touch()
  }, 'mod+alt+y'),
  cmd('showGuides', true, (e) => toggleGuides(e, 'visible'), 'mod+;'),
  cmd('lockGuides', true, (e) => toggleGuides(e, 'locked'), 'mod+alt+;'),
  cmd('snapGuides', true, (e) => toggleGuides(e, 'snap'), 'mod+shift+;'),
  cmd('showBaseline', true, (e) => {
    const b = e.payload?.setup.baseline
    return !!b && setSetup(e, { baseline: { ...b, visible: !b.visible } }, e.text.baseline)
  }, "mod+alt+'"),
  cmd('showGrid', true, (e) => {
    const g = e.payload?.setup.grid
    return !!g && setSetup(e, { grid: { ...g, visible: !g.visible } }, e.text.documentGrid)
  }, "mod+'"),
  /* objects */
  cmd('insertText', true, (e) => !!insertFrame(e, 'text')),
  cmd('insertImage', true, (e) => !!insertFrame(e, 'image')),
  cmd('insertRectangle', true, (e) => !!insertFrame(e, 'rectangle')),
  cmd('insertEllipse', true, (e) => !!insertFrame(e, 'ellipse')),
  cmd('insertPolygon', true, (e) => {
    const id = insertFrame(e, 'rectangle')
    return !!id && setShape(e, 'polygon') && editShape(e, id)
  }),
  cmd('copy', false, (e) => copySelection(e), 'mod+c'),
  cmd('cut', true, (e) => copySelection(e) && deleteSelection(e), 'mod+x'),
  // with the caret in a text, what was copied stands in it
  cmd('paste', true, (e) => (e.textEdit ? pasteInText(e) : canPaste() ? paste(e) : pasteShapes(e)), 'mod+v'),
  cmd('pasteShapes', true, (e) => pasteShapes(e)),
  cmd('quickApply', false, (e) => {
    e.quickApply = true
    e.touch()
  }, 'mod+enter'),
  cmd('clearOverrides', true, (e) => clearAllOverrides(e)),
  cmd('breakStyle', true, (e) => breakStyle(e, e.textEdit ? 'paragraph' : 'object')),
  cmd('openStyles', false, panel('styles'), 'f11'),
  cmd('release', true, (e) => releaseFrames(e)),
  cmd('editShape', true, (e) => {
    const id = one(e)
    return !!id && editShape(e, id)
  }),
  cmd('addPoint', true, (e) => addPoint(e, null)),
  cmd('togglePoint', true, (e) => togglePoint(e)),
  cmd('pasteInPlace', true, (e) => paste(e, true), 'mod+alt+shift+v'),
  cmd('duplicate', true, (e) => duplicateSelection(e), 'mod+d'),
  cmd('delete', true, (e) => {
    if (e.cells) return clearCells(e)
    const g = e.guide
    if (e.shapeOf?.point) return deletePoint(e)
    if (!g) return deleteSelection(e)
    e.guide = null
    return removeGuide(e, g.pageId, g.guideId)
  }),
  cmd('selectAll', false, (e) => selectAll(e), 'mod+a'),
  cmd('deselect', false, (e) => e.select([]), 'mod+shift+a'),
  cmd('enter', false, (e) => {
    const id = one(e)
    if (id) enterFrame(e, id)
  }),
  cmd('front', true, (e) => arrange(e, 'front'), 'mod+shift+]'),
  cmd('forward', true, (e) => arrange(e, 'forward'), 'mod+]'),
  cmd('backward', true, (e) => arrange(e, 'backward'), 'mod+['),
  cmd('back', true, (e) => arrange(e, 'back'), 'mod+shift+['),
  cmd('lock', true, (e) => {
    const chosen = e.selection()
    return chosen.length > 0 && setFlags(e, chosen.map((l) => l.frame.id), { locked: !chosen.every((l) => l.frame.flags.locked) }, e.text.lock)
  }, 'mod+l'),
  // what is locked answers no click, so it cannot be selected to be unlocked
  cmd('unlockAll', true, (e) => unlockAll(e), 'mod+alt+l'),
  cmd('fitContain', true, (e) => fitSelection(e, 'fit'), 'mod+alt+shift+e'),
  cmd('fitFill', true, (e) => fitSelection(e, 'fill'), 'mod+alt+shift+c'),
  cmd('fitCentre', true, (e) => fitSelection(e, 'center')),
  cmd('fitFrame', true, (e) => fitSelection(e, 'frame'), 'mod+alt+c'),
  /* text */
  cmd('unlink', true, (e) => {
    const id = one(e)
    return !!id && !!e.payload && e.apply(unlinkAfter(e.payload, id), e.text.unlink)
  }),
  cmd('autoflow', true, (e) => {
    const id = e.textEdit?.frameId ?? one(e)
    if (!id) return
    const added = autoflow(e, id)
    e.say(added ? 'autoflowed' : 'nothingToFlow', String(added))
  }),
  cmd('convertQuotes', true, (e) => convertQuotes(e)),
  cmd('smartQuotes', true, (e) => !!e.payload && setSetup(e, { smartQuotes: !e.payload.setup.smartQuotes }, e.text.documentSetup)),
  cmd('pageNumber', true, (e) => insertVariable(e, VAR_PAGE_NUMBER), 'mod+alt+shift+n'),
  cmd('sectionMarker', true, (e) => insertVariable(e, VAR_SECTION_MARKER)),
  cmd('pageCount', true, (e) => insertVariable(e, VAR_PAGE_COUNT)),
  /* tables */
  cmd('insertTable', false, panel('table')),
  cmd('rowAbove', true, (e) => addRows(e, 'above')),
  cmd('rowBelow', true, (e) => addRows(e, 'below'), 'mod+9'),
  cmd('columnBefore', true, (e) => addColumns(e, 'before')),
  cmd('columnAfter', true, (e) => addColumns(e, 'after'), 'mod+alt+9'),
  cmd('deleteRows', true, (e) => deleteRows(e)),
  cmd('deleteColumns', true, (e) => deleteColumns(e)),
  cmd('mergeCells', true, (e) => merge(e)),
  cmd('splitCells', true, (e) => split(e)),
  cmd('distributeRows', true, (e) => distribute(e, 'rows')),
  cmd('distributeColumns', true, (e) => distribute(e, 'columns')),
  cmd('fitTable', true, (e) => fitTable(e)),
  cmd('fitTableFrame', true, (e) => fitTableFrame(e)),
  cmd('sortUp', true, (e) => sortTable(e, false)),
  cmd('sortDown', true, (e) => sortTable(e, true)),
  cmd('updateTables', true, (e) => {
    void updateTables(e)
  }),
  cmd('openTable', false, panel('table'), 'shift+f9'),
  cmd('openTableStyles', false, panel('tableStyles')),
  /* long publications */
  cmd('footnote', true, (e) => insertNote(e, 'footnote'), 'mod+alt+f'),
  cmd('endnote', true, (e) => insertNote(e, 'endnote')),
  cmd('updateGenerated', true, (e) => void updateAll(e)),
  cmd('overprintPreview', false, (e) => setOutput(e, { mode: e.output.mode === 'overprint' ? 'off' : 'overprint' }), 'mod+alt+shift+y'),
  cmd('separationsPreview', false, (e) => setOutput(e, { mode: e.output.mode === 'separations' ? 'off' : 'separations' }), 'shift+f6'),
  cmd('marksPreview', false, (e) => setOutput(e, { marks: !e.output.marks })),
  cmd('runPrintChecks', false, (e) => {
    void runPrintChecks(e, { ink: true })
    requestPanel({ panelId: 'folio.printProfile' })
  }),
  cmd('openInks', false, panel('inks')),
  cmd('openSwatches', false, panel('swatches'), 'f5'),
  cmd('openMarks', false, panel('marks')),
  cmd('exportPdf', false, (e) => openPdfDialog(e), 'mod+e'),
  cmd('openPdf', false, panel('pdf')),
  cmd('openImagesFonts', false, panel('imagesFonts')),
  cmd('openSummary', false, panel('summary')),
  cmd('openStructure', false, panel('structure')),
  cmd('openBooklet', false, panel('booklet')),
  cmd('openPrinting', false, panel('printing'), 'mod+p'),
  cmd('openAttributes', false, panel('attributes')),
  cmd('openColour', false, panel('colour')),
  cmd('openFlattener', false, panel('flattener')),
  cmd('openPrintProfile', false, panel('printProfile')),
  cmd('openFind', false, panel('find'), 'mod+f'),
  cmd('openNotes', false, panel('notes')),
  cmd('openReferences', false, panel('references')),
  cmd('openContents', false, panel('contents')),
  cmd('openIndex', false, panel('index')),
  cmd('openVariables', false, panel('variables')),
  cmd('openConditions', false, panel('conditions')),
  cmd('openBook', false, panel('book')),
  /* with others */
  cmd('addComment', false, (e) => {
    e.company.composing = newAnchor(e)
    e.touch()
  }, 'mod+alt+m'),
  cmd('nextComment', false, (e) => void stepComment(e, 1), 'f8'),
  cmd('previousComment', false, (e) => void stepComment(e, -1), 'shift+f8'),
  cmd('suggesting', true, (e) => setSuggesting(e, !e.company.suggesting), 'mod+f7'),
  cmd('nextChange', false, (e) => stepChange(e, 1), 'f7'),
  cmd('previousChange', false, (e) => stepChange(e, -1), 'shift+f7'),
  cmd('acceptChange', true, (e) => decideHere(e, true)),
  cmd('refuseChange', true, (e) => decideHere(e, false)),
  cmd('saveCheckpoint', true, (e) => {
    void saveCheckpoint(e).then((v) => v && e.say('checkpointSaved', v.label))
  }),
  cmd('openComments', false, () => requestPanel({ panelId: 'core.comments' })),
  cmd('openHistory', false, () => requestPanel({ panelId: 'core.history' })),
  cmd('openChanges', false, panel('changes')),
  /* panels */
  cmd('openDocument', false, panel('document'), 'mod+alt+p'),
  cmd('openMargins', false, panel('margins')),
  cmd('openGuides', false, panel('guides')),
  cmd('openGrids', false, panel('grids')),
  cmd('openSections', false, panel('sections')),
  cmd('openMasters', false, panel('masters')),
  cmd('openFrame', false, panel('frame'), 'mod+b'),
  /* files */
  cmd('openPlace', true, panel('place'), 'mod+shift+d'),
  cmd('openLinks', false, () => requestPanel({ panelId: 'core.links' }), 'mod+shift+l'),
  cmd('updateLinks', true, (e) => {
    void updateLinks(e, e.files())
  }),
  cmd('openPackage', false, panel('package')),
] as const satisfies readonly FolioCommandSpec[]

export const FOLIO_COMMANDS: readonly FolioCommandSpec[] = TABLE

const BY_ID = new Map(FOLIO_COMMANDS.map((c) => [c.id, c]))
export const folioCommand = (id: string): FolioCommandSpec | undefined => BY_ID.get(id)

function toggleGuides(e: FolioEditor, what: 'visible' | 'locked' | 'snap'): boolean {
  const g = e.payload?.setup.guides
  return !!g && setSetup(e, { guides: { ...g, [what]: !g[what] } }, e.text.guides)
}

/** Run a command of the shell's or of Folio's; `false` when it is neither. */
export function runFolioCommand(editor: FolioEditor, id: string, canEdit: boolean): boolean {
  if (id === 'history.undo') return canEdit && editor.undo(), true
  if (id === 'history.redo') return canEdit && editor.redo(), true
  if (id === 'shell.fit') return editor.fitSpread(), true
  if (id === 'shell.zoomIn') return editor.zoomBy(1), true
  if (id === 'shell.zoomOut') return editor.zoomBy(-1), true
  if (id === 'shell.zoomToSelection') return editor.fitSelection(), true
  const c = BY_ID.get(id)
  if (!c) return false
  if (c.mutates && !canEdit) return true
  c.run(editor)
  return true
}
