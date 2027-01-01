import type { MenuEntry } from '@/components/ui/ContextMenu'
import { folioCommand, runFolioCommand } from '@/lib/creative/modes/folio/editor/commands'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { alignSelection, canPaste, shapesWaiting, type AlignEdge } from '@/lib/creative/modes/folio/editor/frames'
import { activeTable, mergeable, splittable } from '@/lib/creative/modes/folio/editor/tables'
import type { FolioCatalog } from '@/lib/creative/modes/folio/i18n/messages'
import { prettyCombo } from '@/lib/creative/tools/shortcuts'

/** Folio's menus, made from its command table: a row's words, key and state are the command's own. */

type Extra = Partial<{ disabled: boolean; checked: boolean; toggle: boolean }>

export class FolioMenu {
  constructor(
    private readonly editor: FolioEditor,
    private readonly text: FolioCatalog,
    private readonly readOnly: boolean,
  ) {}

  item(name: keyof FolioCatalog['commands'], extra: Extra = {}): MenuEntry {
    const c = folioCommand(`folio.${name}`)!
    return {
      id: c.id,
      label: this.text.commands[name],
      shortcut: c.key && prettyCombo(c.key),
      ...extra,
      disabled: extra.disabled || (c.mutates && this.readOnly),
      onSelect: () => void runFolioCommand(this.editor, c.id, !this.readOnly),
    }
  }

  toggle(name: keyof FolioCatalog['commands'], checked: boolean): MenuEntry {
    return this.item(name, { checked, toggle: true })
  }

  align(): MenuEntry {
    const { edges } = this.text.bar
    const none = this.readOnly || !this.editor.selected.size
    return {
      id: 'align',
      label: this.text.bar.align,
      disabled: none,
      submenu: (Object.keys(edges) as AlignEdge[]).map((e) => ({ id: e, label: edges[e], onSelect: () => void alignSelection(this.editor, e) })),
    }
  }

  /** Frames made without drawing them, and what goes in them. */
  insert(): MenuEntry[] {
    return [this.item('openPlace'), { id: 'i0', separator: true }, this.item('insertText'), this.item('insertImage'), this.item('insertRectangle'), this.item('insertEllipse'), this.item('insertPolygon'), this.item('insertTable')]
  }

  /** The table worked on: its rows and columns, its cells, its order. */
  table(): MenuEntry[] {
    const some = !!activeTable(this.editor)?.range
    return [
      {
        id: 'rows',
        label: this.text.tables.rowsAndColumns,
        disabled: this.readOnly,
        submenu: [this.item('rowAbove'), this.item('rowBelow'), this.item('columnBefore'), this.item('columnAfter'), { id: 'r1', separator: true }, this.item('deleteRows', { disabled: !some }), this.item('deleteColumns', { disabled: !some }), { id: 'r2', separator: true }, this.item('distributeRows'), this.item('distributeColumns'), this.item('fitTable'), this.item('fitTableFrame')],
      },
      this.item('mergeCells', { disabled: !mergeable(this.editor) }),
      this.item('splitCells', { disabled: !splittable(this.editor) }),
      this.item('sortUp'),
      this.item('sortDown'),
      this.item('updateTables', { disabled: ![...this.editor.tableSources.values()].includes('stale') }),
      this.item('openTable'),
      this.item('openTableStyles'),
    ]
  }

  /** What a long text is written with, and what is made of it. */
  long(): MenuEntry[] {
    return [this.item('footnote'), this.item('endnote'), { id: 'l0', separator: true }, this.item('openReferences'), this.item('openIndex'), this.item('openVariables'), this.item('openConditions'), this.item('openContents'), { id: 'l1', separator: true }, this.item('updateGenerated'), this.item('openNotes'), this.item('openFind'), this.item('openBook')]
  }

  /** How it prints, and how that is looked at. */
  prepress(): MenuEntry[] {
    const { output } = this.editor
    return [this.toggle('overprintPreview', output.mode === 'overprint'), this.toggle('separationsPreview', output.mode === 'separations'), this.toggle('marksPreview', output.marks), { id: 'p0', separator: true }, this.item('runPrintChecks'), this.item('openPrintProfile'), { id: 'p1', separator: true }, this.item('openSwatches'), this.item('openInks'), this.item('openAttributes'), this.item('openColour'), this.item('openFlattener'), this.item('openMarks'), { id: 'p2', separator: true }, ...this.files()]
  }

  /** What leaves the app: the file, the paper, the package. */
  files(): MenuEntry[] {
    return [this.item('exportPdf'), this.item('openPdf'), this.item('openBooklet'), this.item('openPrinting'), this.item('openStructure'), this.item('openSummary'), this.item('openPackage')]
  }

  /** What is said about the publication, and what was changed in it. */
  comments(): MenuEntry[] {
    const { suggesting } = this.editor.company
    return [this.item('addComment'), this.item('nextComment'), this.item('previousComment'), { id: 'c0', separator: true }, this.toggle('suggesting', suggesting), this.item('nextChange'), this.item('previousChange'), this.item('acceptChange'), this.item('refuseChange'), { id: 'c1', separator: true }, this.item('openComments'), this.item('openChanges')]
  }

  checkpoints(): MenuEntry[] {
    return [this.item('saveCheckpoint'), this.item('openHistory')]
  }

  guides(): MenuEntry[] {
    const s = this.editor.payload!.setup
    return [
      this.toggle('showGuides', s.guides.visible),
      this.toggle('lockGuides', s.guides.locked),
      this.toggle('snapGuides', s.guides.snap),
      { id: 'g1', separator: true },
      this.toggle('showBaseline', s.baseline.visible),
      this.toggle('showGrid', s.grid.visible),
      this.toggle('frameEdges', this.editor.frameEdges),
      this.toggle('showThreads', this.editor.showThreads),
      { id: 'g2', separator: true },
      this.item('openGuides'),
      this.item('openMargins'),
      this.item('openGrids'),
    ]
  }

  fitting(): MenuEntry {
    const image = this.editor.selection().some((l) => l.frame.domain.image)
    return { id: 'fitting', label: this.text.frame.fit, disabled: this.readOnly || !image, submenu: [this.item('fitFill'), this.item('fitContain'), this.item('fitCentre'), this.item('fitFrame')] }
  }

  /** The files the publication places. */
  links(): MenuEntry[] {
    return [this.item('openLinks'), this.item('updateLinks', { disabled: !this.editor.files().some((k) => k.row.status === 'stale') }), this.item('openPackage')]
  }

  /** A right click on the canvas: about the selection, or about the page. */
  canvas(): MenuEntry[] {
    const { editor } = this
    const some = editor.selected.size > 0
    const table = activeTable(editor) ? this.table() : []
    if (editor.cells) return [...table, { id: 't', separator: true }, this.item('delete'), this.item('quickApply'), this.item('clearOverrides')]
    if (editor.textEdit) return [...(table.length ? [{ id: 'table', label: this.text.tables.menu, submenu: table } as MenuEntry] : [this.item('insertTable')]), this.item('paste', { disabled: !canPaste() }), this.item('pageNumber'), this.item('sectionMarker'), this.item('pageCount'), { id: 'long', label: this.text.long.menu, submenu: this.long() }, { id: 's', separator: true }, this.item('convertQuotes'), this.toggle('smartQuotes', editor.payload!.setup.smartQuotes), this.item('autoflow'), this.item('unlink'), { id: 's3', separator: true }, { id: 'review', label: this.text.workspace.review, submenu: this.comments() }, this.item('quickApply'), this.item('clearOverrides'), this.item('openStyles')]
    if (!some) {
      return [
        this.item('paste', { disabled: !canPaste() }),
        this.item('pasteInPlace', { disabled: !canPaste() }),
        this.item('pasteShapes', { disabled: !shapesWaiting() }),
        this.item('selectAll'),
        { id: 'insert', label: this.text.bar.insert, disabled: this.readOnly, submenu: this.insert() },
        { id: 's1', separator: true },
        { id: 'guides', label: this.text.bar.guides, submenu: this.guides() },
        this.item('fitPage'),
        this.toggle('preview', editor.preview),
        { id: 's2', separator: true },
        this.item('addPage', { disabled: editor.scope.kind === 'master' }),
        this.item('openSections'),
        { id: 'long', label: this.text.long.menu, submenu: this.long() },
        { id: 'prepress', label: this.text.workspace.prepress, submenu: this.prepress() },
        { id: 'files', label: this.text.pdf.formats.pdf, submenu: this.files() },
        { id: 'review', label: this.text.workspace.review, submenu: [...this.comments(), { id: 'c2', separator: true }, ...this.checkpoints()] },
        this.item('openDocument'),
      ]
    }
    const text = editor.selection().some((l) => l.frame.domain.text)
    const inText = editor.selection().some((l) => l.frame.domain.anchor)
    if (editor.shapeOf) return [this.item('addPoint'), ...(editor.shapeOf.of ? [] : [this.item('togglePoint', { disabled: !editor.shapeOf.point })]), this.item('delete', { disabled: !editor.shapeOf.point })]
    return [
      this.item('enter', { disabled: editor.selected.size !== 1 }),
      ...(table.length ? [{ id: 'table', label: this.text.tables.menu, submenu: table } as MenuEntry] : []),
      { id: 's0', separator: true },
      this.item('cut'),
      this.item('copy'),
      this.item('paste', { disabled: !canPaste() }),
      this.item('duplicate'),
      this.item('delete'),
      { id: 's1', separator: true },
      { id: 'arrange', label: this.text.bar.arrange, disabled: this.readOnly, submenu: [this.item('front'), this.item('forward'), this.item('backward'), this.item('back')] },
      this.align(),
      this.fitting(),
      this.item('editShape', { disabled: editor.selected.size !== 1 }),
      ...(inText ? [this.item('release')] : []),
      this.item('lock'),
      this.item('unlockAll'),
      { id: 's2', separator: true },
      ...(text ? [this.item('autoflow'), this.item('unlink')] : []),
      ...(editor.selection().some((l) => l.frame.domain.image) ? this.links() : []),
      this.item('quickApply'),
      this.item('openAttributes'),
      this.item('clearOverrides'),
      this.item('openStyles'),
      this.item('openFrame'),
    ]
  }
}
