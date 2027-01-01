import { zoomStep } from '../../../shell/viewport'
import { requestPanel } from '../../../shell/panelRequests'
import { anchorCount } from '../geometry/path'
import { BOOLEAN_OPS, type BooleanOp } from '../geometry/boolean'
import {
  expand,
  makeCompoundPath,
  makeCompoundShape,
  offsetPaths,
  outlineStrokes,
  pathfinder,
  PATHFINDER_OPS,
  releaseCompoundPath,
  type PathfinderOp,
} from './pathfinder'
import { EMPTY_SELECTION, partOwners, type PartRef } from '../model/selection'
import type { TraceEditor } from './editor'
import { NONE } from '../model/appearance'
import { defaultAppearanceFor, makePattern, paintTargets, setSlotPaint, slotIndex, swapFillStroke } from './paint'
import {
  addAnchorsAtSegments,
  averageAnchors,
  closePaths,
  convertAnchors,
  deleteAnchors,
  joinSelection,
  retractAnchors,
  reversePaths,
  simplifyPaths,
  splitAtAnchors,
} from './pathOps'
import {
  activeLayer,
  selectAdjacent,
  selectAll,
  selectAllInLayer,
  selectInverse,
  selectSame,
  type SameKey,
} from './select'
import { layersOf } from '../model/document'
import { convertText, createOutlines } from './typeOps'
import { resetOverrides } from './symbols'
import { ALIGN_EDGES, DISTRIBUTE_KINDS, type AlignEdge, type DistributeKind } from './align'
import {
  ARRANGE_OPS,
  arrange,
  clearFlagInScope,
  flagSelection,
  groupSelection,
  makeClippingMask,
  makeOpacityMask,
  newLayer,
  releaseMask,
  ungroupSelection,
  type ArrangeOp,
} from './structure'

/**
 * Commands, answered for a Trace document (26.1 onwards).
 *
 * Every command reaches this function through the Core's command gate — the
 * shell's keyboard listener, the context bar and the command palette all call
 * `runCommand`, which checks the work mode first (25.9). Returns false for
 * anything that is not Trace's to answer, so the shell handles it (tools,
 * panels, work modes).
 */

const SAME: Readonly<Record<string, SameKey>> = {
  'trace.select.sameFill': 'fill',
  'trace.select.sameStroke': 'stroke',
  'trace.select.sameStrokeWeight': 'strokeWeight',
  'trace.select.sameFillAndStroke': 'fillAndStroke',
  'trace.select.sameOpacity': 'opacity',
  'trace.select.sameBlend': 'blend',
  'trace.select.sameAppearance': 'appearance',
}

/** The paths a path command acts on: those selected whole, and those with anchors selected. */
/**
 * Swap, defaults and none (26.5). With something selected they change its
 * paint, one step; with nothing selected they change what the next object is
 * drawn with, as the fill and stroke swatches of every vector editor do.
 */
function paintCommand(editor: TraceEditor, commandId: string): void {
  const payload = editor.payload
  const h = editor.text.paint.history
  const ids = payload ? paintTargets(payload, editor.selection) : []
  if (payload && ids.length) {
    if (commandId === 'trace.paint.swap') editor.applyPaint(swapFillStroke(payload, ids), h.swap)
    else if (commandId === 'trace.paint.defaults') editor.applyPaint(defaultAppearanceFor(payload, ids), h.defaults)
    else editor.applyPaint(setSlotPaint(payload, ids, editor.paintSlot, NONE), h.none)
    return
  }
  if (commandId === 'trace.paint.defaults') {
    editor.setCurrentAppearance(null)
    return
  }
  const current = editor.newAppearance()
  const f = slotIndex(current, 'fill')
  const s = slotIndex(current, 'stroke')
  if (commandId === 'trace.paint.none') {
    const i = editor.paintSlot === 'fill' ? f : s
    if (i >= 0) current.items[i] = { ...current.items[i], paint: NONE }
  } else if (f >= 0 && s >= 0) {
    const fillPaint = current.items[f].paint
    current.items[f] = { ...current.items[f], paint: current.items[s].paint }
    current.items[s] = { ...current.items[s], paint: fillPaint }
  }
  editor.setCurrentAppearance(current)
}

/** Set the fill rule of every selected path — one step, visible in the inspector. */
function setFillRule(editor: TraceEditor, rule: 'nonzero' | 'evenodd'): void {
  const payload = editor.payload
  if (!payload) return
  const entries = pathIds(editor)
    .map((id) => payload.tree.objects[id])
    .filter((o) => o.domain.type === 'trace.path' && o.domain.fillRule !== rule)
    .map((o) => ({ id: o.id, domain: { ...o.domain, fillRule: rule } as typeof o.domain }))
  editor.commit(entries.length ? { op: 'setDomain', entries } : null, editor.text.history.fillRule)
}

function pathIds(editor: TraceEditor): string[] {
  const payload = editor.payload
  if (!payload) return []
  return [...new Set([...editor.selection.objects, ...partOwners(editor.selection)])].filter(
    (id) => payload.tree.objects[id]?.domain.type === 'trace.path',
  )
}

/**
 * Move a one-anchor selection to the next or previous anchor of its subpath —
 * how the keyboard walks a path (26.3). With nothing selected on a path, the
 * first anchor of the first selected path is selected.
 */
function stepAnchor(editor: TraceEditor, step: 1 | -1): void {
  const payload = editor.payload
  if (!payload) return
  const owners = partOwners(editor.selection)
  const id = owners[0] ?? editor.selection.objects.find((o) => payload.tree.objects[o]?.domain.type === 'trace.path')
  if (!id) return
  const o = payload.tree.objects[id]
  if (!o || o.domain.type !== 'trace.path') return
  const current = editor.selection.parts[id]?.find((p) => p.kind === 'anchor')
  let next: PartRef
  if (!current) next = { kind: 'anchor', subpath: 0, index: 0 }
  else {
    const sp = o.domain.geometry.subpaths[current.subpath]
    const n = anchorCount(sp)
    let index = current.index + step
    let subpath = current.subpath
    if (index >= n || index < 0) {
      if (sp.closed) index = (index + n) % n
      else {
        // an open subpath runs on into the next one
        subpath = (subpath + (step > 0 ? 1 : -1) + o.domain.geometry.subpaths.length) % o.domain.geometry.subpaths.length
        index = step > 0 ? 0 : anchorCount(o.domain.geometry.subpaths[subpath]) - 1
      }
    }
    next = { kind: 'anchor', subpath, index }
  }
  editor.setSelection({ objects: [], parts: { [id]: [next] }, scope: editor.selection.scope })
}

/** The panel each of Illustrator's Window keys brings forward. */
const PANEL_OF_COMMAND: Readonly<Record<string, string>> = {
  'trace.panel.layers': 'core.layers',
  'trace.panel.color': 'core.colors',
  'trace.panel.align': 'trace.align',
  'trace.panel.transform': 'core.properties',
  'trace.panel.symbols': 'trace.symbols',
}

export function runTraceCommand(editor: TraceEditor, commandId: string): boolean {
  const payload = editor.payload
  const scene = editor.scene
  switch (commandId) {
    case 'shell.fit':
      editor.fitArtboards()
      return true
    case 'shell.zoomToSelection':
      if (!editor.fitSelection()) editor.fitArtboards()
      return true
    // the drawing's zoom, a step at a time about the middle of the view (26.15)
    case 'shell.zoomIn':
      editor.setViewport(zoomStep(editor.viewport, 1))
      return true
    case 'shell.zoomOut':
      editor.setViewport(zoomStep(editor.viewport, -1))
      return true
    case 'history.undo':
      editor.undo()
      return true
    // dialogues are the workbench's: the editor carries the request to it
    case 'trace.document.setup':
      editor.requestDialog('documentSetup')
      return true
    case 'trace.image.trace':
      editor.requestDialog('imageTrace')
      return true
    // Illustrator's Window keys: the panel brought forward, opened where it is not
    case 'trace.panel.layers':
    case 'trace.panel.color':
    case 'trace.panel.align':
    case 'trace.panel.transform':
    case 'trace.panel.symbols':
      requestPanel({ panelId: PANEL_OF_COMMAND[commandId] })
      return true
    case 'history.redo':
      editor.redo()
      return true
    case 'trace.view.preview':
      editor.setViewMode('preview')
      return true
    case 'trace.view.outline':
      editor.setViewMode(editor.viewMode === 'outline' ? 'preview' : 'outline')
      return true
    case 'trace.view.pixel':
      editor.setViewMode(editor.viewMode === 'pixel' ? 'preview' : 'pixel')
      return true
    case 'trace.view.actualSize':
      editor.actualSize()
      return true
    case 'trace.view.rotateLeft':
      editor.rotateView(-Math.PI / 12)
      return true
    case 'trace.view.rotateRight':
      editor.rotateView(Math.PI / 12)
      return true
    case 'trace.view.resetRotation':
      editor.rotateView(0, true)
      return true

    // selecting (26.2)
    case 'trace.select.all':
      if (payload && scene) editor.setSelection(selectAll(payload, scene, editor.selection.scope))
      return true
    case 'trace.select.none':
      editor.setSelection({ ...EMPTY_SELECTION, scope: editor.selection.scope })
      return true
    case 'trace.select.inverse':
      if (payload && scene) editor.setSelection(selectInverse(payload, scene, editor.selection))
      return true
    case 'trace.select.allInLayer':
      if (payload && scene) editor.setSelection(selectAllInLayer(payload, scene, editor.selection))
      return true
    case 'trace.select.above':
    case 'trace.select.below':
      if (payload && scene) {
        editor.setSelection(
          selectAdjacent(payload, scene, editor.selection, commandId === 'trace.select.above' ? 'above' : 'below'),
        )
      }
      return true
    case 'trace.select.exitGroup': {
      const scope = editor.selection.scope
      if (!scope || !payload) return true
      // leaving a group selects it, one level up, where the person is now working
      const parent = payload.tree.objects[scope]?.parentId ?? null
      const parentIsGroup = !!parent && payload.tree.objects[parent]?.domain.type === 'trace.group'
      editor.setSelection({ objects: [scope], parts: {}, scope: parentIsGroup ? parent : null })
      return true
    }

    // transforming (26.2)
    case 'trace.transform.again':
      editor.transformAgain()
      return true
    case 'trace.transform.sequence':
      editor.repeatSequence()
      return true
    case 'trace.transform.flipH':
      editor.reflect('x')
      return true
    case 'trace.transform.flipV':
      editor.reflect('y')
      return true
    case 'trace.transform.rotateCw':
      editor.rotateBy(90)
      return true
    case 'trace.transform.rotateCcw':
      editor.rotateBy(-90)
      return true
    case 'trace.transform.reset':
      editor.resetTransform()
      return true
    case 'trace.edit.delete':
      editor.deleteSelection()
      return true
    // the suite's clipboard (25.5): copying changes nothing; cutting and pasting are one undo step each
    case 'trace.edit.copy':
      editor.copySelection()
      return true
    case 'trace.edit.cut':
      editor.cutSelection()
      return true
    case 'trace.edit.paste':
    case 'trace.edit.pasteInPlace':
      editor.pasteClipboard(commandId === 'trace.edit.pasteInPlace')
      return true
    // Illustrator's Paste in Front and Paste in Back: in place, right above or below the selection
    case 'trace.edit.pasteInFront':
    case 'trace.edit.pasteInBack':
      editor.pasteClipboard(true, commandId === 'trace.edit.pasteInFront' ? 'front' : 'back')
      return true
    case 'trace.snap.toggle':
      editor.setPreferences({ snapping: !editor.preferences.snapping })
      return true
    case 'trace.bounds.toggle':
      editor.setPreferences({ boundsMode: editor.preferences.boundsMode === 'visual' ? 'geometric' : 'visual' })
      return true

    // anchors and paths (26.3)
    case 'trace.anchor.corner':
    case 'trace.anchor.smooth':
    case 'trace.anchor.mirrored':
      if (payload) {
        const kind = commandId === 'trace.anchor.corner' ? 'c' : commandId === 'trace.anchor.smooth' ? 's' : 'm'
        editor.applyEdit(convertAnchors(payload, editor.selection.parts, kind), editor.text.history.convertAnchor)
      }
      return true
    case 'trace.anchor.retract':
      if (payload) editor.applyEdit(retractAnchors(payload, editor.selection.parts), editor.text.history.convertAnchor)
      return true
    case 'trace.anchor.add':
      if (payload) editor.applyEdit(addAnchorsAtSegments(payload, editor.selection.parts), editor.text.history.addAnchor)
      return true
    case 'trace.anchor.delete':
      if (payload) editor.applyEdit(deleteAnchors(payload, editor.selection.parts), editor.text.history.deleteAnchor)
      return true
    case 'trace.anchor.next':
    case 'trace.anchor.previous':
      stepAnchor(editor, commandId === 'trace.anchor.next' ? 1 : -1)
      return true
    case 'trace.path.join':
    case 'trace.path.averageJoin':
      if (payload) editor.applyEdit(joinSelection(payload, editor.selection, commandId === 'trace.path.averageJoin'), editor.text.history.join)
      return true
    case 'trace.path.average':
      if (payload) editor.applyEdit(averageAnchors(payload, editor.selection, 'both'), editor.text.history.average)
      return true
    case 'trace.path.close':
    case 'trace.path.closeSmooth':
      if (payload) {
        editor.applyEdit(
          closePaths(payload, pathIds(editor), commandId === 'trace.path.close' ? 'straight' : 'smooth'),
          editor.text.history.closePath,
        )
      }
      return true
    case 'trace.path.reverse':
      if (payload) editor.applyEdit(reversePaths(payload, pathIds(editor)), editor.text.history.reverse)
      return true
    case 'trace.path.simplify':
      if (payload) {
        editor.applyEdit(simplifyPaths(payload, pathIds(editor), editor.preferences.simplifyTolerance), editor.text.history.simplify)
      }
      return true
    case 'trace.path.split':
      if (payload) editor.applyEdit(splitAtAnchors(payload, editor.selection.parts, editor.text.doc.path), editor.text.history.cut)
      return true
    case 'trace.pen.stop':
      editor.setPen(null)
      return true

    // shapes, the Pathfinder, compound paths and compound shapes (26.4)
    case 'trace.compoundPath.make':
      if (payload) editor.applyEdit(makeCompoundPath(payload, editor.selection, editor.text.doc.path), editor.text.history.compoundPath)
      return true
    case 'trace.compoundPath.release':
      if (payload) editor.applyEdit(releaseCompoundPath(payload, editor.selection, editor.text.doc.path), editor.text.history.releaseCompound)
      return true
    case 'trace.expand':
      if (payload) editor.applyEdit(expand(payload, editor.selection), editor.text.history.expand)
      return true
    case 'trace.fillRule.nonzero':
    case 'trace.fillRule.evenodd':
      if (payload) setFillRule(editor, commandId === 'trace.fillRule.nonzero' ? 'nonzero' : 'evenodd')
      return true
    case 'trace.offsetPath':
      if (payload) {
        const p = editor.preferences
        editor.applyEdit(offsetPaths(payload, editor.selection, p.offsetDistance, p.offsetJoin, 10, editor.text.doc.path), editor.text.history.offset)
      }
      return true
    case 'trace.outlineStroke':
      if (payload) editor.applyEdit(outlineStrokes(payload, editor.selection, editor.text.doc.path), editor.text.history.outlineStroke)
      return true
    // 26.5 — paint
    case 'trace.paint.swapFocus':
      editor.setPaintSlot(editor.paintSlot === 'fill' ? 'stroke' : 'fill')
      return true
    case 'trace.paint.swap':
    case 'trace.paint.defaults':
    case 'trace.paint.none':
      paintCommand(editor, commandId)
      return true
    case 'trace.pattern.make':
      if (payload) {
        const n = (payload.patterns?.length ?? 0) + 1
        editor.applyEdit(makePattern(payload, editor.selection, editor.text.paint.patternName(n)), editor.text.paint.history.makePattern)
      }
      return true
    // 26.8 — type
    case 'trace.type.outlines':
      if (payload) {
        editor.endTextEdit()
        editor.applyEdit(createOutlines(editor.payload!, editor.selection, { group: editor.text.doc.text }), editor.text.history.createOutlines)
      }
      return true
    case 'trace.type.toArea':
    case 'trace.type.toPoint':
      if (payload) {
        editor.endTextEdit()
        editor.applyEdit(convertText(editor.payload!, editor.selection, commandId === 'trace.type.toArea' ? 'area' : 'point'), editor.text.history.convertText)
      }
      return true
    default: {
      if (structureCommand(editor, commandId)) return true
      if (symbolCommand(editor, commandId)) return true
      if (furnitureCommand(editor, commandId)) return true
      const pf = commandId.startsWith('trace.pathfinder.') ? (commandId.slice('trace.pathfinder.'.length) as PathfinderOp) : null
      if (pf && PATHFINDER_OPS.includes(pf)) {
        if (payload) {
          editor.applyEdit(
            pathfinder(payload, editor.selection, pf, { path: editor.text.doc.path, group: editor.text.pathfinder.ops[pf] }),
            editor.text.history.pathfinder,
          )
        }
        return true
      }
      const cs = commandId.startsWith('trace.compoundShape.') ? (commandId.slice('trace.compoundShape.'.length) as BooleanOp) : null
      if (cs && BOOLEAN_OPS.includes(cs)) {
        if (payload) editor.applyEdit(makeCompoundShape(payload, editor.selection, cs, editor.text.pathfinder.ops[cs]), editor.text.history.compoundShape)
        return true
      }
      const same = SAME[commandId]
      if (same) {
        if (payload && scene) editor.setSelection(selectSame(payload, scene, editor.selection, same))
        return true
      }
      return false
    }
  }
}

/**
 * Artboards, guides, grid, rulers and align (26.10). The suite's Align tool
 * (a command in the rail) opens the Align menu; the edges and kinds align and
 * distribute. Returns false for anything else.
 */
function furnitureCommand(editor: TraceEditor, commandId: string): boolean {
  if (commandId === 'align') {
    editor.requestAlignMenu()
    return true
  }
  // both axes at once (36.21): not one of the six edges
  if (commandId === 'trace.align.center') {
    editor.alignCenter()
    return true
  }
  if (commandId.startsWith('trace.align.')) {
    const edge = commandId.slice('trace.align.'.length) as AlignEdge
    if (!ALIGN_EDGES.includes(edge)) return false
    editor.align(edge)
    return true
  }
  if (commandId.startsWith('trace.distribute.')) {
    const kind = commandId.slice('trace.distribute.'.length) as DistributeKind
    if (!DISTRIBUTE_KINDS.includes(kind)) return false
    editor.distribute(kind)
    return true
  }
  const p = editor.preferences
  switch (commandId) {
    case 'trace.view.rulers':
      editor.setPreferences({ showRulers: !p.showRulers })
      return true
    case 'trace.view.guides':
      editor.setPreferences({ showGuides: !p.showGuides })
      return true
    case 'trace.view.grid':
      editor.setPreferences({ showGrid: !p.showGrid })
      return true
    case 'trace.view.smartGuides':
      editor.setPreferences({ smartGuides: !p.smartGuides })
      return true
    // 26.11: proofing and the output preview, toggled
    case 'trace.view.proof':
      editor.setProof({ on: !editor.proof.on })
      return true
    case 'trace.view.gamut':
      // the warning needs a proof to warn in
      editor.setProof(editor.proof.gamut ? { gamut: false } : { gamut: true, on: true })
      return true
    case 'trace.view.overprint':
      editor.setOutput({ mode: editor.output.mode === 'overprint' ? 'off' : 'overprint' })
      return true
    case 'trace.view.separations':
      editor.setOutput({ mode: editor.output.mode === 'separations' ? 'off' : 'separations' })
      return true
    default:
      return false
  }
}

/** Components (26.9's symbols; 37.10's mains; 37.11's instances; 37.12's variants): create, go to the main, restore it, detach, reset, push, combine. Returns false for anything else. */
function symbolCommand(editor: TraceEditor, commandId: string): boolean {
  const payload = editor.payload
  // the selected instance's component
  const id = editor.selection.objects.length === 1 ? editor.selection.objects[0] : null
  const o = id && payload ? payload.tree.objects[id] : undefined
  const symbolId = o && o.domain.type === 'trace.instance' ? o.domain.symbolId : null
  switch (commandId) {
    case 'trace.symbol.new': {
      const n = (editor.drawing?.symbols?.length ?? 0) + 1
      if (payload) editor.makeComponent(editor.text.symbols.defaultName(n), 'document')
      return true
    }
    case 'trace.symbol.edit':
      if (symbolId) editor.goToMain(symbolId)
      return true
    case 'trace.symbol.restoreMain':
      if (symbolId) editor.restoreMainComponent(symbolId)
      return true
    case 'trace.symbol.break':
      editor.breakSelectedLinks()
      return true
    case 'trace.symbol.resetOverrides':
      if (payload) editor.applyEdit(resetOverrides(payload, editor.selection.objects), editor.text.history.symbolReset)
      return true
    case 'trace.symbol.push':
      editor.pushSelectedToMain()
      return true
    case 'trace.symbol.combineVariants':
      editor.combineSelectedAsVariants()
      return true
    default:
      return false
  }
}

/**
 * Document structure (26.7): groups, locking and visibility, stacking order,
 * clipping and opacity masks, layers, isolation. Returns false for anything
 * else.
 */
function structureCommand(editor: TraceEditor, commandId: string): boolean {
  const payload = editor.payload
  const text = editor.text
  const h = text.history
  if (commandId.startsWith('trace.arrange.')) {
    const op = commandId.slice('trace.arrange.'.length) as ArrangeOp
    if (!ARRANGE_OPS.includes(op)) return false
    if (payload) editor.applyEdit(arrange(payload, editor.selection, op), h.arrange)
    return true
  }
  switch (commandId) {
    case 'trace.object.group':
      if (payload) editor.applyEdit(groupSelection(payload, editor.selection, text.structure.groupName), h.group)
      return true
    case 'trace.object.ungroup':
      if (payload) editor.applyEdit(ungroupSelection(payload, editor.selection), h.ungroup)
      return true
    case 'trace.object.lock':
      if (payload) editor.applyEdit(flagSelection(payload, editor.selection, 'locked'), h.lock)
      return true
    case 'trace.object.unlockAll':
      if (payload) editor.applyEdit(clearFlagInScope(payload, editor.selection.scope, 'locked'), h.unlock)
      return true
    case 'trace.object.hide':
      if (payload) editor.applyEdit(flagSelection(payload, editor.selection, 'hidden'), h.hide)
      return true
    case 'trace.object.showAll':
      if (payload) editor.applyEdit(clearFlagInScope(payload, editor.selection.scope, 'hidden'), h.show)
      return true
    case 'trace.clip.make':
    case 'trace.opacityMask.make': {
      if (!payload) return true
      const clip = commandId === 'trace.clip.make'
      const edit = clip
        ? makeClippingMask(payload, editor.selection, text.structure.clipName)
        : makeOpacityMask(payload, editor.selection, text.structure.maskName)
      if (edit.refused) editor.setNotice(edit.refused)
      else editor.applyEdit(edit, clip ? h.clip : h.mask)
      return true
    }
    case 'trace.clip.release':
      if (payload) editor.applyEdit(releaseMask(payload, editor.selection, 'clip'), h.releaseClip)
      return true
    case 'trace.opacityMask.release':
      if (payload) editor.applyEdit(releaseMask(payload, editor.selection, 'mask'), h.releaseMask)
      return true
    case 'trace.layer.new':
    case 'trace.layer.newSub': {
      if (!payload) return true
      const current = activeLayer(payload, editor.selection)
      const n = Object.values(payload.tree.objects).filter((o) => o.domain.type === 'trace.layer').length + 1
      const name = text.doc.layerName(n)
      editor.applyEdit(
        commandId === 'trace.layer.new'
          ? newLayer(payload, name, { above: current && !payload.tree.objects[current]?.parentId ? current : null })
          : current
            ? newLayer(payload, name, { parentId: current })
            : { patch: null },
        h.newLayer,
      )
      return true
    }
    case 'trace.layer.delete': {
      if (!payload) return true
      const layer = activeLayer(payload, editor.selection)
      const o = layer ? payload.tree.objects[layer] : undefined
      // a drawing is never left without a layer to draw into
      if (!o || (!o.parentId && layersOf(payload.tree).length <= 1)) return true
      editor.applyEdit({ patch: { op: 'remove', ids: [o.id] }, selection: { ...EMPTY_SELECTION } }, h.delete)
      return true
    }
    case 'trace.isolate.enter': {
      // the selected group becomes the scope: isolation mode (26.7)
      const id = editor.selection.objects.length === 1 ? editor.selection.objects[0] : null
      const o = id && payload ? payload.tree.objects[id] : undefined
      if (o && (o.domain.type === 'trace.group' || o.domain.type === 'trace.layer')) editor.setSelection({ ...EMPTY_SELECTION, scope: o.id })
      return true
    }
    default:
      return false
  }
}
