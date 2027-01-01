import { onCatalog } from '@/lib/i18n'
import { creativeCommands, type CreativeCommand } from '../../shell/commandGate'
import { creativeStatusSlots } from '../../shell/statusBar'
import { creativePanels } from '../../shell/panelRegistry'
import { registerModePresets } from '../../shell/workspaces'
import { divergenceFor, registerDivergence } from '../../tools/divergence'
import { creativeShortcuts, type ShortcutBinding } from '../../tools/shortcuts'
import { extendCreativeCatalogue } from '../../tools/terminology'
import { creativeTools, installSharedTools, type CreativeTool } from '../../tools/toolRegistry'
import { forgeEn, forgeIt } from './i18n/messages'
import { registerForgeIcons } from './icons'
import { registerForgeExports } from './io/exportFormats'
import { pictureIntake } from '../../interop/pictureIntake'
import { registerProductProvider } from './interop/productProvider'
import { registerForgeRenderProvider } from './interop/renderProvider'
import { takePicture } from './interop/takePicture'
import { FORGE_DOCUMENT_KIND, FORGE_MODE_ID } from './model/types'
import { FORGE_WORKSPACES } from './workspaces'

/**
 * Everything Forge adds to the Creative Core's registries, installed once,
 * from inside the Forge chunk — the same arrangement as Trace's `install.ts`,
 * and for the same reason: the Core owns the registries and names no
 * environment, so Forge fills them when it loads.
 *
 * 28.0 registered the owner's interface — tools, keys, panels, workspaces.
 * 28.1 adds the commands of a real document: the Image, Layer and View menus
 * and their keys, which a reader of any raster editor already knows (Ctrl+J
 * duplicates, Ctrl+E merges down, Ctrl+Alt+I is Image size).
 */

/** The raster tools, in the order of the design's quick-tools column. */
export const FORGE_TOOL_NAMES = ['marquee', 'lasso', 'wand', 'crop', 'pen', 'brush', 'pencil', 'mixer', 'eraser', 'blur', 'sharpen', 'smudge', 'dodge', 'burn', 'sponge', 'heal', 'clone', 'gradient', 'bucket'] as const
export type ForgeToolName = (typeof FORGE_TOOL_NAMES)[number]

/** The shape tools (28.11), each drawing the shared geometry's live shape of that kind as a shape layer. */
export const FORGE_SHAPE_TOOLS = ['rect', 'ellipse', 'polygon', 'star', 'line'] as const
export type ForgeShapeTool = (typeof FORGE_SHAPE_TOOLS)[number]

const toolId = (name: ForgeToolName | ForgeShapeTool) => `forge.${name}`

/**
 * The keys, as raster editors bind them — except Eraser. `E` is the suite's
 * Transform (25.3 reserves it in every environment), so Eraser takes Shift+E
 * rather than quietly breaking the one rule that makes a key mean the same
 * thing in all four.
 */
const FORGE_KEYS: Readonly<Record<ForgeToolName, string>> = {
  marquee: 'm',
  lasso: 'l',
  wand: 'w',
  crop: 'c',
  pen: 'p',
  brush: 'b',
  pencil: 'n',
  mixer: 'shift+b',
  eraser: 'shift+e',
  blur: 'r',
  sharpen: 'shift+r',
  smudge: 'shift+s',
  dodge: 'o',
  burn: 'shift+o',
  sponge: 'alt+o',
  heal: 'j',
  clone: 's',
  gradient: 'g',
  bucket: 'shift+g',
}

const INTERACTION: Readonly<Record<ForgeToolName, CreativeTool['interaction']>> = {
  marquee: { drag: 'select a rectangle of pixels', modifierDrag: 'shift adds, alt subtracts, shift+alt intersects' },
  lasso: { drag: 'select the region drawn', modifierDrag: 'shift adds, alt subtracts, shift+alt intersects' },
  wand: { click: 'select contiguous pixels within the tolerance', modifierDrag: 'shift adds, alt subtracts' },
  crop: { drag: 'drag out the new canvas', doubleClick: 'commit the crop' },
  pen: { click: 'add an anchor to the vector mask’s path, or take hold of one', drag: 'pull the new anchor’s handles out, or carry what is held', modifierDrag: 'alt-click an anchor deletes it' },
  brush: { drag: 'paint along the stroke', modifierDrag: 'alt samples a colour; shift draws a straight line from the last point' },
  eraser: { drag: 'erase along the stroke' },
  pencil: { drag: 'draw along the stroke with a hard edge', modifierDrag: 'alt samples a colour' },
  mixer: { drag: 'paint with a reservoir that picks up what it crosses', modifierDrag: 'alt samples a colour' },
  blur: { drag: 'soften what is under the stroke' },
  sharpen: { drag: 'sharpen what is under the stroke' },
  smudge: { drag: 'smear what is under the stroke along it' },
  dodge: { drag: 'lighten what is under the stroke' },
  burn: { drag: 'darken what is under the stroke' },
  sponge: { drag: 'saturate or desaturate what is under the stroke' },
  bucket: { click: 'fill the pixels like the one clicked, within the tolerance' },
  heal: { drag: 'repair along the stroke from the sampled area', modifierDrag: 'alt sets the source' },
  clone: { drag: 'copy from the source along the stroke', modifierDrag: 'alt sets the source' },
  gradient: { drag: 'fill with a gradient from the start point to the end point' },
}

const SHAPE_INTERACTION: Readonly<Record<ForgeShapeTool, string>> = {
  rect: 'drag for a rectangle; shift for a square, alt from the centre',
  ellipse: 'drag for an ellipse; shift for a circle, alt from the centre',
  polygon: 'drag from the centre for a regular polygon',
  star: 'drag from the centre for a star',
  line: 'drag for a straight line; shift for 45° steps',
}

const toolOf = (name: ForgeToolName | ForgeShapeTool, interaction: CreativeTool['interaction']): Omit<CreativeTool, 'implementedBy'> => ({
  id: toolId(name),
  kind: 'tool',
  iconId: `forge.tool.${name}`,
  labelKey: `forge.tool.${name}`,
  hintKey: `forge.toolHint.${name}`,
  interaction,
})

export const FORGE_TOOLS: readonly Omit<CreativeTool, 'implementedBy'>[] = [
  ...FORGE_TOOL_NAMES.map((name) => toolOf(name, INTERACTION[name])),
  ...FORGE_SHAPE_TOOLS.map((name) => toolOf(name, { click: 'place a shape of the default size', drag: SHAPE_INTERACTION[name] })),
]

/** The rail: the shared tools around Forge's own, in the order the design draws them. */
export const FORGE_TOOL_IDS: readonly string[] = [
  'select',
  toolId('marquee'),
  toolId('lasso'),
  toolId('wand'),
  toolId('crop'),
  toolId('pen'),
  // the shared Transform (25.3), which in Forge is Free transform (28.2)
  'transform',
  toolId('brush'),
  toolId('pencil'),
  toolId('mixer'),
  toolId('eraser'),
  toolId('blur'),
  toolId('sharpen'),
  toolId('smudge'),
  toolId('dodge'),
  toolId('burn'),
  toolId('sponge'),
  toolId('heal'),
  toolId('clone'),
  toolId('gradient'),
  toolId('bucket'),
  'text',
  ...FORGE_SHAPE_TOOLS.map(toolId),
  'eyedropper',
  'hand',
  'zoom',
]

/** The design's rail groups selection tools under one button, and the retouching ones. */
export const FORGE_TOOL_FAMILIES: readonly (readonly string[])[] = [
  [toolId('marquee'), toolId('lasso'), toolId('wand')],
  [toolId('brush'), toolId('pencil'), toolId('mixer')],
  [toolId('blur'), toolId('sharpen'), toolId('smudge')],
  [toolId('dodge'), toolId('burn'), toolId('sponge')],
  [toolId('heal'), toolId('clone')],
  [toolId('gradient'), toolId('bucket')],
  FORGE_SHAPE_TOOLS.map(toolId),
]

export const FORGE_PANELS = ['curves', 'develop', 'brush', 'dynamics', 'brushes', 'filters', 'document', 'retouch', 'styles', 'comps', 'proof', 'photos'] as const
export type ForgePanelName = (typeof FORGE_PANELS)[number]
export const forgePanelId = (name: ForgePanelName) => `forge.${name}`

const PANEL_SIZE: Readonly<Record<ForgePanelName, { home: 'left' | 'right'; defaultSize: number; minSize: number }>> = {
  curves: { home: 'right', defaultSize: 330, minSize: 260 },
  develop: { home: 'right', defaultSize: 330, minSize: 260 },
  brush: { home: 'right', defaultSize: 330, minSize: 260 },
  dynamics: { home: 'right', defaultSize: 330, minSize: 260 },
  brushes: { home: 'left', defaultSize: 230, minSize: 200 },
  filters: { home: 'right', defaultSize: 330, minSize: 260 },
  document: { home: 'right', defaultSize: 330, minSize: 260 },
  retouch: { home: 'right', defaultSize: 330, minSize: 260 },
  styles: { home: 'right', defaultSize: 330, minSize: 260 },
  comps: { home: 'right', defaultSize: 330, minSize: 260 },
  proof: { home: 'right', defaultSize: 330, minSize: 260 },
  // the project's photographs, beside the image (Photo develop's left dock)
  photos: { home: 'left', defaultSize: 280, minSize: 220 },
}

const cmd = (id: string, labelKey: string, mutates: boolean): CreativeCommand => ({ id, labelKey, mutates, modeId: FORGE_MODE_ID })

/** The commands of an open image (28.1): what its menus and keys run. */
export const FORGE_COMMANDS: readonly CreativeCommand[] = [
  cmd('forge.newImage', 'forge.doc.newImage', true),
  cmd('forge.open', 'forge.import.open', true),
  cmd('forge.place', 'forge.import.place', true),
  // the library is written to, so a viewer may not (28.14)
  cmd('forge.publish', 'forge.interop.publish.menu', true),
  cmd('forge.canvasSize', 'forge.canvasSize.title', true),
  cmd('forge.imageSize', 'forge.imageSize.title', true),
  cmd('forge.depth16', 'forge.document.to16', true),
  cmd('forge.depth8', 'forge.document.to8', true),
  cmd('forge.flatten', 'forge.document.flatten', true),
  cmd('forge.layer.new', 'forge.layers.newLayer', true),
  cmd('forge.layer.group', 'forge.layers.group', true),
  cmd('forge.layer.ungroup', 'forge.layers.ungroup', true),
  cmd('forge.layer.newGroup', 'forge.layers.newGroup', true),
  cmd('forge.layer.duplicate', 'forge.layers.duplicate', true),
  cmd('forge.layer.delete', 'forge.layers.delete', true),
  cmd('forge.layer.mergeDown', 'forge.layers.mergeDown', true),
  cmd('forge.layer.clip', 'forge.layers.clip', true),
  cmd('forge.layer.addMask', 'forge.layers.addMask', true),
  // 28.4 — which of a layer and its mask the tools edit is view state; quick mask is too
  cmd('forge.target.toggle', 'forge.masks.chip.target', false),
  cmd('forge.quickMask', 'forge.masks.quick.on', false),
  cmd('forge.layer.up', 'forge.history.reorder', true),
  cmd('forge.layer.down', 'forge.history.reorder', true),
  cmd('forge.view.actual', 'forge.menu.actual', false),
  cmd('forge.view.rotateLeft', 'forge.menu.rotateLeft', false),
  cmd('forge.view.rotateRight', 'forge.menu.rotateRight', false),
  cmd('forge.view.resetRotation', 'forge.menu.resetRotation', false),
  cmd('forge.view.flip', 'forge.menu.flip', false),
  cmd('forge.view.grid', 'forge.menu.grid', false),
  // 28.2 — selecting changes the document's selection, an undoable step
  cmd('forge.select.all', 'forge.selectMenu.all', true),
  cmd('forge.select.none', 'forge.selectMenu.deselect', true),
  cmd('forge.select.reselect', 'forge.selectMenu.reselect', true),
  cmd('forge.select.inverse', 'forge.selectMenu.inverse', true),
  cmd('forge.select.feather', 'forge.selectMenu.feather', true),
  cmd('forge.select.expand', 'forge.selectMenu.expand', true),
  cmd('forge.select.contract', 'forge.selectMenu.contract', true),
  cmd('forge.select.smooth', 'forge.selectMenu.smooth', true),
  cmd('forge.select.border', 'forge.selectMenu.border', true),
  cmd('forge.select.grow', 'forge.selectMenu.grow', true),
  cmd('forge.select.similar', 'forge.selectMenu.similar', true),
  cmd('forge.select.colorRange', 'forge.selectMenu.colorRange', true),
  cmd('forge.select.transparency', 'forge.selectMenu.transparency', true),
  cmd('forge.select.save', 'forge.selectMenu.save', true),
  cmd('forge.select.transform', 'forge.selectMenu.transform', true),
  cmd('forge.select.crop', 'forge.selectMenu.crop', true),
  cmd('forge.edit.cut', 'forge.editMenu.cut', true),
  cmd('forge.edit.copy', 'forge.editMenu.copy', false),
  cmd('forge.edit.paste', 'forge.editMenu.paste', true),
  cmd('forge.edit.fill', 'forge.editMenu.fill', true),
  cmd('forge.edit.clear', 'forge.editMenu.clear', true),
  cmd('forge.edit.layerViaCut', 'forge.editMenu.layerViaCut', true),
  // 28.5 — the brush from the keyboard: tool state, not the document
  // the painting colours (the rail's colour well): X swaps them, D puts black and white back
  cmd('forge.colors.swap', 'forge.fields.swapColors', false),
  cmd('forge.colors.reset', 'forge.fields.resetColors', false),
  cmd('forge.brush.smaller', 'forge.paint.smaller', false),
  cmd('forge.brush.larger', 'forge.paint.larger', false),
  cmd('forge.brush.softer', 'forge.paint.softer', false),
  cmd('forge.brush.harder', 'forge.paint.harder', false),
  // 28.7 — each opens a dialogue; what it writes is one undoable step
  cmd('forge.edit.contentAwareFill', 'forge.retouch.menuFill', true),
  cmd('forge.layer.frequency', 'forge.retouch.menuFrequency', true),
]

const key = (combo: string, commandId: string, labelKey: string, alias = false): ShortcutBinding => ({ combo, commandId, scope: 'mode', modeId: FORGE_MODE_ID, labelKey, ...(alias ? { alias } : {}) })

/**
 * The keys of the reference raster editors, where a browser lets a page have
 * them. Ctrl+N and Ctrl+Shift+N are the browser's own windows and cannot be
 * had, so a new image and a new layer take Alt as well, as Trace's new
 * drawing does.
 */
export const FORGE_SHORTCUTS: readonly ShortcutBinding[] = [
  key('mod+alt+n', 'forge.newImage', 'forge.doc.newImage'),
  // Ctrl+O is the browser's own file dialogue for a page
  key('mod+alt+o', 'forge.open', 'forge.import.open'),
  key('mod+shift+p', 'forge.place', 'forge.import.place'),
  key('mod+alt+c', 'forge.canvasSize', 'forge.canvasSize.title'),
  key('mod+alt+i', 'forge.imageSize', 'forge.imageSize.title'),
  key('mod+alt+shift+n', 'forge.layer.new', 'forge.layers.newLayer'),
  // the reference editors' keys for the painting colours
  key('x', 'forge.colors.swap', 'forge.fields.swapColors'),
  key('d', 'forge.colors.reset', 'forge.fields.resetColors'),
  key('mod+j', 'forge.layer.duplicate', 'forge.layers.duplicate'),
  key('mod+g', 'forge.layer.group', 'forge.layers.group'),
  key('mod+shift+g', 'forge.layer.ungroup', 'forge.layers.ungroup'),
  key('mod+e', 'forge.layer.mergeDown', 'forge.layers.mergeDown'),
  key('mod+alt+g', 'forge.layer.clip', 'forge.layers.clip'),
  // 28.4. Ctrl+\ swaps between a layer and its mask, the reference editors' key for it; Q is quick mask
  key('mod+\\', 'forge.target.toggle', 'forge.masks.chip.target'),
  key('q', 'forge.quickMask', 'forge.masks.quick.on'),
  key('mod+]', 'forge.layer.up', 'forge.history.reorder'),
  key('mod+[', 'forge.layer.down', 'forge.history.reorder'),
  key('mod+1', 'forge.view.actual', 'forge.menu.actual'),
  key('shift+h', 'forge.view.resetRotation', 'forge.menu.resetRotation'),
  // 28.2. Ctrl+Shift+I is the browser's own developer tools: Inverse takes the
  // reference editors' other key, Shift+F7, and Feather Shift+F6 beside it
  key('mod+a', 'forge.select.all', 'forge.selectMenu.all'),
  key('mod+d', 'forge.select.none', 'forge.selectMenu.deselect'),
  key('mod+shift+d', 'forge.select.reselect', 'forge.selectMenu.reselect'),
  key('shift+f7', 'forge.select.inverse', 'forge.selectMenu.inverse'),
  key('shift+f6', 'forge.select.feather', 'forge.selectMenu.feather'),
  key('mod+x', 'forge.edit.cut', 'forge.editMenu.cut'),
  key('mod+c', 'forge.edit.copy', 'forge.editMenu.copy'),
  key('mod+v', 'forge.edit.paste', 'forge.editMenu.paste'),
  key('alt+backspace', 'forge.edit.fill', 'forge.editMenu.fill'),
  key('mod+shift+j', 'forge.edit.layerViaCut', 'forge.editMenu.layerViaCut'),
  // 28.5. A combo is read from the key the layout produces: Shift+[ is `{` on a
  // US keyboard, and an Italian one types the brackets with AltGr (Ctrl+Alt)
  key('[', 'forge.brush.smaller', 'forge.paint.smaller'),
  key(']', 'forge.brush.larger', 'forge.paint.larger'),
  key('shift+{', 'forge.brush.softer', 'forge.paint.softer'),
  key('shift+}', 'forge.brush.harder', 'forge.paint.harder'),
  key('mod+alt+[', 'forge.brush.smaller', 'forge.paint.smaller', true),
  key('mod+alt+]', 'forge.brush.larger', 'forge.paint.larger', true),
  key('mod+alt+shift+{', 'forge.brush.softer', 'forge.paint.softer', true),
  key('mod+alt+shift+}', 'forge.brush.harder', 'forge.paint.harder', true),
]

let installed = false

export function installForge(): void {
  if (installed) return
  installed = true

  registerForgeIcons()
  registerForgeExports()
  // how another environment shows a Forge picture, through the registry and never by import (28.14, 25.6)
  registerForgeRenderProvider()
  registerProductProvider()
  pictureIntake.register(FORGE_DOCUMENT_KIND, takePicture)
  onCatalog('en', (c) => extendCreativeCatalogue(c, 'forge', forgeEn))
  onCatalog('it', (c) => extendCreativeCatalogue(c, 'forge', forgeIt))

  // its own workspaces, replacing the Core's default six for this environment
  // drawn as the frames' "Workspace switcher": the mark and the name in Forge's colour, one tab per workspace
  registerModePresets(FORGE_MODE_ID, FORGE_WORKSPACES, { brandMark: 'var(--lattice-brand-forge)', brandInk: 'var(--lattice-brand-forge-ink)' })

  for (const name of FORGE_PANELS) {
    const id = forgePanelId(name)
    if (creativePanels.get(id)) continue
    creativePanels.register({
      id,
      scope: 'mode',
      modeId: FORGE_MODE_ID,
      labelKey: `forge.panel.${name}`,
      iconId: `forge.panel.${name}`,
      ...PANEL_SIZE[name],
    })
  }

  // the tools are commands too: a key picks them through the gate
  for (const tool of FORGE_TOOLS) {
    if (creativeCommands.get(tool.id)) continue
    const command: CreativeCommand = { id: tool.id, labelKey: tool.labelKey, mutates: false, modeId: FORGE_MODE_ID }
    creativeCommands.register(command)
  }
  for (const command of FORGE_COMMANDS) if (!creativeCommands.get(command.id)) creativeCommands.register(command)
  for (const name of FORGE_TOOL_NAMES) {
    creativeShortcuts.register({ combo: FORGE_KEYS[name], commandId: toolId(name), scope: 'mode', modeId: FORGE_MODE_ID, labelKey: `forge.tool.${name}` })
  }
  // a shape, by the reference editors' key; the rest of the family from the rail
  if (!creativeStatusSlots.all().some((slot) => slot.id === 'forge.collaboration')) {
    creativeStatusSlots.register({
      id: 'forge.collaboration',
      scope: 'mode',
      modeId: FORGE_MODE_ID,
      labelKey: 'forge.status.collaboration',
      order: 110,
      // whether anybody gets this is not what goes first as the bar narrows
      dropPriority: 0,
      render: (st) => (typeof st.mode.collab === 'string' ? st.mode.collab : null),
      severity: (st) => (st.mode.collabSeverity === 'error' ? 'error' : st.mode.collabSeverity === 'warning' ? 'warning' : 'none'),
    })
  }
  creativeShortcuts.register({ combo: 'u', commandId: toolId('rect'), scope: 'mode', modeId: FORGE_MODE_ID, labelKey: 'forge.tool.rect' })
  creativeShortcuts.register({ combo: 'shift+u', commandId: toolId('ellipse'), scope: 'mode', modeId: FORGE_MODE_ID, labelKey: 'forge.tool.ellipse' })
  for (const binding of FORGE_SHORTCUTS) creativeShortcuts.register(binding)

  // the shared tools Forge claims must exist first; installing them is idempotent
  installSharedTools()
  for (const tool of FORGE_TOOLS) if (!creativeTools.get(tool.id)) creativeTools.register(tool)
  creativeTools.claim(FORGE_MODE_ID, FORGE_TOOL_IDS)
  creativeTools.setFamilies(FORGE_MODE_ID, FORGE_TOOL_FAMILIES)

  // the shared Select tool, in a raster document (25.3's register says where and why)
  if (!divergenceFor('select', FORGE_MODE_ID)) {
    registerDivergence({
      toolId: 'select',
      modeId: FORGE_MODE_ID,
      behaviour: 'dragging moves the active layer’s pixels by whole pixels (and, with auto-select, picks the topmost layer with a pixel under the pointer); selecting a region of pixels is the marquee, lasso and wand',
      reason: 'a raster layer has no objects inside it to select: its content is pixels, so the selection that matters is a region of them, which is a mask the selection tools draw rather than a set of objects a click picks',
    })
  }
}

/** Test-only: let a suite that reset the Core registries install again. */
export function resetForgeInstall(): void {
  installed = false
}
