import type { MenuEntry, MenuItem } from '@/components/ui/ContextMenu'
import { gate } from '@/lib/creative/shell/commandGate'
import { creativeShortcuts, prettyCombo } from '@/lib/creative/tools/shortcuts'
import { SPATIAL_UNITS, type SpatialUnit } from '@/lib/creative/services/rulers'
import { isMutable, type WorkMode } from '@/lib/creative/shell/workMode'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import { runTraceCommand } from '@/lib/creative/modes/trace/editor/commands'
import type { TraceCatalog } from '@/lib/creative/modes/trace/i18n/messages'
import { canPaste } from '@/lib/creative/modes/trace/editor/clipboard'
import { isEmptySelection } from '@/lib/creative/modes/trace/model/selection'
import { resolveSymbol } from '@/lib/creative/modes/trace/model/symbols'
import { mainSymbolOf } from '@/lib/creative/modes/trace/model/components'

/**
 * The Select and Transform menus (26.2), as entries for the app's
 * `ContextMenu` (24.3) — the same list behind the context bar's Select button
 * and a right-click on the canvas, so every selection a gesture can make and
 * every transform a drag can do has a menu equivalent a keyboard can reach.
 *
 * A mutating entry goes through the command gate (25.9): in Review it is
 * shown, disabled, with the reason, rather than hidden.
 */
export function selectEntries(editor: TraceEditor, tt: TraceCatalog): MenuEntry[] {
  // selecting changes no document, so none of these is ever blocked (25.9)
  const run = (id: string) => () => runTraceCommand(editor, id)
  const empty = isEmptySelection(editor.selection)
  return [
    { id: 'all', label: tt.select.all, onSelect: run('trace.select.all') },
    { id: 'none', label: tt.select.none, disabled: empty, onSelect: run('trace.select.none') },
    { id: 'inverse', label: tt.select.inverse, onSelect: run('trace.select.inverse') },
    { id: 'layer', label: tt.select.allInLayer, onSelect: run('trace.select.allInLayer') },
    { id: 'sep1', separator: true },
    {
      id: 'same',
      label: tt.select.same,
      disabled: empty,
      submenu: [
        { id: 'fill', label: tt.select.sameFill, onSelect: run('trace.select.sameFill') },
        { id: 'stroke', label: tt.select.sameStroke, onSelect: run('trace.select.sameStroke') },
        { id: 'weight', label: tt.select.sameStrokeWeight, onSelect: run('trace.select.sameStrokeWeight') },
        { id: 'both', label: tt.select.sameFillAndStroke, onSelect: run('trace.select.sameFillAndStroke') },
        { id: 'opacity', label: tt.select.sameOpacity, onSelect: run('trace.select.sameOpacity') },
        { id: 'blend', label: tt.select.sameBlend, onSelect: run('trace.select.sameBlend') },
        { id: 'appearance', label: tt.select.sameAppearance, onSelect: run('trace.select.sameAppearance') },
      ],
    },
    { id: 'above', label: tt.select.above, onSelect: run('trace.select.above') },
    { id: 'below', label: tt.select.below, onSelect: run('trace.select.below') },
    {
      id: 'exit',
      label: tt.select.exitGroup,
      disabled: !editor.selection.scope,
      onSelect: run('trace.select.exitGroup'),
    },
  ]
}

export function transformEntries(
  editor: TraceEditor,
  tt: TraceCatalog,
  workMode: WorkMode,
  blocked: string,
): MenuEntry[] {
  const empty = isEmptySelection(editor.selection)
  const item = (id: string, commandId: string, label: string, needs = true): MenuEntry => {
    const allowed = gate(commandId, workMode).allowed
    return {
      id,
      label,
      disabled: !allowed || (needs && empty),
      disabledReason: allowed ? undefined : blocked,
      onSelect: () => runTraceCommand(editor, commandId),
    }
  }
  return [
    item('again', 'trace.transform.again', tt.transform.again),
    item('sequence', 'trace.transform.sequence', tt.transform.sequence),
    { id: 'sep2', separator: true },
    item('flipH', 'trace.transform.flipH', tt.transform.flipH),
    item('flipV', 'trace.transform.flipV', tt.transform.flipV),
    item('cw', 'trace.transform.rotateCw', tt.transform.rotateCw),
    item('ccw', 'trace.transform.rotateCcw', tt.transform.rotateCcw),
    item('reset', 'trace.transform.reset', tt.transform.reset),
    { id: 'sep3', separator: true },
    { ...item('delete', 'trace.edit.delete', tt.transform.delete), danger: true },
  ]
}

/**
 * Cut, copy and paste (25.5), with their keys beside them: the entries of the
 * Edit menu and of a right click on the drawing. Copy is never blocked — it
 * changes nothing — and Paste waits for something it can take.
 */
export function editEntries(editor: TraceEditor, tt: TraceCatalog, workMode: WorkMode, blocked: string): MenuItem[] {
  const any = editor.selection.objects.length > 0 || Object.keys(editor.selection.parts).length > 0
  const pasteable = canPaste()
  const item = (id: string, commandId: string, label: string, enabled: boolean): MenuItem => {
    const allowed = gate(commandId, workMode).allowed
    return {
      id,
      label,
      shortcut: keyOf(commandId),
      disabled: !allowed || !enabled,
      disabledReason: allowed ? undefined : blocked,
      onSelect: () => runTraceCommand(editor, commandId),
    }
  }
  return [
    item('cut', 'trace.edit.cut', tt.edit.cut, any),
    item('copy', 'trace.edit.copy', tt.edit.copy, any),
    item('paste', 'trace.edit.paste', tt.edit.paste, pasteable),
    item('pasteInFront', 'trace.edit.pasteInFront', tt.edit.pasteInFront, pasteable),
    item('pasteInBack', 'trace.edit.pasteInBack', tt.edit.pasteInBack, pasteable),
    item('pasteInPlace', 'trace.edit.pasteInPlace', tt.edit.pasteInPlace, pasteable),
  ]
}

/**
 * The Path menu (26.3): what is done to anchors and whole paths, each with a
 * keyboard path through the menu or its shortcut.
 */
export function pathEntries(editor: TraceEditor, tt: TraceCatalog, workMode: WorkMode, blocked: string): MenuEntry[] {
  const parts = Object.keys(editor.selection.parts).length > 0
  const paths = editor.selection.objects.length > 0 || parts
  const item = (id: string, commandId: string, label: string, enabled: boolean): MenuEntry => {
    const allowed = gate(commandId, workMode).allowed
    return {
      id,
      label,
      disabled: !allowed || !enabled,
      disabledReason: allowed ? undefined : blocked,
      onSelect: () => runTraceCommand(editor, commandId),
    }
  }
  return [
    item('join', 'trace.path.join', tt.path.join, paths),
    item('averageJoin', 'trace.path.averageJoin', tt.path.averageJoin, paths),
    item('average', 'trace.path.average', tt.path.average, parts),
    item('close', 'trace.path.close', tt.path.close, paths),
    item('closeSmooth', 'trace.path.closeSmooth', tt.path.closeSmooth, paths),
    item('reverse', 'trace.path.reverse', tt.path.reverse, paths),
    item('simplify', 'trace.path.simplify', tt.path.simplify, paths),
    item('split', 'trace.path.split', tt.path.split, parts),
    { id: 'sep-anchors', separator: true },
    item('corner', 'trace.anchor.corner', tt.path.corner, parts),
    item('smooth', 'trace.anchor.smooth', tt.path.smooth, parts),
    item('mirrored', 'trace.anchor.mirrored', tt.path.mirrored, parts),
    item('retract', 'trace.anchor.retract', tt.path.retract, parts),
    item('add', 'trace.anchor.add', tt.path.addAnchor, parts),
    item('delete', 'trace.anchor.delete', tt.path.deleteAnchor, parts),
  ]
}

/**
 * The Object menu (26.7): grouping, stacking, locking and visibility,
 * clipping and opacity masks — each with its key where it has one, through
 * the command gate like every mutating entry.
 */
export function objectEntries(editor: TraceEditor, tt: TraceCatalog, workMode: WorkMode, blocked: string): MenuEntry[] {
  const any = editor.selection.objects.length > 0
  const item = (id: string, commandId: string, label: string, enabled: boolean): MenuEntry => {
    const allowed = gate(commandId, workMode).allowed
    return {
      id,
      label,
      disabled: !allowed || !enabled,
      disabledReason: allowed ? undefined : blocked,
      onSelect: () => runTraceCommand(editor, commandId),
    }
  }
  const s = tt.structure
  return [
    item('group', 'trace.object.group', s.group, any),
    item('ungroup', 'trace.object.ungroup', s.ungroup, any),
    { id: 'sep-arrange', separator: true },
    {
      id: 'arrange',
      label: s.arrange,
      disabled: !any,
      submenu: [
        item('front', 'trace.arrange.front', s.front, any),
        item('forward', 'trace.arrange.forward', s.forward, any),
        item('backward', 'trace.arrange.backward', s.backward, any),
        item('back', 'trace.arrange.back', s.back, any),
      ],
    },
    { id: 'sep-lock', separator: true },
    item('lock', 'trace.object.lock', s.lock, any),
    item('unlockAll', 'trace.object.unlockAll', s.unlockAll, true),
    item('hide', 'trace.object.hide', s.hide, any),
    item('showAll', 'trace.object.showAll', s.showAll, true),
    { id: 'sep-clip', separator: true },
    item('clipMake', 'trace.clip.make', s.clipMake, editor.selection.objects.length > 1),
    item('clipRelease', 'trace.clip.release', s.clipRelease, any || !!editor.selection.scope),
    item('maskMake', 'trace.opacityMask.make', s.maskMake, editor.selection.objects.length > 1),
    item('maskRelease', 'trace.opacityMask.release', s.maskRelease, any || !!editor.selection.scope),
    { id: 'sep-isolate', separator: true },
    item('isolate', 'trace.isolate.enter', s.enterIsolation, editor.selection.objects.length === 1),
    // Illustrator's Object > Image Trace
    item('imageTrace', 'trace.image.trace', tt.imageTrace.action, imageSelected(editor)),
    // 26.9: symbols — 37.10: components, their main on the canvas — 37.11: an instance's changes, as Figma's menu has them
    { id: 'sep-symbol', separator: true },
    item('symbolNew', 'trace.symbol.new', tt.symbols.createComponent, any && !instancesOnly(editor, 'none')),
    item('symbolEdit', 'trace.symbol.edit', tt.symbols.goToMain, instancesOnly(editor, 'one') && !mainMissing(editor)),
    item('symbolRestore', 'trace.symbol.restoreMain', tt.symbols.restoreMain, instancesOnly(editor, 'one') && mainMissing(editor)),
    item('symbolPush', 'trace.symbol.push', tt.symbols.pushToMain, instancesOnly(editor, 'one') && instancesOnly(editor, 'overridden')),
    item('symbolReset', 'trace.symbol.resetOverrides', tt.symbols.resetAll, instancesOnly(editor, 'overridden')),
    item('symbolBreak', 'trace.symbol.break', tt.symbols.breakLink, instancesOnly(editor, 'some')),
    // 37.12: two or more mains, as one component set
    item('symbolVariants', 'trace.symbol.combineVariants', tt.symbols.combineVariants, selectedMains(editor) >= 2),
  ]
}

/** Whether a placed image is among the selected objects: what Image Trace traces. */
export function imageSelected(editor: TraceEditor): boolean {
  const payload = editor.payload
  return !!payload && editor.selection.objects.some((id) => payload.tree.objects[id]?.domain.type === 'trace.image')
}

/** How many mains are selected (37.12). */
function selectedMains(editor: TraceEditor): number {
  const payload = editor.payload
  if (!payload) return 0
  return editor.selection.objects.filter((id) => mainSymbolOf(payload.tree.objects[id])).length
}

/** Whether the one instance selected has no main to go to — here, or in the drawing it lives in (37.10). */
function mainMissing(editor: TraceEditor): boolean {
  const payload = editor.payload
  const id = editor.selection.objects.length === 1 ? editor.selection.objects[0] : null
  const o = id && payload ? payload.tree.objects[id] : undefined
  if (!o || o.domain.type !== 'trace.instance' || !payload) return false
  if (editor.mainOf(o.domain.symbolId)) return false
  const symbol = resolveSymbol(payload.tree, o.domain.symbolId)
  return !symbol?.home || symbol.home === editor.documentId || !!symbol.lastMain
}

/** Whether the selection is instances: one alone, any of them, one with overrides, or — `none` — not a single object at all. */
function instancesOnly(editor: TraceEditor, which: 'one' | 'some' | 'overridden' | 'none'): boolean {
  const payload = editor.payload
  if (!payload) return false
  const selected = editor.selection.objects.map((id) => payload.tree.objects[id]).filter(Boolean)
  const instances = selected.filter((o) => o.domain.type === 'trace.instance')
  switch (which) {
    case 'one':
      return selected.length === 1 && instances.length === 1
    case 'some':
      return instances.length > 0
    case 'overridden':
      return instances.some((o) => o.domain.type === 'trace.instance' && !!o.domain.overrides && Object.keys(o.domain.overrides).length > 0)
    case 'none':
      return selected.length === 0
  }
}

/**
 * The Type menu (26.8): what is done to whole texts — outlining them, and
 * converting between point and area type.
 */
export function typeEntries(editor: TraceEditor, tt: TraceCatalog, workMode: WorkMode, blocked: string): MenuEntry[] {
  const payload = editor.payload
  const texts = payload ? editor.selectedTexts() : []
  const item = (id: string, commandId: string, label: string, enabled: boolean): MenuEntry => {
    const allowed = gate(commandId, workMode).allowed
    return { id, label, disabled: !allowed || !enabled, disabledReason: allowed ? undefined : blocked, onSelect: () => runTraceCommand(editor, commandId) }
  }
  const kinds = new Set(texts.map((o) => (o.domain.type === 'trace.text' ? o.domain.kind : '')))
  return [
    item('outlines', 'trace.type.outlines', tt.text.createOutlines, texts.length > 0),
    { id: 'sep-convert', separator: true },
    item('toArea', 'trace.type.toArea', tt.text.toArea, kinds.has('point')),
    item('toPoint', 'trace.type.toPoint', tt.text.toPoint, kinds.has('area')),
  ]
}

/* ------------------------------------------------------------------ */
/* The drawing's own menu (26.20)                                     */
/* ------------------------------------------------------------------ */

/** The key bound to a command in Trace, as a menu shows it. */
/** The key a command is bound to, as it is pressed — for a menu's entry, or a button's tooltip. */
export function keyOf(commandId: string): string | undefined {
  const binding = creativeShortcuts.listFor('trace').find((b) => b.commandId === commandId)
  return binding ? prettyCombo(binding.combo) : undefined
}

export interface CanvasMenuWords {
  undo: string
  redo: string
  zoomIn: string
  zoomOut: string
}

/**
 * A right click on the drawing (26.20), as a vector editor's: with something
 * selected, what is done to it — undo, isolate, group, compound, clip, and
 * Transform, Arrange, Select, Path and Type as submenus, lock, hide, delete;
 * with nothing, how it is looked at — zoom, fit, rulers, guides, grid, smart
 * guides — and selecting. Every entry the command a key or a panel runs, its
 * key beside it, each through the command gate: in Review a mutating entry is
 * shown, disabled, with the reason.
 */
export function canvasEntries(editor: TraceEditor, tt: TraceCatalog, words: CanvasMenuWords, workMode: WorkMode, blocked: string): MenuEntry[] {
  const payload = editor.payload
  const selected = editor.selection.objects
  const any = selected.length > 0
  const parts = Object.keys(editor.selection.parts).length > 0
  const s = tt.structure
  const item = (id: string, commandId: string, label: string, enabled = true, extra: Partial<MenuItem> = {}): MenuItem => {
    const allowed = gate(commandId, workMode).allowed
    return {
      id,
      label,
      shortcut: keyOf(commandId),
      disabled: !allowed || !enabled,
      disabledReason: allowed ? undefined : blocked,
      onSelect: () => runTraceCommand(editor, commandId),
      ...extra,
    }
  }
  // a way of looking at the drawing that is on or off
  const toggle = (id: string, commandId: string, label: string, on: boolean): MenuItem => ({
    id,
    label,
    checked: on,
    toggle: true,
    shortcut: keyOf(commandId),
    onSelect: () => runTraceCommand(editor, commandId),
  })
  // a way of looking at it that is done, not set: zoom, fit — never blocked, never checked
  const view = (id: string, commandId: string, label: string): MenuItem => ({
    id,
    label,
    shortcut: keyOf(commandId),
    onSelect: () => runTraceCommand(editor, commandId),
  })
  const history: MenuEntry[] = [item('undo', 'history.undo', words.undo, editor.canUndo), item('redo', 'history.redo', words.redo, editor.canRedo)]

  if (!any && !parts) {
    const p = editor.preferences
    return [
      ...history,
      { id: 'sep-edit', separator: true },
      ...editEntries(editor, tt, workMode, blocked),
      { id: 'sep-view', separator: true },
      view('zoomIn', 'shell.zoomIn', words.zoomIn),
      view('zoomOut', 'shell.zoomOut', words.zoomOut),
      view('fit', 'shell.fit', tt.view.fit),
      view('actual', 'trace.view.actualSize', tt.view.actualSize),
      { id: 'sep-show', separator: true },
      toggle('rulers', 'trace.view.rulers', tt.rulers.show, p.showRulers),
      toggle('guides', 'trace.view.guides', tt.guides.show, p.showGuides),
      { id: 'lockGuides', label: tt.guides.lock, checked: p.lockGuides, toggle: true, onSelect: () => editor.setPreferences({ lockGuides: !p.lockGuides }) },
      toggle('grid', 'trace.view.grid', tt.grid.show, p.showGrid),
      toggle('smart', 'trace.view.smartGuides', tt.snapping.smartGuides, p.smartGuides),
      { id: 'sep-select', separator: true },
      { id: 'select', label: tt.select.menu, submenu: selectEntries(editor, tt) },
      item('unlockAll', 'trace.object.unlockAll', s.unlockAll),
      item('showAll', 'trace.object.showAll', s.showAll),
      { id: 'sep-doc', separator: true },
      item('docSetup', 'trace.document.setup', `${tt.docSetup.title}…`),
    ]
  }

  const one = selected.length === 1 && payload ? payload.tree.objects[selected[0]] : undefined
  const texts = payload ? editor.selectedTexts().length > 0 : false
  const paths = any && !!payload && selected.some((id) => payload.tree.objects[id]?.domain.type === 'trace.path')
  const transform = transformEntries(editor, tt, workMode, blocked).filter((e) => e.id !== 'delete' && e.id !== 'sep3')
  return [
    ...history,
    { id: 'sep-edit', separator: true },
    ...editEntries(editor, tt, workMode, blocked),
    { id: 'sep-structure', separator: true },
    item('isolate', 'trace.isolate.enter', s.enterIsolation, one?.domain.type === 'trace.group'),
    item('group', 'trace.object.group', s.group, any),
    item('ungroup', 'trace.object.ungroup', s.ungroup, any),
    item('compound', 'trace.compoundPath.make', tt.pathfinder.compoundPath, selected.length > 1),
    item('clip', 'trace.clip.make', s.clipMake, selected.length > 1),
    item('clipRelease', 'trace.clip.release', s.clipRelease, any || !!editor.selection.scope),
    ...(imageSelected(editor) ? [item('imageTrace', 'trace.image.trace', tt.imageTrace.action)] : []),
    { id: 'sep-menus', separator: true },
    { id: 'transform', label: tt.transform.title, submenu: transform },
    {
      id: 'arrange',
      label: s.arrange,
      disabled: !any,
      submenu: [
        item('front', 'trace.arrange.front', s.front, any),
        item('forward', 'trace.arrange.forward', s.forward, any),
        item('backward', 'trace.arrange.backward', s.backward, any),
        item('back', 'trace.arrange.back', s.back, any),
      ],
    },
    { id: 'select', label: tt.select.menu, submenu: selectEntries(editor, tt) },
    ...(parts || paths ? [{ id: 'path', label: tt.path.menu, submenu: pathEntries(editor, tt, workMode, blocked) }] : []),
    ...(texts ? [{ id: 'type', label: tt.text.menu, submenu: typeEntries(editor, tt, workMode, blocked) }] : []),
    { id: 'sep-state', separator: true },
    item('lock', 'trace.object.lock', s.lock, any),
    item('hide', 'trace.object.hide', s.hide, any),
    { id: 'sep-delete', separator: true },
    { ...item('delete', 'trace.edit.delete', tt.transform.delete, any || parts), danger: true },
  ]
}

/**
 * A right click on a ruler (26.20): the unit every readout and field shows,
 * as in every vector editor — one step to undo, the document's setting.
 */
export function rulerEntries(editor: TraceEditor, workMode: WorkMode, blocked: string): MenuEntry[] {
  const payload = editor.payload
  const current = payload?.settings.unit ?? 'px'
  const allowed = isMutable(workMode) && !!payload
  return SPATIAL_UNITS.map((unit: SpatialUnit) => ({
    id: unit,
    // a unit's symbol is the same in every language
    label: unit,
    checked: unit === current,
    disabled: !allowed,
    disabledReason: allowed ? undefined : blocked,
    onSelect: () => {
      if (payload && unit !== current) editor.setSettings({ ...payload.settings, unit })
    },
  }))
}
