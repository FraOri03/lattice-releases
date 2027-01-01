import { onCatalog } from '@/lib/i18n'
import { registerTraceExports } from './io/formats'
import { creativeCommands, type CreativeCommand } from '../../shell/commandGate'
import { registerCursor } from '../../tools/cursors'
import { divergenceFor, registerDivergence, type ToolDivergence } from '../../tools/divergence'
import { extendCreativeCatalogue } from '../../tools/terminology'
import { creativeShortcuts, type ShortcutBinding } from '../../tools/shortcuts'
import { creativeTools, installSharedTools, type CreativeTool } from '../../tools/toolRegistry'
import { SAME_KEYS } from './editor/select'
import { PATHFINDER_OPS } from './editor/pathfinder'
import { ARRANGE_OPS } from './editor/structure'
import { ALIGN_EDGES, DISTRIBUTE_KINDS } from './editor/align'
import { BOOLEAN_OPS } from './geometry/boolean'
import { traceEn, traceIt } from './i18n/messages'
import { registerPaintCatalogue } from '../../services/paintMessages'
import { registerConstructionCatalogue } from '../../services/constructionMessages'
import { registerTraceRenderProvider } from './render/exportRender'
import { registerTraceIcons } from './icons'
import { TRACE_MODE_ID } from './model/types'
import { registerTraceObjectVersions } from './model/serialize'
import { creativePanels } from '../../shell/panelRegistry'
import { creativeStatusSlots } from '../../shell/statusBar'
import { contributeToPreset, registerModePresets, WORKSPACE_PRESETS, type WorkspaceBarSpec, type WorkspacePreset } from '../../shell/workspaces'

/**
 * Everything Trace adds to the Creative Core's registries (26.1 onwards),
 * installed once, from inside the Trace chunk.
 *
 * The Core owns the registries and knows nothing about Trace; Trace fills them
 * when it loads — its words into the catalogue, its commands into the gate,
 * its keys into the shortcut map under its own scope, where a conflict with a
 * shared key throws at startup naming both claimants (25.3). Each later
 * subphase adds its own entries here, so the whole of what Trace contributes
 * is one file to read.
 */

const cmd = (id: string, labelKey: string, mutates: boolean): CreativeCommand => ({
  id,
  labelKey,
  mutates,
  modeId: TRACE_MODE_ID,
})

/** The select-same commands, one per property (26.2). */
export const SAME_COMMANDS: readonly { key: (typeof SAME_KEYS)[number]; id: string; labelKey: string }[] = [
  { key: 'fill', id: 'trace.select.sameFill', labelKey: 'trace.select.sameFill' },
  { key: 'stroke', id: 'trace.select.sameStroke', labelKey: 'trace.select.sameStroke' },
  { key: 'strokeWeight', id: 'trace.select.sameStrokeWeight', labelKey: 'trace.select.sameStrokeWeight' },
  { key: 'fillAndStroke', id: 'trace.select.sameFillAndStroke', labelKey: 'trace.select.sameFillAndStroke' },
  { key: 'opacity', id: 'trace.select.sameOpacity', labelKey: 'trace.select.sameOpacity' },
  { key: 'blend', id: 'trace.select.sameBlend', labelKey: 'trace.select.sameBlend' },
  { key: 'appearance', id: 'trace.select.sameAppearance', labelKey: 'trace.select.sameAppearance' },
]

export const TRACE_COMMANDS: readonly CreativeCommand[] = [
  cmd('trace.view.preview', 'trace.view.preview', false),
  cmd('trace.view.outline', 'trace.view.outline', false),
  cmd('trace.view.pixel', 'trace.view.pixel', false),
  cmd('trace.view.actualSize', 'trace.view.actualSize', false),
  cmd('trace.view.rotateLeft', 'trace.view.rotateLeft', false),
  cmd('trace.view.rotateRight', 'trace.view.rotateRight', false),
  cmd('trace.view.resetRotation', 'trace.view.resetRotation', false),
  // 26.2 — the tools are commands too: a key picks them through the gate
  cmd('trace.direct', 'trace.tool.direct', false),
  cmd('trace.lasso', 'trace.tool.lasso', false),
  // selecting changes no document, so Review may select (25.9)
  cmd('trace.select.all', 'trace.select.all', false),
  cmd('trace.select.none', 'trace.select.none', false),
  cmd('trace.select.inverse', 'trace.select.inverse', false),
  cmd('trace.select.allInLayer', 'trace.select.allInLayer', false),
  cmd('trace.select.above', 'trace.select.above', false),
  cmd('trace.select.below', 'trace.select.below', false),
  cmd('trace.select.exitGroup', 'trace.select.exitGroup', false),
  ...SAME_COMMANDS.map((c) => cmd(c.id, c.labelKey, false)),
  cmd('trace.transform.again', 'trace.transform.again', true),
  cmd('trace.transform.sequence', 'trace.transform.sequence', true),
  cmd('trace.transform.flipH', 'trace.transform.flipH', true),
  cmd('trace.transform.flipV', 'trace.transform.flipV', true),
  cmd('trace.transform.rotateCw', 'trace.transform.rotateCw', true),
  cmd('trace.transform.rotateCcw', 'trace.transform.rotateCcw', true),
  cmd('trace.transform.reset', 'trace.transform.reset', true),
  cmd('trace.edit.delete', 'trace.transform.delete', true),
  // the suite's clipboard (25.5): copying changes nothing, so Review may copy
  cmd('trace.edit.copy', 'trace.edit.copy', false),
  cmd('trace.edit.cut', 'trace.edit.cut', true),
  cmd('trace.edit.paste', 'trace.edit.paste', true),
  cmd('trace.edit.pasteInPlace', 'trace.edit.pasteInPlace', true),
  cmd('trace.edit.pasteInFront', 'trace.edit.pasteInFront', true),
  cmd('trace.edit.pasteInBack', 'trace.edit.pasteInBack', true),
  cmd('trace.snap.toggle', 'trace.snap.toggle', false),
  cmd('trace.bounds.toggle', 'trace.transform.bounds', false),
  // 26.3 — the drawing tools, and what is done to anchors and paths
  cmd('trace.pen', 'trace.tool.pen', false),
  // Illustrator's Pen family: Add, Delete and Anchor Point beside the Pen
  cmd('trace.addAnchor', 'trace.tool.addAnchor', false),
  cmd('trace.deleteAnchor', 'trace.tool.deleteAnchor', false),
  cmd('trace.anchorPoint', 'trace.tool.anchorPoint', false),
  cmd('trace.curvature', 'trace.tool.curvature', false),
  cmd('trace.pencil', 'trace.tool.pencil', false),
  cmd('trace.scissors', 'trace.tool.scissors', false),
  cmd('trace.knife', 'trace.tool.knife', false),
  cmd('trace.pen.stop', 'trace.pen.stop', false),
  cmd('trace.anchor.next', 'trace.path.nextAnchor', false),
  cmd('trace.anchor.previous', 'trace.path.previousAnchor', false),
  cmd('trace.anchor.corner', 'trace.path.corner', true),
  cmd('trace.anchor.smooth', 'trace.path.smooth', true),
  cmd('trace.anchor.mirrored', 'trace.path.mirrored', true),
  cmd('trace.anchor.retract', 'trace.path.retract', true),
  cmd('trace.anchor.add', 'trace.path.addAnchor', true),
  cmd('trace.anchor.delete', 'trace.path.deleteAnchor', true),
  cmd('trace.path.join', 'trace.path.join', true),
  cmd('trace.path.averageJoin', 'trace.path.averageJoin', true),
  cmd('trace.path.average', 'trace.path.average', true),
  cmd('trace.path.close', 'trace.path.close', true),
  cmd('trace.path.closeSmooth', 'trace.path.closeSmooth', true),
  cmd('trace.path.reverse', 'trace.path.reverse', true),
  cmd('trace.path.simplify', 'trace.path.simplify', true),
  cmd('trace.path.split', 'trace.path.split', true),
  // 26.4 — live shapes, the Pathfinder, compound paths and compound shapes
  cmd('trace.rect', 'trace.tool.rect', false),
  cmd('trace.ellipse', 'trace.tool.ellipse', false),
  cmd('trace.polygon', 'trace.tool.polygon', false),
  cmd('trace.star', 'trace.tool.star', false),
  cmd('trace.line', 'trace.tool.line', false),
  cmd('trace.spiral', 'trace.tool.spiral', false),
  cmd('trace.shapeBuilder', 'trace.tool.shapeBuilder', false),
  ...PATHFINDER_OPS.map((op) => cmd(`trace.pathfinder.${op}`, `trace.pathfinder.ops.${op}`, true)),
  ...BOOLEAN_OPS.map((op) => cmd(`trace.compoundShape.${op}`, 'trace.pathfinder.compoundShape', true)),
  cmd('trace.compoundPath.make', 'trace.pathfinder.compoundPath', true),
  cmd('trace.compoundPath.release', 'trace.pathfinder.releaseCompound', true),
  cmd('trace.expand', 'trace.shape.expand', true),
  cmd('trace.fillRule.nonzero', 'trace.pathfinder.nonzero', true),
  cmd('trace.fillRule.evenodd', 'trace.pathfinder.evenodd', true),
  cmd('trace.offsetPath', 'trace.pathfinder.offset', true),
  cmd('trace.outlineStroke', 'trace.pathfinder.outlineStroke', true),
  // 26.5 — paint
  cmd('trace.gradient', 'trace.tool.gradient', false),
  // 26.8 — type
  cmd('trace.typeOnPath', 'trace.tool.typeOnPath', false),
  cmd('trace.type.outlines', 'trace.text.createOutlines', true),
  cmd('trace.type.toArea', 'trace.text.toArea', true),
  cmd('trace.type.toPoint', 'trace.text.toPoint', true),
  // which slot paint goes into is the person's focus, not the document's
  cmd('trace.paint.swapFocus', 'trace.paint.commands.swapFocus', false),
  cmd('trace.paint.swap', 'trace.paint.commands.swap', true),
  cmd('trace.paint.defaults', 'trace.paint.commands.defaults', true),
  cmd('trace.paint.none', 'trace.paint.commands.none', true),
  cmd('trace.pattern.make', 'trace.paint.makePattern', true),
  // 26.7 — structure
  cmd('trace.object.group', 'trace.structure.group', true),
  cmd('trace.object.ungroup', 'trace.structure.ungroup', true),
  cmd('trace.object.lock', 'trace.structure.lock', true),
  cmd('trace.object.unlockAll', 'trace.structure.unlockAll', true),
  cmd('trace.object.hide', 'trace.structure.hide', true),
  cmd('trace.object.showAll', 'trace.structure.showAll', true),
  ...ARRANGE_OPS.map((op) => cmd(`trace.arrange.${op}`, `trace.structure.${op}`, true)),
  cmd('trace.clip.make', 'trace.structure.clipMake', true),
  cmd('trace.clip.release', 'trace.structure.clipRelease', true),
  cmd('trace.opacityMask.make', 'trace.structure.maskMake', true),
  cmd('trace.opacityMask.release', 'trace.structure.maskRelease', true),
  cmd('trace.layer.new', 'trace.structure.newLayer', true),
  cmd('trace.layer.newSub', 'trace.structure.newSublayer', true),
  cmd('trace.layer.delete', 'trace.structure.deleteLayer', true),
  // entering a group changes what is edited, not the drawing
  cmd('trace.isolate.enter', 'trace.structure.enterIsolation', false),
  // 26.12: SVG, PDF, Illustrator files and images come in as editable artwork
  cmd('trace.import', 'trace.import.title', true),
  // 37.23: a drawing is a tab, so another can be started beside it — an edit
  // of the project, which a viewer cannot make
  cmd('trace.newDrawing', 'trace.doc.newDrawing', true),
  // 26.9 — symbols; 37.10 — components as in Figma: the main is edited in place,
  // so going to it changes nothing and restoring it is an edit
  cmd('trace.symbol.new', 'trace.symbols.createComponent', true),
  cmd('trace.symbol.edit', 'trace.symbols.goToMain', false),
  cmd('trace.symbol.restoreMain', 'trace.symbols.restoreMain', true),
  // 37.11: Figma's names — Detach instance, Reset all changes — and Push changes to the main
  cmd('trace.symbol.break', 'trace.symbols.breakLink', true),
  cmd('trace.symbol.resetOverrides', 'trace.symbols.resetAll', true),
  cmd('trace.symbol.push', 'trace.symbols.pushToMain', true),
  // 37.12: components as variants of one set
  cmd('trace.symbol.combineVariants', 'trace.symbols.combineVariants', true),
  // 26.10 — the Artboard tool is a tool like the others; align and distribute
  // edit; showing rulers, guides and the grid changes the view, not the drawing
  cmd('trace.artboard', 'trace.artboards.tool', false),
  // 26.13: commenting is not editing — a commenter comments in Review
  cmd('trace.comment', 'trace.comments.tool', false),
  ...ALIGN_EDGES.map((e) => cmd(`trace.align.${e}`, `trace.align.edges.${e}`, true)),
  // 36.21: centred on both axes, one step
  cmd('trace.align.center', 'trace.align.centerBoth', true),
  ...DISTRIBUTE_KINDS.map((k) => cmd(`trace.distribute.${k}`, `trace.align.distribute.${k}`, true)),
  cmd('trace.view.rulers', 'trace.rulers.show', false),
  cmd('trace.view.guides', 'trace.guides.show', false),
  cmd('trace.view.grid', 'trace.grid.show', false),
  cmd('trace.view.smartGuides', 'trace.snapping.smartGuides', false),
  // 26.11: ways of looking at print — none of them changes the document
  cmd('trace.view.proof', 'trace.color.proof', false),
  cmd('trace.view.gamut', 'trace.color.gamut', false),
  cmd('trace.view.overprint', 'trace.color.outputModes.overprint', false),
  cmd('trace.view.separations', 'trace.color.outputModes.separations', false),
  // Illustrator's Window menu keys: bringing a panel forward changes nothing
  cmd('trace.panel.layers', 'trace.panels.layers', false),
  cmd('trace.panel.color', 'trace.panels.color', false),
  cmd('trace.panel.align', 'trace.panels.align', false),
  cmd('trace.panel.transform', 'trace.panels.transform', false),
  cmd('trace.panel.symbols', 'trace.panels.symbols', false),
  // the document's setup — its unit and its bleed, the Core's (pagina al vivo)
  cmd('trace.document.setup', 'trace.docSetup.title', true),
  // Image Trace: a placed image into vector paths
  cmd('trace.image.trace', 'trace.imageTrace.title', true),
]

const key = (combo: string, commandId: string, labelKey: string): ShortcutBinding => ({
  combo,
  commandId,
  scope: 'mode',
  modeId: TRACE_MODE_ID,
  labelKey,
})

/** A key Illustrator also binds the command to, left out of the reference: the same command on another keyboard. */
const alias = (combo: string, commandId: string, labelKey: string): ShortcutBinding => ({ ...key(combo, commandId, labelKey), alias: true })
/** Illustrator's key for a command where the suite's shared map has the key for something else. */
const over = (combo: string, commandId: string, labelKey: string): ShortcutBinding => ({ ...key(combo, commandId, labelKey), overrides: true })

/**
 * Trace's keys are Illustrator's (owner, 2026-11-21): the Windows defaults of
 * Illustrator, Cmd for Ctrl on a Mac, for every command Trace has. Where the
 * suite's shared map gives Illustrator's key to something else — Ctrl+2 zooms
 * to the selection, Ctrl+Alt+2 and Ctrl+Alt+3 switch work modes — Trace takes
 * it over (`over`), and the shared command stays in its menus. Keys the
 * browser keeps for itself (Ctrl+N, Ctrl+T, Ctrl+W) cannot be had: New drawing
 * is Ctrl+Alt+N. The arrows that stood in for the bracket keys stay as aliases,
 * because on an Italian keyboard a bracket is AltGr.
 */
export const TRACE_SHORTCUTS: readonly ShortcutBinding[] = [
  // View
  key('mod+y', 'trace.view.outline', 'trace.view.outline'),
  key('mod+alt+y', 'trace.view.pixel', 'trace.view.pixel'),
  key('mod+shift+y', 'trace.view.gamut', 'trace.color.gamut'),
  key('mod+alt+shift+y', 'trace.view.overprint', 'trace.color.outputModes.overprint'),
  key('mod+1', 'trace.view.actualSize', 'trace.view.actualSize'),
  alias('mod+alt+0', 'shell.fit', 'creative.shell.fit'),
  key('mod+r', 'trace.view.rulers', 'trace.rulers.show'),
  key('mod+;', 'trace.view.guides', 'trace.guides.show'),
  alias('mod+shift+;', 'trace.view.guides', 'trace.guides.show'),
  key("mod+'", 'trace.view.grid', 'trace.grid.show'),
  key('mod+u', 'trace.view.smartGuides', 'trace.snapping.smartGuides'),
  key("mod+alt+'", 'trace.snap.toggle', 'trace.snap.toggle'),
  key('shift+h', 'trace.view.resetRotation', 'trace.view.resetRotation'),
  // File
  key('mod+shift+p', 'trace.import', 'trace.import.title'),
  key('mod+alt+n', 'trace.newDrawing', 'trace.doc.newDrawing'),
  key('mod+alt+p', 'trace.document.setup', 'trace.docSetup.title'),
  // Selection tools and selecting
  key('a', 'trace.direct', 'trace.tool.direct'),
  key('q', 'trace.lasso', 'trace.tool.lasso'),
  key('mod+a', 'trace.select.all', 'trace.select.all'),
  key('mod+shift+a', 'trace.select.none', 'trace.select.none'),
  key('mod+alt+]', 'trace.select.above', 'trace.select.above'),
  key('mod+alt+[', 'trace.select.below', 'trace.select.below'),
  alias('alt+ArrowUp', 'trace.select.above', 'trace.select.above'),
  alias('alt+ArrowDown', 'trace.select.below', 'trace.select.below'),
  // Edit
  key('mod+c', 'trace.edit.copy', 'trace.edit.copy'),
  key('mod+x', 'trace.edit.cut', 'trace.edit.cut'),
  key('mod+v', 'trace.edit.paste', 'trace.edit.paste'),
  key('mod+f', 'trace.edit.pasteInFront', 'trace.edit.pasteInFront'),
  key('mod+b', 'trace.edit.pasteInBack', 'trace.edit.pasteInBack'),
  key('mod+shift+v', 'trace.edit.pasteInPlace', 'trace.edit.pasteInPlace'),
  key('mod+d', 'trace.transform.again', 'trace.transform.again'),
  key('mod+alt+d', 'trace.transform.sequence', 'trace.transform.sequence'),
  // Pen and its family, as Illustrator's toolbar has them
  key('p', 'trace.pen', 'trace.tool.pen'),
  key('+', 'trace.addAnchor', 'trace.tool.addAnchor'),
  alias('shift++', 'trace.addAnchor', 'trace.tool.addAnchor'),
  alias('=', 'trace.addAnchor', 'trace.tool.addAnchor'),
  key('-', 'trace.deleteAnchor', 'trace.tool.deleteAnchor'),
  key('shift+c', 'trace.anchorPoint', 'trace.tool.anchorPoint'),
  key('shift+~', 'trace.curvature', 'trace.tool.curvature'),
  // there is no ~ key on an Italian keyboard: Shift+P stays the Curvature pen's there
  alias('shift+p', 'trace.curvature', 'trace.tool.curvature'),
  key('n', 'trace.pencil', 'trace.tool.pencil'),
  key('c', 'trace.scissors', 'trace.tool.scissors'),
  key('k', 'trace.knife', 'trace.tool.knife'),
  key('mod+j', 'trace.path.join', 'trace.path.join'),
  key('mod+alt+shift+j', 'trace.path.averageJoin', 'trace.path.averageJoin'),
  key('mod+alt+j', 'trace.path.average', 'trace.path.average'),
  // Shapes
  key('m', 'trace.rect', 'trace.tool.rect'),
  key('l', 'trace.ellipse', 'trace.tool.ellipse'),
  key('\\', 'trace.line', 'trace.tool.line'),
  key('shift+m', 'trace.shapeBuilder', 'trace.tool.shapeBuilder'),
  key('mod+8', 'trace.compoundPath.make', 'trace.pathfinder.compoundPath'),
  key('mod+alt+shift+8', 'trace.compoundPath.release', 'trace.pathfinder.releaseCompound'),
  // Paint
  key('g', 'trace.gradient', 'trace.tool.gradient'),
  key('x', 'trace.paint.swapFocus', 'trace.paint.commands.swapFocus'),
  key('shift+x', 'trace.paint.swap', 'trace.paint.commands.swap'),
  key('d', 'trace.paint.defaults', 'trace.paint.commands.defaults'),
  key('/', 'trace.paint.none', 'trace.paint.commands.none'),
  // Type: the suite's Type tool is T; Type on a Path beside it; Create Outlines
  key('shift+t', 'trace.typeOnPath', 'trace.tool.typeOnPath'),
  key('mod+shift+o', 'trace.type.outlines', 'trace.text.createOutlines'),
  // Object
  key('mod+g', 'trace.object.group', 'trace.structure.group'),
  key('mod+shift+g', 'trace.object.ungroup', 'trace.structure.ungroup'),
  over('mod+2', 'trace.object.lock', 'trace.structure.lock'),
  over('mod+alt+2', 'trace.object.unlockAll', 'trace.structure.unlockAll'),
  key('mod+3', 'trace.object.hide', 'trace.structure.hide'),
  over('mod+alt+3', 'trace.object.showAll', 'trace.structure.showAll'),
  key('mod+]', 'trace.arrange.forward', 'trace.structure.forward'),
  key('mod+[', 'trace.arrange.backward', 'trace.structure.backward'),
  key('mod+shift+}', 'trace.arrange.front', 'trace.structure.front'),
  key('mod+shift+{', 'trace.arrange.back', 'trace.structure.back'),
  alias('mod+shift+]', 'trace.arrange.front', 'trace.structure.front'),
  alias('mod+shift+[', 'trace.arrange.back', 'trace.structure.back'),
  alias('mod+ArrowUp', 'trace.arrange.forward', 'trace.structure.forward'),
  alias('mod+ArrowDown', 'trace.arrange.backward', 'trace.structure.backward'),
  alias('mod+shift+ArrowUp', 'trace.arrange.front', 'trace.structure.front'),
  alias('mod+shift+ArrowDown', 'trace.arrange.back', 'trace.structure.back'),
  key('mod+7', 'trace.clip.make', 'trace.structure.clipMake'),
  key('mod+alt+7', 'trace.clip.release', 'trace.structure.clipRelease'),
  // Symbols: F8 as in Illustrator; Figma's keys for components stay beside it
  key('F8', 'trace.symbol.new', 'trace.symbols.createComponent'),
  key('mod+alt+k', 'trace.symbol.new', 'trace.symbols.createComponent'),
  key('mod+alt+b', 'trace.symbol.break', 'trace.symbols.breakLink'),
  // Artboards
  key('shift+o', 'trace.artboard', 'trace.artboards.tool'),
  // Window: the panels on Illustrator's function keys
  key('F7', 'trace.panel.layers', 'trace.panels.layers'),
  key('F6', 'trace.panel.color', 'trace.panels.color'),
  key('shift+F7', 'trace.panel.align', 'trace.panels.align'),
  key('shift+F8', 'trace.panel.transform', 'trace.panels.transform'),
  key('mod+shift+F11', 'trace.panel.symbols', 'trace.panels.symbols'),
]

/** Trace's own tools (26.2). The shared twelve are the suite's. */
export const TRACE_TOOLS: readonly Omit<CreativeTool, 'implementedBy'>[] = [
  {
    id: 'trace.direct',
    kind: 'tool',
    iconId: 'trace.tool.direct',
    labelKey: 'trace.tool.direct',
    hintKey: 'trace.toolHint.direct',
    cursorId: 'tool.trace.direct',
    interaction: {
      click: 'select the anchor or segment under the pointer; on a path body, all of its anchors',
      drag: 'move the selected anchors, or marquee-select anchors on empty canvas',
      modifierDrag: 'shift adds to the selection, alt subtracts from it',
    },
  },
  {
    id: 'trace.lasso',
    kind: 'tool',
    iconId: 'trace.tool.lasso',
    labelKey: 'trace.tool.lasso',
    hintKey: 'trace.toolHint.lasso',
    cursorId: 'tool.trace.lasso',
    interaction: {
      drag: 'select every object the drawn region touches',
      modifierDrag: 'shift adds, alt subtracts, shift+alt intersects; the modifier key selects anchors instead',
    },
  },
  {
    id: 'trace.pen',
    kind: 'tool',
    iconId: 'trace.tool.pen',
    labelKey: 'trace.tool.pen',
    hintKey: 'trace.toolHint.pen',
    cursorId: 'tool.trace.pen',
    interaction: {
      click: 'place a corner anchor; on the first anchor, close the path',
      drag: 'place a smooth anchor and pull out its handles',
      modifierDrag: 'alt breaks the handles, space moves the anchor, shift constrains to 45°',
    },
  },
  {
    id: 'trace.addAnchor',
    kind: 'tool',
    iconId: 'trace.tool.addAnchor',
    labelKey: 'trace.tool.addAnchor',
    hintKey: 'trace.toolHint.addAnchor',
    cursorId: 'tool.trace.addAnchor',
    interaction: { click: 'on a path, add an anchor point there, keeping its shape' },
  },
  {
    id: 'trace.deleteAnchor',
    kind: 'tool',
    iconId: 'trace.tool.deleteAnchor',
    labelKey: 'trace.tool.deleteAnchor',
    hintKey: 'trace.toolHint.deleteAnchor',
    cursorId: 'tool.trace.deleteAnchor',
    interaction: { click: 'on an anchor point, delete it, keeping the path as close to its shape as it can' },
  },
  {
    id: 'trace.anchorPoint',
    kind: 'tool',
    iconId: 'trace.tool.anchorPoint',
    labelKey: 'trace.tool.anchorPoint',
    hintKey: 'trace.toolHint.anchorPoint',
    cursorId: 'tool.trace.anchorPoint',
    interaction: {
      click: 'on a smooth anchor, make it a corner; on a corner, make it smooth',
      drag: 'from an anchor, pull out a new pair of handles',
    },
  },
  {
    id: 'trace.curvature',
    kind: 'tool',
    iconId: 'trace.tool.curvature',
    labelKey: 'trace.tool.curvature',
    hintKey: 'trace.toolHint.curvature',
    cursorId: 'tool.trace.curvature',
    interaction: {
      click: 'place a point the path curves smoothly through',
      modifierDrag: 'alt-click places a corner',
    },
  },
  {
    id: 'trace.pencil',
    kind: 'tool',
    iconId: 'trace.tool.pencil',
    labelKey: 'trace.tool.pencil',
    hintKey: 'trace.toolHint.pencil',
    cursorId: 'tool.trace.pencil',
    interaction: { drag: 'draw freehand; the path is fitted within the chosen fidelity' },
  },
  {
    id: 'trace.scissors',
    kind: 'tool',
    iconId: 'trace.tool.scissors',
    labelKey: 'trace.tool.scissors',
    hintKey: 'trace.toolHint.scissors',
    cursorId: 'tool.trace.scissors',
    interaction: { click: 'cut the path under the pointer at that point' },
  },
  {
    id: 'trace.knife',
    kind: 'tool',
    iconId: 'trace.tool.knife',
    labelKey: 'trace.tool.knife',
    hintKey: 'trace.toolHint.knife',
    cursorId: 'tool.trace.knife',
    interaction: { drag: 'cut the filled shapes the line crosses along the line' },
  },
  ...(
    [
      ['rect', 'drag for a rectangle; shift for a square, alt from the centre'],
      ['ellipse', 'drag for an ellipse; shift for a circle, alt from the centre'],
      ['polygon', 'drag from the centre for a regular polygon'],
      ['star', 'drag from the centre for a star'],
      ['line', 'drag for a straight line; shift for 45° steps'],
      ['spiral', 'drag from the centre for a spiral'],
    ] as const
  ).map(([kind, drag]) => ({
    id: `trace.${kind}`,
    kind: 'tool' as const,
    iconId: `trace.tool.${kind}`,
    labelKey: `trace.tool.${kind}`,
    hintKey: `trace.toolHint.${kind}`,
    cursorId: 'tool.trace.shape',
    interaction: { click: 'place a shape of the default size, to be sized by number', drag },
  })),
  {
    id: 'trace.shapeBuilder',
    kind: 'tool',
    iconId: 'trace.tool.shapeBuilder',
    labelKey: 'trace.tool.shapeBuilder',
    hintKey: 'trace.toolHint.shapeBuilder',
    cursorId: 'tool.trace.shapeBuilder',
    interaction: {
      click: 'merge the region under the pointer into a shape of its own',
      drag: 'merge every region the drag crosses into one shape',
      modifierDrag: 'alt removes the regions instead',
    },
  },
  {
    id: 'trace.gradient',
    kind: 'tool',
    iconId: 'trace.tool.gradient',
    labelKey: 'trace.tool.gradient',
    hintKey: 'trace.toolHint.gradient',
    cursorId: 'tool.trace.gradient',
    interaction: {
      click: 'on the gradient axis, add a stop there',
      drag: 'lay a gradient across the selection, or move a handle or a stop',
      modifierDrag: 'shift constrains the axis to 45°; a stop dragged off the axis is removed',
    },
  },
  {
    id: 'trace.artboard',
    kind: 'tool',
    iconId: 'trace.tool.artboard',
    labelKey: 'trace.artboards.tool',
    hintKey: 'trace.artboards.toolHint',
    cursorId: 'tool.trace.artboard',
    interaction: {
      click: 'make the artboard under the pointer the active one',
      drag: 'draw a new artboard, move one, or resize one from its edges and corners',
      modifierDrag: 'shift keeps a move horizontal or vertical; holding the platform modifier suspends snapping',
    },
  },
  {
    id: 'trace.comment',
    kind: 'tool',
    iconId: 'tool.comments',
    labelKey: 'trace.comments.tool',
    hintKey: 'trace.comments.toolHint',
    cursorId: 'tool.trace.comment',
    interaction: {
      click: 'on an object, start a comment on it; on the canvas, a comment on that point; on a pin, open its thread',
      drag: 'start a comment on the area dragged',
    },
  },
  {
    id: 'trace.typeOnPath',
    kind: 'tool',
    iconId: 'trace.tool.typeOnPath',
    labelKey: 'trace.tool.typeOnPath',
    hintKey: 'trace.toolHint.typeOnPath',
    cursorId: 'tool.trace.typeOnPath',
    interaction: {
      click: 'on a path, set type along it and start editing; on a text, place the caret',
      drag: 'in the text being edited, select',
      doubleClick: 'select a word; a third click, the paragraph',
    },
  },
]

/** The shared tools Trace offers, and its own, in rail order. */
export const TRACE_TOOL_IDS: readonly string[] = [
  'select',
  'trace.direct',
  'trace.lasso',
  'trace.pen',
  'trace.addAnchor',
  'trace.deleteAnchor',
  'trace.anchorPoint',
  'trace.curvature',
  'trace.pencil',
  'trace.scissors',
  'trace.knife',
  'trace.rect',
  'trace.ellipse',
  'trace.polygon',
  'trace.star',
  'trace.line',
  'trace.spiral',
  'trace.shapeBuilder',
  'trace.gradient',
  // 26.8: the suite's Type tool, and Trace's Type on a Path
  'text',
  'trace.typeOnPath',
  'eyedropper',
  'transform',
  // 26.10: the Artboard tool, and the suite's Align
  'trace.artboard',
  'align',
  // 26.13: comments, on objects, points and areas
  'trace.comment',
  'hand',
  'zoom',
]

/**
 * The rail's families (26.18), as Illustrator groups its toolbar: one button
 * each, showing the one last used, the others a long press away. The shapes'
 * family is the one in the picture every Illustrator user has — rectangle,
 * ellipse, polygon, star, line — with the spiral after them.
 */
export const TRACE_TOOL_FAMILIES: readonly (readonly string[])[] = [
  ['trace.direct', 'trace.lasso'],
  ['trace.pen', 'trace.addAnchor', 'trace.deleteAnchor', 'trace.anchorPoint', 'trace.curvature'],
  ['trace.scissors', 'trace.knife'],
  ['trace.rect', 'trace.ellipse', 'trace.polygon', 'trace.star', 'trace.line', 'trace.spiral'],
  ['text', 'trace.typeOnPath'],
]

/**
 * The Pen's cursors, one per intent (26.3): the nib, and beside it the mark
 * of what the next click does — a cross to start, a circle to close, a slash
 * to continue, plus and minus to add and delete, a caret to convert. The same
 * intent is said in words in the context bar, so it is never cursor-only.
 */
const NIB = 'M4 20l2.5-8.5L14 4l6 6-7.5 7.5z'
const SLIT = 'M4 20l6-6'
export const PEN_CURSOR_MARKS: Readonly<Record<string, readonly string[]>> = {
  place: [],
  new: ['M17 16l4 4M21 16l-4 4'],
  close: ['M19 16a2 2 0 1 0 0.01 0'],
  continue: ['M16 21l5-5'],
  join: ['M16 18h6M16 16v4M22 16v4'],
  add: ['M19 15v6M16 18h6'],
  delete: ['M16 18h6'],
  convert: ['M16 20l3-4 3 4'],
  // over the anchor just placed: the caret the vector editors show there
  retract: ['M16 20l3-4 3 4'],
}

export const TRACE_DIVERGENCES: readonly ToolDivergence[] = [
  {
    toolId: 'transform',
    modeId: TRACE_MODE_ID,
    behaviour:
      'double-clicking resets rotation, scale and shear and leaves each object centred where it was, ' +
      'instead of setting its transform to the identity',
    reason:
      'a vector object’s transform carries its placement as well as its shape, and paths drawn in place ' +
      'keep their position in the transform; the literal identity would move every object to the ' +
      'document’s origin, which is a relocation nobody double-clicked for',
  },
]

/** The Symbols panel's id (26.9). */
export const TRACE_SYMBOLS_PANEL = 'trace.symbols'
/** The Artboards panel's, and the guides-grid-snapping panel's (26.10). */
export const TRACE_ARTBOARDS_PANEL = 'trace.artboards'
export const TRACE_GUIDES_PANEL = 'trace.guides'
/** Colour and print: the document's colour, proofing, the output preview (26.11). */
export const TRACE_COLOR_PANEL = 'trace.color'
/** Construction: the artwork's geometry recognised and drawn (26.17); Geometrize: a copy of it on exact lines and arcs (26.21). */
export const TRACE_CONSTRUCTION_PANEL = 'trace.construction'
export const TRACE_GEOMETRIZE_PANEL = 'trace.geometrize'
/** Align, as Illustrator's panel: icon buttons, one click each (36.21). */
export const TRACE_ALIGN_PANEL = 'trace.align'
/** The status bar's collaboration slot (26.13). */
export const TRACE_COLLAB_SLOT = 'trace.collaboration'

let installed = false

/**
 * Trace's workspaces are the Core's six disciplines (Essentials, Branding,
 * Illustration, Typography, Prepress, UI), registered again for the one thing
 * the bar needs of them: the glyph the workspace in force wears as its tab.
 */
export const TRACE_WORKSPACES: readonly WorkspacePreset[] = WORKSPACE_PRESETS.map((preset) => ({ ...preset, iconId: 'trace.workspace' }))

/**
 * The frames' "Workspace switcher" for Trace: its mark and name in the accent,
 * the workspace in force as the first tab, then the three work modes — Edit,
 * Review, Present — and no cluster at the far end.
 */
export const TRACE_WORKSPACE_BAR: WorkspaceBarSpec = {
  brandMark: 'var(--lattice-brand-trace)',
  brandInk: 'var(--lattice-brand-trace)',
  tabs: 'work-modes',
  modeIcons: { edit: 'trace.mode.edit', review: 'trace.mode.review', present: 'trace.mode.present' },
}

export function installTrace(): void {
  if (installed) return
  installed = true
  registerTraceObjectVersions()
  registerTraceIcons()
  registerModePresets(TRACE_MODE_ID, TRACE_WORKSPACES, TRACE_WORKSPACE_BAR)
  // 26.9: the Symbols panel is Trace's own — no other environment has symbols
  if (!creativePanels.get(TRACE_SYMBOLS_PANEL)) {
    creativePanels.register({
      id: TRACE_SYMBOLS_PANEL,
      scope: 'mode',
      modeId: TRACE_MODE_ID,
      labelKey: 'trace.symbols.panel',
      iconId: 'trace.panel.symbols',
      home: 'right',
      defaultSize: 300,
      minSize: 220,
      availableInReview: true,
    })
  }
  for (const preset of ['essentials', 'illustration', 'branding', 'ui']) contributeToPreset(TRACE_MODE_ID, preset, 'right', [TRACE_SYMBOLS_PANEL])
  // 26.10: artboards, and guides with the grid, rulers and snapping
  if (!creativePanels.get(TRACE_ARTBOARDS_PANEL)) {
    creativePanels.register({ id: TRACE_ARTBOARDS_PANEL, scope: 'mode', modeId: TRACE_MODE_ID, labelKey: 'trace.artboards.panel', iconId: 'trace.tool.artboard', home: 'right', defaultSize: 280, minSize: 220, availableInReview: true })
    creativePanels.register({ id: TRACE_GUIDES_PANEL, scope: 'mode', modeId: TRACE_MODE_ID, labelKey: 'trace.guides.title', iconId: 'trace.panel.guides', home: 'right', defaultSize: 300, minSize: 220 })
  }
  for (const preset of ['essentials', 'illustration', 'ui', 'prepress', 'branding']) contributeToPreset(TRACE_MODE_ID, preset, 'right', [TRACE_ARTBOARDS_PANEL, TRACE_GUIDES_PANEL])
  // 26.11: colour and print, where print is the work
  if (!creativePanels.get(TRACE_COLOR_PANEL)) {
    creativePanels.register({ id: TRACE_COLOR_PANEL, scope: 'mode', modeId: TRACE_MODE_ID, labelKey: 'trace.color.panel', iconId: 'trace.panel.color', home: 'right', defaultSize: 300, minSize: 240, availableInReview: true })
  }
  for (const preset of ['prepress', 'illustration', 'branding']) contributeToPreset(TRACE_MODE_ID, preset, 'right', [TRACE_COLOR_PANEL])
  // 26.17: Construction — Logo Construction, the Illustrator plugin, as Trace's own panel; its words are the Core's
  registerConstructionCatalogue()
  if (!creativePanels.get(TRACE_CONSTRUCTION_PANEL)) {
    creativePanels.register({ id: TRACE_CONSTRUCTION_PANEL, scope: 'mode', modeId: TRACE_MODE_ID, labelKey: 'construction.panel', iconId: 'trace.panel.construction', home: 'right', defaultSize: 320, minSize: 260 })
    creativePanels.register({ id: TRACE_GEOMETRIZE_PANEL, scope: 'mode', modeId: TRACE_MODE_ID, labelKey: 'construction.geometrize.panel', iconId: 'trace.panel.geometrize', home: 'right', defaultSize: 320, minSize: 260 })
  }
  for (const preset of ['essentials', 'branding', 'illustration']) contributeToPreset(TRACE_MODE_ID, preset, 'right', [TRACE_CONSTRUCTION_PANEL, TRACE_GEOMETRIZE_PANEL], { tabbed: true })
  // 36.21: Align, a panel of icon buttons as Illustrator's — where layout work is done
  if (!creativePanels.get(TRACE_ALIGN_PANEL)) {
    creativePanels.register({ id: TRACE_ALIGN_PANEL, scope: 'mode', modeId: TRACE_MODE_ID, labelKey: 'trace.align.panel', iconId: 'trace.align.left', home: 'right', defaultSize: 190, minSize: 170 })
  }
  for (const preset of ['essentials', 'illustration', 'branding', 'ui', 'typography']) contributeToPreset(TRACE_MODE_ID, preset, 'right', [TRACE_ALIGN_PANEL])
  // 26.13: what carries a change made here, always in view — a word, with a glyph when it is not reaching anybody
  if (!creativeStatusSlots.all().some((s) => s.id === TRACE_COLLAB_SLOT)) {
    creativeStatusSlots.register({
      id: TRACE_COLLAB_SLOT,
      scope: 'mode',
      modeId: TRACE_MODE_ID,
      labelKey: 'trace.collab.status',
      order: 110,
      // honesty does not drop as the bar narrows, like persistence
      dropPriority: 0,
      render: (s) => (typeof s.mode.collab === 'string' ? s.mode.collab : null),
      severity: (s) => (s.mode.collabSeverity === 'error' ? 'error' : s.mode.collabSeverity === 'warning' ? 'warning' : 'none'),
    })
  }
  onCatalog('en', (c) => extendCreativeCatalogue(c, 'trace', traceEn))
  onCatalog('it', (c) => extendCreativeCatalogue(c, 'trace', traceIt))
  registerPaintCatalogue()
  // other environments place drawings through the render contract (25.6), effects and all
  registerTraceRenderProvider()
  // 26.12: PDF, SVG, PNG, JPEG and WebP in the shared export dialogue
  registerTraceExports()
  registerCursor({
    id: 'tool.trace.direct',
    paths: ['M5 3l12 9-5.2.8L14 19l-2.2.9-2.4-5.6L5 18z', 'M17 17h4v4h-4z'],
    hotspot: { x: 5, y: 3 },
    fallback: 'default',
  })
  registerCursor({
    id: 'tool.trace.lasso',
    paths: ['M5 3l12 9-5.2.8L14 19l-2.2.9-2.4-5.6L5 18z', 'M15 17c0-1.7 1.8-3 4-3s3 1 3 2.4-1.8 2.6-4 2.6'],
    hotspot: { x: 5, y: 3 },
    fallback: 'default',
  })
  // the pen tip is the point, so every Pen cursor's hotspot is the nib's end
  registerCursor({ id: 'tool.trace.pen', paths: [NIB, SLIT], hotspot: { x: 4, y: 20 }, fallback: 'crosshair' })
  registerCursor({ id: 'tool.trace.artboard', paths: ['M12 3v18M3 12h18', 'M15 15h6v6h-6z'], hotspot: { x: 12, y: 12 }, fallback: 'crosshair' })
  registerCursor({ id: 'tool.trace.comment', paths: ['M4 20V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H8z', 'M8 9h8M8 12h5'], hotspot: { x: 4, y: 20 }, fallback: 'crosshair' })
  for (const [intent, marks] of Object.entries(PEN_CURSOR_MARKS)) {
    registerCursor({
      id: `trace.pen.${intent}`,
      paths: [NIB, SLIT, ...marks],
      hotspot: { x: 4, y: 20 },
      fallback: 'crosshair',
      meaningKey: `trace.pen.${intent}`,
    })
  }
  registerCursor({ id: 'tool.trace.addAnchor', paths: [NIB, SLIT, ...PEN_CURSOR_MARKS.add], hotspot: { x: 4, y: 20 }, fallback: 'crosshair' })
  registerCursor({ id: 'tool.trace.deleteAnchor', paths: [NIB, SLIT, ...PEN_CURSOR_MARKS.delete], hotspot: { x: 4, y: 20 }, fallback: 'crosshair' })
  registerCursor({ id: 'tool.trace.anchorPoint', paths: ['M4 20l8-16 8 16'], hotspot: { x: 12, y: 4 }, fallback: 'crosshair' })
  registerCursor({ id: 'tool.trace.curvature', paths: [NIB, SLIT, 'M15 19c2-4 4-4 6 0'], hotspot: { x: 4, y: 20 }, fallback: 'crosshair' })
  registerCursor({ id: 'tool.trace.pencil', paths: ['M4 20l1.5-5.5L16 4l4 4L9.5 18.5z', 'M14 6l4 4'], hotspot: { x: 4, y: 20 }, fallback: 'crosshair' })
  registerCursor({
    id: 'tool.trace.scissors',
    paths: ['M5 5a2.5 2.5 0 1 0 .01 0', 'M5 19a2.5 2.5 0 1 0 .01 0', 'M7 7l14 10', 'M7 17L21 7'],
    hotspot: { x: 14, y: 12 },
    fallback: 'crosshair',
  })
  registerCursor({ id: 'tool.trace.knife', paths: ['M3 21l8-8 3 3-8 8z', 'M11 13l8-9 2 2-8 9'], hotspot: { x: 3, y: 21 }, fallback: 'crosshair' })
  // shapes are drawn from a point: a crosshair whose centre is the point
  registerCursor({ id: 'tool.trace.shape', paths: ['M12 3v7M12 14v7M3 12h7M14 12h7', 'M15 15h5v5h-5z'], hotspot: { x: 12, y: 12 }, fallback: 'crosshair' })
  registerCursor({ id: 'tool.trace.shapeBuilder', paths: ['M5 3l12 9-5.2.8L14 19l-2.2.9-2.4-5.6L5 18z', 'M17 15v6M14 18h6'], hotspot: { x: 5, y: 3 }, fallback: 'default' })
  registerCursor({
    id: 'tool.trace.gradient',
    paths: ['M5 3l12 9-5.2.8L14 19l-2.2.9-2.4-5.6L5 18z', 'M15 21l6-6', 'M14.2 21.8a1.2 1.2 0 1 0 .01 0', 'M20 14h2v2h-2z'],
    hotspot: { x: 5, y: 3 },
    fallback: 'default',
  })
  registerCursor({ id: 'tool.trace.typeOnPath', paths: ['M9 4h8M13 4v9', 'M3 21c4-5 11-5 15 0'], hotspot: { x: 13, y: 13 }, fallback: 'text' })
  for (const command of TRACE_COMMANDS) if (!creativeCommands.get(command.id)) creativeCommands.register(command)
  for (const binding of TRACE_SHORTCUTS) creativeShortcuts.register(binding)
  // the shared tools Trace claims must exist first; installing them is
  // idempotent, and the shell has normally done it already
  installSharedTools()
  for (const tool of TRACE_TOOLS) if (!creativeTools.get(tool.id)) creativeTools.register(tool)
  creativeTools.claim(TRACE_MODE_ID, TRACE_TOOL_IDS)
  creativeTools.setFamilies(TRACE_MODE_ID, TRACE_TOOL_FAMILIES)
  for (const d of TRACE_DIVERGENCES) if (!divergenceFor(d.toolId, d.modeId)) registerDivergence(d)
}

/** Test-only: let a suite that reset the Core registries install again. */
export function resetTraceInstall(): void {
  installed = false
}
