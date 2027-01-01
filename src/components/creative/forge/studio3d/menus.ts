import { SIMILAR_KINDS } from '@/lib/studio3d/mesh/selectTools'
import type { MenuEntry, MenuItem } from '@/components/ui/ContextMenu'
import { creativeIcon, hasCreativeIcon } from '@/lib/creative/tools/icons'
import { travelTo, type StudioState } from '@/lib/studio3d/editor'
import { displayCombo, shortcutOf } from '@/lib/studio3d/keymap'
import { PRIMITIVE_KINDS } from '@/lib/studio3d/mesh/primitives'
import { availability, operators } from './operators'
import type { StudioApi } from './context'
import { stepLabel } from './words'

/**
 * The studio's menus, as data for the app's `ContextMenu`: each row an
 * operator, with its name, its key and — when it cannot run — why, rather
 * than a hidden row (24.3's rule). Built when a menu opens, so every row is
 * true at that moment.
 */

let separators = 0
const sep = (): MenuEntry => ({ id: `sep-${++separators}`, separator: true })

export function opItem(api: StudioApi, id: string, overrides: Partial<MenuItem> = {}): MenuItem {
  const operator = operators.get(id)
  const state = api.store.getState()
  const words = api.words
  const { ok, reason } = operator ? availability(operator, state) : { ok: false, reason: 'state' as const }
  const combo = shortcutOf(id, state.mode)
  const icon = operator?.icon && hasCreativeIcon(operator.icon) ? creativeIcon(operator.icon) : undefined
  return {
    id,
    label: words.ops[id] ?? id,
    icon,
    shortcut: combo ? displayCombo(combo) : undefined,
    disabled: !ok,
    disabledReason: reason ? words.reasons[reason] : undefined,
    onSelect: () => api.run(id),
    ...overrides,
  }
}

function sub(id: string, label: string, entries: MenuEntry[], icon?: string): MenuItem {
  return { id, label, submenu: entries, icon: icon && hasCreativeIcon(icon) ? creativeIcon(icon) : undefined }
}

const items = (api: StudioApi, ids: string[]) => ids.map((id) => (id === '-' ? sep() : opItem(api, id)))

export function fileMenu(api: StudioApi): MenuEntry[] {
  return [
    ...items(api, ['file.newScene', 'file.importScene', 'file.exportScene', 'file.renameScene', '-', 'file.revisions', 'file.saveRevision', 'file.backupScene', '-']),
    ...items(api, ['file.importModel', 'file.addFromProject', '-', 'file.saveGlb', 'file.saveSnapshot', '-']),
    sub('file.export', api.words.menus.export, items(api, ['file.exportGlb', 'file.exportObj', 'file.exportStl', 'file.snapshot']), 'studio3d.export'),
    sep(),
    opItem(api, 'file.save'),
  ]
}

export function editMenu(api: StudioApi): MenuEntry[] {
  const state = api.store.getState()
  const steps: MenuEntry[] = state.past.length || state.future.length
    ? [
        ...state.past.map((_, index): MenuEntry => ({
          id: `history-${index}`,
          label: index === 0 ? api.words.history.start : stepLabel(api.words, state.past[index - 1].label),
          onSelect: () => travelTo(api.store, index),
        })),
        { id: 'history-now', label: state.past.length ? stepLabel(api.words, state.past[state.past.length - 1].label) : api.words.history.start, checked: true, onSelect: () => {} },
        ...state.future.map((entry, index): MenuEntry => ({ id: `future-${index}`, label: stepLabel(api.words, entry.label), onSelect: () => travelTo(api.store, state.past.length + index + 1) })),
      ]
    : [{ id: 'history-empty', label: api.words.history.empty, disabled: true }]
  return [
    ...items(api, ['edit.undo', 'edit.redo']),
    sub('edit.history', api.words.menus.history, steps.slice(-30), 'studio3d.history'),
    sep(),
    ...items(api, ['edit.lastOp', 'edit.search']),
    sep(),
    sub('edit.navigation', api.words.navigation.title, [
      { id: 'nav-lattice', label: api.words.navigation.lattice, checked: api.navigation === 'lattice', onSelect: () => api.setNavigation('lattice') },
      { id: 'nav-standard', label: api.words.navigation.standard, checked: api.navigation === 'standard', onSelect: () => api.setNavigation('standard') },
    ]),
  ]
}

export function viewMenu(api: StudioApi): MenuEntry[] {
  return [
    ...items(api, ['view.frameSelected', 'view.frameAll', '-']),
    sub('view.viewpoint', api.words.menus.views, items(api, ['view.front', 'view.back', 'view.right', 'view.left', 'view.top', 'view.bottom', '-', 'view.camera', 'view.cameraToView'])),
    opItem(api, 'view.projection'),
    sub('view.navigate', api.words.menus.navigate, items(api, ['view.orbitUp', 'view.orbitDown', 'view.orbitLeft', 'view.orbitRight', '-', 'view.zoomIn', 'view.zoomOut'])),
    sep(),
    ...items(api, ['view.toolbar', 'view.sidebar', 'view.maximize']),
  ]
}

export function selectMenu(api: StudioApi): MenuEntry[] {
  const edit = api.store.getState().mode === 'edit'
  return items(api, ['select.all', 'select.none', 'select.invert', '-', 'select.box', ...(edit ? ['select.circle', '-', 'select.linked', 'select.similar', 'select.more', 'select.less', '-', 'mesh.hide', 'mesh.hideUnselected', 'mesh.reveal'] : [])])
}

export function addMenu(api: StudioApi): MenuEntry[] {
  const shapes = items(api, PRIMITIVE_KINDS.map((kind) => `add.${kind}`))
  if (api.store.getState().mode === 'edit') return shapes
  return [
    sub('add.mesh', api.words.menus.mesh_shapes, shapes, 'studio3d.cube'),
    sub('add.light', api.words.menus.lights, items(api, ['add.light.point', 'add.light.spot', 'add.light.sun', 'add.light.area']), 'studio3d.light'),
    opItem(api, 'add.camera'),
    sub('add.empty', api.words.menus.empties, items(api, ['add.empty.axes', 'add.empty.cube', 'add.empty.sphere']), 'studio3d.empty'),
    sep(),
    ...items(api, ['file.addFromProject', 'file.importModel']),
  ]
}

function snapEntries(api: StudioApi): MenuEntry[] {
  return items(api, ['snap.cursorToSelected', 'snap.cursorToOrigin', 'snap.cursorToActive', '-', 'snap.selectionToCursor', 'snap.selectionToGrid'])
}

export function applyEntries(api: StudioApi): MenuEntry[] {
  return items(api, ['object.applyLocation', 'object.applyRotation', 'object.applyScale', 'object.applyAll'])
}

export function objectMenu(api: StudioApi): MenuEntry[] {
  const w = api.words
  return [
    sub('object.transform', w.ops['transform.translate'], items(api, ['transform.translate', 'transform.rotate', 'transform.scale', '-', 'object.clearLocation', 'object.clearRotation', 'object.clearScale']), 'studio3d.move'),
    sub('object.apply', w.menus.apply, applyEntries(api)),
    sub('object.origin', w.menus.origin, items(api, ['object.originToGeometry', 'object.originToCursor', 'object.geometryToOrigin'])),
    sep(),
    ...items(api, ['object.duplicate', 'object.duplicateLinked', 'object.join', 'object.convertToMesh', '-', 'object.rename']),
    sub('object.parentMenu', w.menus.parent, items(api, ['object.parent', 'object.clearParent']), 'studio3d.parent'),
    sub('object.snap', w.menus.snapPie, snapEntries(api), 'studio3d.cursor'),
    sep(),
    ...items(api, ['object.shadeSmooth', 'object.shadeFlat']),
    sub('object.subdivisionMenu', w.menus.subdivision, items(api, ['object.subdivision0', 'object.subdivision1', 'object.subdivision2', 'object.subdivision3']), 'studio3d.subdivision'),
    sep(),
    sub('object.show', w.menus.show, items(api, ['object.hide', 'object.hideUnselected', 'object.reveal']), 'studio3d.visible'),
    opItem(api, 'object.setActiveCamera'),
    sep(),
    opItem(api, 'object.delete', { danger: true }),
  ]
}

export function meshMenu(api: StudioApi): MenuEntry[] {
  const w = api.words
  return [
    ...items(api, ['mesh.extrude', 'mesh.inset', 'mesh.loopCut', 'mesh.subdivide', 'mesh.bevel', 'mesh.bevelVertices', 'mesh.knife', '-', 'mesh.fill']),
    sub('mesh.merge', w.menus.merge, mergeEntries(api), 'studio3d.merge'),
    ...items(api, ['mesh.separate', 'mesh.duplicate', '-']),
    sub('mesh.normals', w.menus.normals, items(api, ['mesh.flip', 'mesh.recalcOutside', 'mesh.recalcInside']), 'studio3d.flip'),
    sub('mesh.uv', w.menus.uv, items(api, ['uv.unwrap', 'uv.smartProject', 'uv.pack', '-', 'mesh.markSeam', 'mesh.clearSeam', '-', 'view.uvEditor']), 'studio3d.uv'),
    sub('mesh.edges', w.menus.edges, items(api, ['mesh.markSharp', 'mesh.clearSharp', 'mesh.markSeam', 'mesh.clearSeam'])),
    ...items(api, ['mesh.smooth', 'object.shadeSmooth', 'object.shadeFlat', '-']),
    sub('mesh.snap', w.menus.snapPie, snapEntries(api), 'studio3d.cursor'),
    sub('mesh.delete', w.menus.delete, deleteMeshEntries(api), 'studio3d.trash'),
  ]
}

export function mergeEntries(api: StudioApi): MenuEntry[] {
  return items(api, ['mesh.mergeCenter', 'mesh.mergeCursor', 'mesh.removeDoubles'])
}

export function deleteMeshEntries(api: StudioApi): MenuEntry[] {
  return items(api, ['mesh.deleteVerts', 'mesh.deleteEdges', 'mesh.deleteFaces', 'mesh.deleteOnlyFaces'])
}

export function deleteObjectEntries(api: StudioApi): MenuEntry[] {
  return [opItem(api, 'object.delete', { danger: true })]
}

/** Right-click in the viewport: what can be done to what is selected, or to the scene. */
export function contextMenu(api: StudioApi, state: StudioState): MenuEntry[] {
  const w = api.words
  if (state.mode === 'edit') {
    return [
      ...items(api, ['mesh.extrude', 'mesh.inset', 'mesh.loopCut', 'mesh.subdivide', 'mesh.bevel', 'mesh.knife', 'mesh.fill', '-']),
      sub('ctx.merge', w.menus.merge, mergeEntries(api), 'studio3d.merge'),
      sub('ctx.select', w.menus.select, items(api, ['select.linked', 'select.more', 'select.less', 'select.invert'])),
      sub('ctx.normals', w.menus.normals, items(api, ['mesh.flip', 'mesh.recalcOutside', 'mesh.recalcInside']), 'studio3d.flip'),
      sub('ctx.uv', w.menus.uv, items(api, ['uv.unwrap', 'uv.smartProject', 'uv.pack', '-', 'mesh.markSeam', 'mesh.clearSeam', 'mesh.markSharp', 'mesh.clearSharp']), 'studio3d.uv'),
      ...items(api, ['mesh.separate', '-', 'mode.object']),
      sub('ctx.delete', w.menus.delete, deleteMeshEntries(api), 'studio3d.trash'),
    ]
  }
  if (!state.selection.ids.length) {
    return [sub('ctx.add', w.menus.add, addMenu(api), 'studio3d.add'), sep(), ...items(api, ['view.frameAll', 'object.reveal', 'snap.cursorToOrigin'])]
  }
  return [
    ...items(api, ['mode.edit', 'object.convertToMesh', '-', 'object.duplicate', 'object.rename', '-', 'object.shadeSmooth', 'object.shadeFlat']),
    sub('ctx.origin', w.menus.origin, items(api, ['object.originToGeometry', 'object.originToCursor', 'object.geometryToOrigin'])),
    sub('ctx.apply', w.menus.apply, applyEntries(api)),
    sub('ctx.parent', w.menus.parent, items(api, ['object.parent', 'object.clearParent']), 'studio3d.parent'),
    sep(),
    ...items(api, ['view.frameSelected', 'snap.cursorToSelected', 'object.hide', '-']),
    opItem(api, 'object.delete', { danger: true }),
  ]
}

export function menuFor(api: StudioApi, menu: 'add' | 'objectDelete' | 'meshDelete' | 'merge' | 'similar' | 'apply' | 'context'): MenuEntry[] {
  if (menu === 'add') return addMenu(api)
  if (menu === 'objectDelete') return deleteObjectEntries(api)
  if (menu === 'meshDelete') return deleteMeshEntries(api)
  if (menu === 'merge') return mergeEntries(api)
  if (menu === 'similar') return items(api, SIMILAR_KINDS[api.store.getState().edit?.selectMode ?? 'vert'].map((kind) => `select.similar.${kind}`))
  if (menu === 'apply') return applyEntries(api)
  return contextMenu(api, api.store.getState())
}
