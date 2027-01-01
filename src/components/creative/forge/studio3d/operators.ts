import { SEAM, SHARP } from '@/lib/studio3d/mesh/attributes'
import { hasHidden } from '@/lib/studio3d/mesh/hide'
import { SIMILAR_KINDS } from '@/lib/studio3d/mesh/selectTools'
import * as THREE from 'three'
import {
  commit,
  discardLast,
  redo,
  redoLast,
  undo,
  update,
  type Mode,
  type Params,
  type StudioState,
  type StudioStore,
} from '@/lib/studio3d/editor'
import * as A from '@/lib/studio3d/actions'
import { PRIMITIVES, type PrimitiveKind } from '@/lib/studio3d/mesh/primitives'
import type { SelectMode } from '@/lib/studio3d/mesh/selection'
import { isEmpty } from '@/lib/studio3d/mesh/selection'
import { applySession, startSession, type TransformKind } from '@/lib/studio3d/transformSession'
import { decompose } from '@/lib/studio3d/transform'
import type { StudioEngine } from './viewport/engine'
import type { Interaction } from './viewport/interaction'
import type { StudioWords } from './words'

/**
 * Every command of the 3D Studio, by id: what the menus list, what the keys
 * run, what F3 searches, and what "Adjust last operation" re-runs with new
 * numbers. A command knows which mode it belongs to, whether it changes the
 * scene (and so is off in a read-only project), and when it can run at all —
 * a command that cannot run is shown, disabled, rather than hidden.
 */

export type MenuId = 'add' | 'objectDelete' | 'meshDelete' | 'merge' | 'similar' | 'apply' | 'snapPie' | 'viewPie' | 'shadingPie' | 'pivotPie' | 'orientationPie' | 'selectModePie' | 'context'

export interface StudioUi {
  notify(text: string): void
  openMenu(menu: MenuId): void
  openSearch(): void
  rename(id: string): void
  pickModel(): void
  importModel(): void
  exportScene(format: 'glb' | 'obj' | 'stl', toProject: boolean): void
  snapshot(toProject: boolean): void
  toggle(panel: 'sidebar' | 'toolbar' | 'maximize' | 'uvEditor'): void
  focusLastOp(): void
  save(): void
  /** 28.16.2: scenes as documents. */
  newScene(): void
  importScene(): void
  exportSceneFile(): void
  renameScene(): void
  /** 28.16.4: revisions and the backup. */
  revisions(): void
  saveRevision(): void
  backupScene(): void
  /** 28.16.6: the active model, as an editable mesh. */
  convertToMesh(): void
}

export interface OperatorContext {
  store: StudioStore
  engine: StudioEngine | null
  interaction: Interaction | null
  words: StudioWords
  ui: StudioUi
}

export interface ParamSpec {
  key: string
  min?: number
  max?: number
  step?: number
  integer?: boolean
  boolean?: boolean
}

export interface Operator {
  id: string
  icon?: string
  modes?: Mode[]
  /** It changes the scene: off when the project is read-only. */
  write?: boolean
  enabled?(state: StudioState): boolean
  run(ctx: OperatorContext, params?: Params): void
  /** The numbers "Adjust last operation" offers. */
  params?: ParamSpec[]
}

const hasSelection = (s: StudioState) => (s.mode === 'edit' ? !!s.edit && !isEmpty(s.edit.selection) : s.selection.ids.length > 0)
const hasMeshSelected = (s: StudioState) => s.selection.ids.some((id) => s.doc.objects[id]?.type === 'mesh')
const hasFaces = (s: StudioState) => !!s.edit && s.edit.selection.faces.size > 0
const SIMILAR = [...new Set(Object.values(SIMILAR_KINDS).flat())]
const hasEdges = (s: StudioState) => !!s.edit && s.edit.selection.edges.size > 0
const activeIs = (type: string) => (s: StudioState) => !!s.selection.active && s.doc.objects[s.selection.active]?.type === type

function label(ctx: OperatorContext, id: string): string {
  return ctx.words.ops[id] ?? id
}

/** G, R and S, typed through "Adjust last operation": a transform from numbers, in one step. */
function transformFromParams(ctx: OperatorContext, kind: TransformKind, params: Params): void {
  const state = ctx.store.getState()
  const session = startSession(state, { pivot: state.pivot, orientation: state.orientation })
  if (!session) return
  const n = (key: string, fallback: number) => {
    const value = Number(params[key])
    return Number.isFinite(value) ? value : fallback
  }
  const value = kind === 'translate'
    ? { kind, translate: new THREE.Vector3(n('x', 0), n('y', 0), n('z', 0)) }
    : kind === 'rotate'
      ? { kind, axis: new THREE.Vector3(n('ax', 0), n('ay', 1), n('az', 0)).normalize(), angle: THREE.MathUtils.degToRad(n('angle', 0)) }
      : { kind, scale: new THREE.Vector3(n('x', 1), n('y', 1), n('z', 1)) }
  commit(ctx.store, label(ctx, `transform.${kind}`), (s) => ({ doc: applySession(s.doc, session, value) }), { operatorId: `transform.${kind}`, params })
}

function startTransform(ctx: OperatorContext, kind: TransformKind): void {
  const state = ctx.store.getState()
  if (!hasSelection(state)) {
    ctx.ui.notify(ctx.words.notices.nothingSelected)
    return
  }
  ctx.interaction?.startTransform(kind)
}

function primitive(kind: PrimitiveKind): Operator {
  const spec = PRIMITIVES[kind]
  return {
    id: `add.${kind}`,
    icon: `studio3d.${kind}`,
    write: true,
    params: spec.params.map((p) => ({ key: p.key, min: p.min, max: p.max, step: p.step, integer: p.integer, boolean: kind === 'circle' && p.key === 'fill' })),
    run: (ctx, params) => {
      A.addPrimitive(ctx.store, kind, params ?? spec.defaults, ctx.words.names[kind])
    },
  }
}

function view(id: string, run: (engine: StudioEngine, ctx: OperatorContext) => void): Operator {
  return { id, run: (ctx) => ctx.engine && run(ctx.engine, ctx) }
}

function frame(ctx: OperatorContext, selected: boolean): void {
  const engine = ctx.engine
  if (!engine) return
  const state = ctx.store.getState()
  const sphere = selected
    ? state.mode === 'edit' ? engine.editBounds(state) : engine.boundsOf(state.selection.ids)
    : engine.boundsOf()
  if (sphere) engine.navigator.frame(sphere.center, sphere.radius)
}

const OPERATORS: Operator[] = [
  /* ---------------- edit ---------------- */
  {
    id: 'edit.undo',
    icon: 'studio3d.undo',
    write: true,
    run: (ctx) => {
      if (!undo(ctx.store)) ctx.ui.notify(ctx.words.notices.nothingToUndo)
    },
  },
  {
    id: 'edit.redo',
    icon: 'studio3d.redo',
    write: true,
    run: (ctx) => {
      if (!redo(ctx.store)) ctx.ui.notify(ctx.words.notices.nothingToRedo)
    },
  },
  { id: 'edit.search', icon: 'studio3d.search', run: (ctx) => ctx.ui.openSearch() },
  { id: 'edit.lastOp', enabled: (s) => !!s.lastOp, run: (ctx) => ctx.ui.focusLastOp() },
  // Blender's Shift+R: the last operation once more, with the numbers it had
  {
    id: 'edit.repeatLast',
    write: true,
    enabled: (s) => !!s.lastOp && operators.has(s.lastOp.operatorId),
    run: (ctx) => {
      const last = ctx.store.getState().lastOp
      if (!last || !runOperator(ctx, last.operatorId, last.params)) ctx.ui.notify(ctx.words.notices.nothingToRepeat)
    },
  },
  { id: 'pivot.pie', run: (ctx) => ctx.ui.openMenu('pivotPie') },
  { id: 'orientation.pie', run: (ctx) => ctx.ui.openMenu('orientationPie') },
  { id: 'mode.selectPie', modes: ['edit'], run: (ctx) => ctx.ui.openMenu('selectModePie') },
  { id: 'file.save', run: (ctx) => ctx.ui.save() },
  // 28.16.2: the project's scenes, each a document with its own tab
  { id: 'file.newScene', icon: 'studio3d.add', write: true, run: (ctx) => ctx.ui.newScene() },
  { id: 'file.importScene', icon: 'studio3d.import', write: true, run: (ctx) => ctx.ui.importScene() },
  { id: 'file.exportScene', icon: 'studio3d.export', run: (ctx) => ctx.ui.exportSceneFile() },
  { id: 'file.renameScene', write: true, run: (ctx) => ctx.ui.renameScene() },
  // 28.16.4: revisions and the restorable backup
  { id: 'file.revisions', icon: 'studio3d.history', run: (ctx) => ctx.ui.revisions() },
  { id: 'file.saveRevision', icon: 'studio3d.history', write: true, run: (ctx) => ctx.ui.saveRevision() },
  { id: 'file.backupScene', icon: 'studio3d.export', run: (ctx) => ctx.ui.backupScene() },
  { id: 'file.importModel', icon: 'studio3d.import', write: true, modes: ['object'], run: (ctx) => ctx.ui.importModel() },
  { id: 'file.addFromProject', icon: 'studio3d.model', write: true, modes: ['object'], run: (ctx) => ctx.ui.pickModel() },
  { id: 'file.exportGlb', icon: 'studio3d.export', enabled: (s) => s.doc.order.length > 0, run: (ctx) => ctx.ui.exportScene('glb', false) },
  { id: 'file.exportObj', icon: 'studio3d.export', enabled: (s) => s.doc.order.length > 0, run: (ctx) => ctx.ui.exportScene('obj', false) },
  { id: 'file.exportStl', icon: 'studio3d.export', enabled: (s) => s.doc.order.length > 0, run: (ctx) => ctx.ui.exportScene('stl', false) },
  { id: 'file.saveGlb', icon: 'studio3d.model', write: true, enabled: (s) => s.doc.order.length > 0, run: (ctx) => ctx.ui.exportScene('glb', true) },
  { id: 'file.snapshot', icon: 'studio3d.snapshot', run: (ctx) => ctx.ui.snapshot(false) },
  { id: 'file.saveSnapshot', icon: 'studio3d.image', write: true, run: (ctx) => ctx.ui.snapshot(true) },

  /* ---------------- modes ---------------- */
  {
    id: 'mode.toggle',
    icon: 'studio3d.editMode',
    write: true,
    run: (ctx) => {
      if (!A.toggleEditMode(ctx.store)) ctx.ui.notify(ctx.words.notices.needMesh)
    },
  },
  { id: 'mode.object', icon: 'studio3d.objectMode', run: (ctx) => A.exitEditMode(ctx.store) },
  {
    id: 'mode.edit',
    icon: 'studio3d.editMode',
    write: true,
    enabled: activeIs('mesh'),
    run: (ctx) => {
      if (!A.enterEditMode(ctx.store)) ctx.ui.notify(ctx.words.notices.needMesh)
    },
  },
  ...(['vert', 'edge', 'face'] as SelectMode[]).map((mode): Operator => ({
    id: `mode.${mode}`,
    icon: `studio3d.${mode}`,
    modes: ['edit'],
    run: (ctx) => A.setSelectMode(ctx.store, mode),
  })),

  /* ---------------- selecting ---------------- */
  { id: 'select.all', run: (ctx) => A.toggleSelectAll(ctx.store) },
  { id: 'select.none', run: (ctx) => A.deselectAll(ctx.store) },
  { id: 'select.invert', run: (ctx) => A.invertSelection(ctx.store) },
  { id: 'select.box', icon: 'studio3d.box', run: (ctx) => ctx.interaction?.startBox() },
  { id: 'select.linked', modes: ['edit'], enabled: hasSelection, run: (ctx) => A.selectLinkedElements(ctx.store) },
  {
    id: 'select.linkedPick',
    modes: ['edit'],
    run: (ctx) => {
      const engine = ctx.engine
      const interaction = ctx.interaction
      if (!engine || !interaction) return
      const state = ctx.store.getState()
      const point = interaction.mouse
      // read back from the GPU asynchronously: the answer applies to the mesh it was asked about
      void engine.pickElements(state, { point }, state.xray || state.shading === 'wireframe').then(([pick]) => {
        const now = ctx.store.getState()
        if (pick && now.mode === 'edit' && now.edit?.objectId === state.edit?.objectId && now.doc === state.doc) A.selectLinkedElements(ctx.store, pick)
      })
    },
  },
  // 28.16.9
  { id: 'select.circle', icon: 'studio3d.circle', modes: ['edit'], run: (ctx) => ctx.interaction?.startCircle() },
  { id: 'select.similar', modes: ['edit'], enabled: hasSelection, run: (ctx) => ctx.ui.openMenu('similar') },
  ...SIMILAR.map((kind): Operator => ({
    id: `select.similar.${kind}`,
    modes: ['edit'],
    enabled: (s) => hasSelection(s) && !!s.edit && SIMILAR_KINDS[s.edit.selectMode].includes(kind),
    run: (ctx) => A.selectSimilarElements(ctx.store, kind),
  })),
  { id: 'mesh.hide', icon: 'studio3d.hidden', modes: ['edit'], write: true, enabled: hasSelection, run: (ctx) => A.hideElements(ctx.store) },
  { id: 'mesh.hideUnselected', modes: ['edit'], write: true, enabled: hasSelection, run: (ctx) => A.hideElements(ctx.store, true) },
  { id: 'mesh.reveal', icon: 'studio3d.visible', modes: ['edit'], write: true, enabled: (s) => hasHidden(s.edit?.hidden), run: (ctx) => A.revealElements(ctx.store) },
  { id: 'select.more', modes: ['edit'], enabled: hasSelection, run: (ctx) => A.growSelection(ctx.store, true) },
  { id: 'select.less', modes: ['edit'], enabled: hasSelection, run: (ctx) => A.growSelection(ctx.store, false) },

  /* ---------------- transforms ---------------- */
  ...(['translate', 'rotate', 'scale'] as TransformKind[]).map((kind): Operator => ({
    id: `transform.${kind}`,
    icon: kind === 'translate' ? 'studio3d.move' : `studio3d.${kind}`,
    write: true,
    enabled: hasSelection,
    params: kind === 'rotate'
      ? [{ key: 'angle', step: 1 }, { key: 'ax', step: 0.1 }, { key: 'ay', step: 0.1 }, { key: 'az', step: 0.1 }]
      : [{ key: 'x', step: 0.1 }, { key: 'y', step: 0.1 }, { key: 'z', step: 0.1 }],
    run: (ctx, params) => (params ? transformFromParams(ctx, kind, params) : startTransform(ctx, kind)),
  })),
  { id: 'object.clearLocation', modes: ['object'], write: true, enabled: hasSelection, run: (ctx) => A.clearTransform(ctx.store, 'position') },
  { id: 'object.clearRotation', modes: ['object'], write: true, enabled: hasSelection, run: (ctx) => A.clearTransform(ctx.store, 'rotation') },
  { id: 'object.clearScale', modes: ['object'], write: true, enabled: hasSelection, run: (ctx) => A.clearTransform(ctx.store, 'scale') },
  { id: 'object.applyMenu', modes: ['object'], write: true, enabled: hasMeshSelected, run: (ctx) => ctx.ui.openMenu('apply') },
  ...([
    ['object.applyLocation', { location: true, rotation: false, scale: false }],
    ['object.applyRotation', { location: false, rotation: true, scale: false }],
    ['object.applyScale', { location: false, rotation: false, scale: true }],
    ['object.applyAll', { location: true, rotation: true, scale: true }],
  ] as const).map(([id, which]): Operator => ({
    id,
    modes: ['object'],
    write: true,
    enabled: hasMeshSelected,
    run: (ctx) => {
      const { applied, skipped } = A.applyTransforms(ctx.store, which)
      if (skipped) ctx.ui.notify(ctx.words.notices.applied(applied, skipped))
    },
  })),

  /* ---------------- objects ---------------- */
  {
    id: 'object.duplicate',
    icon: 'studio3d.duplicate',
    modes: ['object'],
    write: true,
    enabled: hasSelection,
    run: (ctx) => {
      if (!A.duplicateObjects(ctx.store).length) return
      ctx.interaction?.startTransform('translate', { onCancel: () => discardLast(ctx.store) })
    },
  },
  {
    id: 'object.duplicateLinked',
    icon: 'studio3d.duplicate',
    modes: ['object'],
    write: true,
    enabled: hasSelection,
    run: (ctx) => {
      if (!A.duplicateObjects(ctx.store, true).length) return
      ctx.interaction?.startTransform('translate', { onCancel: () => discardLast(ctx.store) })
    },
  },
  {
    id: 'object.delete',
    icon: 'studio3d.trash',
    modes: ['object'],
    write: true,
    enabled: hasSelection,
    run: (ctx) => {
      const n = A.deleteObjects(ctx.store)
      if (n) ctx.ui.notify(ctx.words.notices.deleted(n))
    },
  },
  { id: 'object.deleteMenu', icon: 'studio3d.trash', modes: ['object'], write: true, enabled: hasSelection, run: (ctx) => ctx.ui.openMenu('objectDelete') },
  { id: 'object.hide', icon: 'studio3d.hidden', modes: ['object'], write: true, enabled: hasSelection, run: (ctx) => A.hideSelected(ctx.store) },
  { id: 'object.hideUnselected', modes: ['object'], write: true, run: (ctx) => A.hideSelected(ctx.store, true) },
  { id: 'object.reveal', icon: 'studio3d.visible', modes: ['object'], write: true, enabled: (s) => s.doc.order.some((id) => s.doc.objects[id].hidden), run: (ctx) => A.revealAll(ctx.store) },
  { id: 'object.parent', icon: 'studio3d.parent', modes: ['object'], write: true, enabled: (s) => s.selection.ids.length > 1 && !!s.selection.active, run: (ctx) => A.parentToActive(ctx.store) },
  { id: 'object.clearParent', modes: ['object'], write: true, enabled: (s) => s.selection.ids.some((id) => s.doc.objects[id]?.parentId), run: (ctx) => A.setParent(ctx.store, ctx.store.getState().selection.ids, null) },
  {
    id: 'object.join',
    icon: 'studio3d.join',
    modes: ['object'],
    write: true,
    enabled: (s) => activeIs('mesh')(s) && s.selection.ids.filter((id) => s.doc.objects[id]?.type === 'mesh').length > 1,
    run: (ctx) => {
      if (!A.joinObjects(ctx.store)) ctx.ui.notify(ctx.words.notices.cannotJoin)
    },
  },
  // 28.16.6: a linked model becomes an editable mesh
  { id: 'object.convertToMesh', icon: 'studio3d.mesh', modes: ['object'], write: true, enabled: activeIs('model'), run: (ctx) => ctx.ui.convertToMesh() },
  { id: 'object.shadeSmooth', icon: 'studio3d.smooth', write: true, enabled: (s) => hasMeshSelected(s) || !!s.edit, run: (ctx) => A.setSmooth(ctx.store, true) },
  { id: 'object.shadeFlat', write: true, enabled: (s) => hasMeshSelected(s) || !!s.edit, run: (ctx) => A.setSmooth(ctx.store, false) },
  {
    id: 'object.rename',
    modes: ['object'],
    write: true,
    enabled: (s) => !!s.selection.active,
    run: (ctx) => {
      const active = ctx.store.getState().selection.active
      if (active) ctx.ui.rename(active)
    },
  },
  ...(['originToGeometry', 'originToCursor', 'geometryToOrigin'] as const).map((mode): Operator => ({
    id: `object.${mode}`,
    modes: ['object'],
    write: true,
    enabled: hasMeshSelected,
    run: (ctx) => {
      A.setOrigin(ctx.store, mode)
    },
  })),
  {
    id: 'object.setActiveCamera',
    icon: 'studio3d.camera',
    modes: ['object'],
    write: true,
    enabled: activeIs('camera'),
    run: (ctx) => {
      const active = ctx.store.getState().selection.active
      if (active) A.setActiveCamera(ctx.store, active)
    },
  },
  ...[0, 1, 2, 3].map((level): Operator => ({
    id: `object.subdivision${level}`,
    icon: 'studio3d.subdivision',
    write: true,
    enabled: (s) => hasMeshSelected(s) || !!s.edit,
    run: (ctx) => A.setSubdivisionLevel(ctx.store, level),
  })),

  /* ---------------- the 3D cursor and snapping ---------------- */
  { id: 'snap.cursorToSelected', icon: 'studio3d.cursor', enabled: hasSelection, run: (ctx) => A.cursorToSelected(ctx.store) },
  { id: 'snap.cursorToOrigin', icon: 'studio3d.cursor', run: (ctx) => A.setCursor(ctx.store, [0, 0, 0]) },
  { id: 'snap.cursorToActive', icon: 'studio3d.cursor', modes: ['object'], enabled: (s) => !!s.selection.active, run: (ctx) => A.cursorToActive(ctx.store) },
  { id: 'snap.selectionToCursor', write: true, enabled: hasSelection, run: (ctx) => A.selectionToCursor(ctx.store) },
  { id: 'snap.selectionToGrid', modes: ['object'], write: true, enabled: hasSelection, run: (ctx) => A.selectionToGrid(ctx.store, ctx.store.getState().snapIncrement) },
  { id: 'snap.pie', run: (ctx) => ctx.ui.openMenu('snapPie') },

  /* ---------------- adding ---------------- */
  { id: 'add.menu', icon: 'studio3d.add', write: true, run: (ctx) => ctx.ui.openMenu('add') },
  ...(Object.keys(PRIMITIVES) as PrimitiveKind[]).map(primitive),
  ...(['point', 'spot', 'sun', 'area'] as const).map((kind): Operator => ({
    id: `add.light.${kind}`,
    icon: `studio3d.${kind}Light`,
    modes: ['object'],
    write: true,
    run: (ctx) => {
      A.addLight(ctx.store, kind, ctx.words.names.light)
    },
  })),
  {
    id: 'add.camera',
    icon: 'studio3d.camera',
    modes: ['object'],
    write: true,
    run: (ctx) => {
      const engine = ctx.engine
      if (!engine) {
        A.addCamera(ctx.store, ctx.words.names.camera)
        return
      }
      const local = decompose(engine.viewMatrix())
      A.addCamera(ctx.store, ctx.words.names.camera, { position: local.position, rotation: local.rotation })
    },
  },
  ...(['axes', 'cube', 'sphere'] as const).map((display): Operator => ({
    id: `add.empty.${display}`,
    icon: 'studio3d.empty',
    modes: ['object'],
    write: true,
    run: (ctx) => {
      A.addEmpty(ctx.store, display, ctx.words.names.empty)
    },
  })),

  /* ---------------- views ---------------- */
  ...(['front', 'back', 'right', 'left', 'top', 'bottom'] as const).map((name) => view(`view.${name}`, (engine) => engine.navigator.setView(name))),
  view('view.opposite', (engine) => engine.navigator.opposite()),
  view('view.projection', (engine) => engine.navigator.toggleProjection()),
  {
    id: 'view.camera',
    icon: 'studio3d.camera',
    run: (ctx) => {
      const engine = ctx.engine
      if (!engine) return
      if (engine.navigator.inCameraView) {
        engine.navigator.lookThrough(null)
        return
      }
      if (!engine.lookThroughActive(ctx.store.getState().doc)) ctx.ui.notify(ctx.words.notices.noActiveCamera)
    },
  },
  {
    id: 'view.cameraToView',
    icon: 'studio3d.camera',
    write: true,
    enabled: (s) => !!s.doc.activeCameraId,
    run: (ctx) => {
      const engine = ctx.engine
      const state = ctx.store.getState()
      if (!engine || !state.doc.activeCameraId) return
      A.cameraToView(ctx.store, state.doc.activeCameraId, engine.viewMatrix())
      engine.lookThroughActive(ctx.store.getState().doc)
    },
  },
  view('view.orbitUp', (engine) => engine.navigator.orbitStep(0, Math.PI / 12)),
  view('view.orbitDown', (engine) => engine.navigator.orbitStep(0, -Math.PI / 12)),
  view('view.orbitLeft', (engine) => engine.navigator.orbitStep(Math.PI / 12, 0)),
  view('view.orbitRight', (engine) => engine.navigator.orbitStep(-Math.PI / 12, 0)),
  view('view.zoomIn', (engine) => engine.navigator.dolly(0.8)),
  view('view.zoomOut', (engine) => engine.navigator.dolly(1.25)),
  { id: 'view.frameSelected', icon: 'studio3d.frame', enabled: hasSelection, run: (ctx) => frame(ctx, true) },
  { id: 'view.frameAll', icon: 'studio3d.frame', run: (ctx) => frame(ctx, false) },
  {
    id: 'view.reset',
    run: (ctx) => {
      A.setCursor(ctx.store, [0, 0, 0])
      frame(ctx, false)
    },
  },
  { id: 'view.sidebar', run: (ctx) => ctx.ui.toggle('sidebar') },
  { id: 'view.toolbar', run: (ctx) => ctx.ui.toggle('toolbar') },
  { id: 'view.maximize', run: (ctx) => ctx.ui.toggle('maximize') },
  { id: 'view.shadingPie', run: (ctx) => ctx.ui.openMenu('shadingPie') },
  { id: 'view.pie', run: (ctx) => ctx.ui.openMenu('viewPie') },
  {
    id: 'view.toggleWireframe',
    icon: 'studio3d.wireframe',
    run: (ctx) => {
      const state = ctx.store.getState()
      update(ctx.store, { shading: state.shading === 'wireframe' ? 'solid' : 'wireframe' })
    },
  },
  { id: 'view.xray', icon: 'studio3d.xray', run: (ctx) => update(ctx.store, { xray: !ctx.store.getState().xray }) },
  { id: 'view.proportional', icon: 'studio3d.proportional', run: (ctx) => update(ctx.store, { proportional: !ctx.store.getState().proportional }) },

  /* ---------------- Edit mode ---------------- */
  {
    id: 'mesh.extrude',
    icon: 'studio3d.extrude',
    modes: ['edit'],
    write: true,
    enabled: hasSelection,
    run: (ctx) => {
      const result = A.extrudeSelected(ctx.store)
      if (!result) return
      ctx.interaction?.startTransform('translate', { normal: result.normal, onCancel: () => discardLast(ctx.store) })
    },
  },
  {
    id: 'mesh.inset',
    icon: 'studio3d.inset',
    modes: ['edit'],
    write: true,
    enabled: hasFaces,
    params: [{ key: 'thickness', min: 0, step: 0.01 }, { key: 'depth', step: 0.01 }, { key: 'individual', boolean: true }],
    run: (ctx, params) => {
      if (params) A.insetSelected(ctx.store, params)
      else ctx.interaction?.startInset()
    },
  },
  {
    id: 'mesh.loopCut',
    icon: 'studio3d.loopcut',
    modes: ['edit'],
    write: true,
    params: [{ key: 'cuts', min: 1, max: 64, step: 1, integer: true }, { key: 'factor', min: 0.01, max: 0.99, step: 0.01 }],
    run: (ctx, params) => {
      if (params) A.loopCutAt(ctx.store, params)
      else ctx.interaction?.startLoopCut()
    },
  },
  // 28.16.8: bevel (Ctrl+B, vertices Ctrl+Shift+B) and the knife (K)
  {
    id: 'mesh.bevel',
    icon: 'studio3d.bevel',
    modes: ['edit'],
    write: true,
    enabled: hasEdges,
    params: [{ key: 'width', min: 0, step: 0.005 }, { key: 'segments', min: 1, max: 64, step: 1, integer: true }, { key: 'profile', min: 0, max: 1, step: 0.05 }],
    run: (ctx, params) => {
      A.bevelSelected(ctx.store, params ?? {})
    },
  },
  {
    id: 'mesh.bevelVertices',
    icon: 'studio3d.bevel',
    modes: ['edit'],
    write: true,
    enabled: (s) => !!s.edit && s.edit.selection.verts.size > 0,
    params: [{ key: 'width', min: 0, step: 0.005 }, { key: 'segments', min: 1, max: 64, step: 1, integer: true }, { key: 'profile', min: 0, max: 1, step: 0.05 }],
    run: (ctx, params) => {
      A.bevelSelectedVertices(ctx.store, params ?? {})
    },
  },
  { id: 'mesh.knife', icon: 'studio3d.knife', modes: ['edit'], write: true, run: (ctx) => ctx.interaction?.startKnife() },
  {
    id: 'mesh.subdivide',
    icon: 'studio3d.subdivide',
    modes: ['edit'],
    write: true,
    enabled: (s) => !!s.edit && s.edit.selection.edges.size > 0,
    params: [{ key: 'cuts', min: 1, max: 32, step: 1, integer: true }],
    run: (ctx, params) => {
      A.subdivideSelected(ctx.store, params ?? { cuts: 1 })
    },
  },
  { id: 'mesh.fill', icon: 'studio3d.fill', modes: ['edit'], write: true, enabled: (s) => !!s.edit && s.edit.selection.verts.size >= 2, run: (ctx) => A.fillSelected(ctx.store) },
  { id: 'mesh.mergeMenu', icon: 'studio3d.merge', modes: ['edit'], write: true, enabled: hasSelection, run: (ctx) => ctx.ui.openMenu('merge') },
  { id: 'mesh.mergeCenter', icon: 'studio3d.merge', modes: ['edit'], write: true, enabled: (s) => !!s.edit && s.edit.selection.verts.size >= 2, run: (ctx) => A.mergeElements(ctx.store, 'center') },
  { id: 'mesh.mergeCursor', icon: 'studio3d.merge', modes: ['edit'], write: true, enabled: (s) => !!s.edit && s.edit.selection.verts.size >= 2, run: (ctx) => A.mergeElements(ctx.store, 'cursor') },
  {
    id: 'mesh.removeDoubles',
    icon: 'studio3d.merge',
    modes: ['edit'],
    write: true,
    params: [{ key: 'distance', min: 0, max: 10, step: 0.0001 }],
    run: (ctx, params) => {
      const removed = A.removeDoubles(ctx.store, params ?? { distance: 0.0001 })
      ctx.ui.notify(ctx.words.notices.removed(removed))
    },
  },
  { id: 'mesh.deleteMenu', icon: 'studio3d.trash', modes: ['edit'], write: true, enabled: hasSelection, run: (ctx) => ctx.ui.openMenu('meshDelete') },
  ...([
    ['mesh.deleteVerts', 'verts'],
    ['mesh.deleteEdges', 'edges'],
    ['mesh.deleteFaces', 'faces'],
    ['mesh.deleteOnlyFaces', 'onlyFaces'],
  ] as const).map(([id, kind]): Operator => ({
    id,
    icon: 'studio3d.trash',
    modes: ['edit'],
    write: true,
    enabled: kind === 'faces' || kind === 'onlyFaces' ? hasFaces : hasSelection,
    run: (ctx) => {
      A.deleteElements(ctx.store, kind)
    },
  })),
  {
    id: 'mesh.duplicate',
    icon: 'studio3d.duplicate',
    modes: ['edit'],
    write: true,
    enabled: hasSelection,
    run: (ctx) => {
      if (A.duplicateElements(ctx.store)) ctx.interaction?.startTransform('translate', { onCancel: () => discardLast(ctx.store) })
    },
  },
  { id: 'mesh.separate', icon: 'studio3d.separate', modes: ['edit'], write: true, enabled: hasSelection, run: (ctx) => A.separateSelected(ctx.store) },
  { id: 'mesh.flip', icon: 'studio3d.flip', modes: ['edit'], write: true, enabled: hasFaces, run: (ctx) => A.flipSelected(ctx.store) },
  // 28.16.7: seams and sharp edges, UVs
  { id: 'mesh.markSeam', modes: ['edit'], write: true, enabled: hasEdges, run: (ctx) => A.markEdges(ctx.store, SEAM, true) },
  { id: 'mesh.clearSeam', modes: ['edit'], write: true, enabled: hasEdges, run: (ctx) => A.markEdges(ctx.store, SEAM, false) },
  { id: 'mesh.markSharp', modes: ['edit'], write: true, enabled: hasEdges, run: (ctx) => A.markEdges(ctx.store, SHARP, true) },
  { id: 'mesh.clearSharp', modes: ['edit'], write: true, enabled: hasEdges, run: (ctx) => A.markEdges(ctx.store, SHARP, false) },
  {
    id: 'uv.unwrap',
    icon: 'studio3d.uv',
    modes: ['edit'],
    write: true,
    params: [{ key: 'margin', min: 0, max: 0.25, step: 0.005 }],
    run: (ctx, params) => {
      A.unwrapSelected(ctx.store, 'seams', params)
    },
  },
  {
    id: 'uv.smartProject',
    icon: 'studio3d.uv',
    modes: ['edit'],
    write: true,
    params: [{ key: 'angle', min: 1, max: 89, step: 1 }, { key: 'margin', min: 0, max: 0.25, step: 0.005 }],
    run: (ctx, params) => {
      A.unwrapSelected(ctx.store, 'smart', params)
    },
  },
  {
    id: 'uv.pack',
    icon: 'studio3d.uv',
    modes: ['edit'],
    write: true,
    params: [{ key: 'margin', min: 0, max: 0.25, step: 0.005 }],
    run: (ctx, params) => {
      A.packSelectedUvs(ctx.store, params)
    },
  },
  { id: 'view.uvEditor', icon: 'studio3d.uv', run: (ctx) => ctx.ui.toggle('uvEditor') },
  { id: 'mesh.recalcOutside', modes: ['edit'], write: true, run: (ctx) => A.recalculateSelected(ctx.store, false) },
  { id: 'mesh.recalcInside', modes: ['edit'], write: true, run: (ctx) => A.recalculateSelected(ctx.store, true) },
  {
    id: 'mesh.smooth',
    icon: 'studio3d.smooth',
    modes: ['edit'],
    write: true,
    enabled: hasSelection,
    params: [{ key: 'factor', min: 0, max: 1, step: 0.05 }, { key: 'iterations', min: 1, max: 100, step: 1, integer: true }],
    run: (ctx, params) => {
      A.smoothSelected(ctx.store, params ?? { factor: 0.5, iterations: 1 })
    },
  },
]

export const operators = new Map(OPERATORS.map((operator) => [operator.id, operator]))

/** Whether an operator can run now, and if not, why not (for a disabled item's tooltip). */
export function availability(operator: Operator, state: StudioState): { ok: boolean; reason?: 'readOnly' | 'mode' | 'state' } {
  if (operator.write && state.readOnly) return { ok: false, reason: 'readOnly' }
  if (operator.modes && !operator.modes.includes(state.mode)) return { ok: false, reason: 'mode' }
  if (operator.enabled && !operator.enabled(state)) return { ok: false, reason: 'state' }
  return { ok: true }
}

/** Run an operator if it can run; false when it could not. */
export function runOperator(ctx: OperatorContext, id: string, params?: Params): boolean {
  const operator = operators.get(id)
  if (!operator) return false
  const state = ctx.store.getState()
  if (state.previewBase) return false
  const { ok, reason } = availability(operator, state)
  if (!ok) {
    if (reason === 'readOnly') ctx.ui.notify(ctx.words.notices.readOnly)
    return false
  }
  operator.run(ctx, params)
  return true
}

/** "Adjust last operation": run the last operator again from where it started, with these numbers. */
export function adjustLast(ctx: OperatorContext, params: Params): boolean {
  const last = ctx.store.getState().lastOp
  const operator = last ? operators.get(last.operatorId) : undefined
  if (!last || !operator?.params) return false
  return redoLast(ctx.store, { ...last.params, ...params }, (next) => operator.run(ctx, next))
}
