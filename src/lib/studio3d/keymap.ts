import type { Mode } from './editor'

/**
 * The 3D Studio's keys.
 *
 * Keys are read by where they are, not by what they print (`event.code`), the
 * way 3D tools do it: G is the key in G's place on any layout, and the numpad
 * keeps its own names. Ctrl and ⌘ are the same modifier.
 *
 * The keys are Blender's (owner, 2026-11-21: "gli stessi shortcut di
 * blender"), for every command the Studio has — G, R and S to move, rotate
 * and scale, Tab for Edit mode, E to extrude, the numpad for views, the pies
 * on Z, ` , . Shift+S and Ctrl+Tab, Shift+R to repeat — because a keymap that
 * differs from the one in the person's fingers costs them every time.
 */

export interface Binding {
  combo: string
  operator: string
  /** Only in this mode; both when absent. */
  mode?: Mode
}

/** The key's name from where it sits on the keyboard. */
export function keyName(event: { code: string; key: string }): string {
  const code = event.code || ''
  if (/^Key[A-Z]$/.test(code)) return code.slice(3)
  if (/^Digit[0-9]$/.test(code)) return code.slice(5)
  if (/^Numpad[0-9]$/.test(code)) return code
  const named: Record<string, string> = {
    NumpadDecimal: 'NumpadPeriod',
    NumpadAdd: 'NumpadPlus',
    NumpadSubtract: 'NumpadMinus',
    NumpadMultiply: 'NumpadAsterisk',
    NumpadDivide: 'NumpadSlash',
    NumpadEnter: 'Enter',
    Backquote: '`',
    IntlBackslash: '`',
    Period: '.',
    Comma: ',',
    Equal: '=',
    Minus: '-',
    Slash: '/',
    Space: 'Space',
  }
  if (named[code]) return named[code]
  if (/^F[0-9]{1,2}$/.test(code) || ['Delete', 'Backspace', 'Tab', 'Home', 'End', 'Escape', 'Enter', 'PageUp', 'PageDown'].includes(code)) return code
  const key = event.key
  return key.length === 1 ? key.toUpperCase() : key
}

export function comboOf(event: { code: string; key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; shiftKey: boolean }): string {
  const parts: string[] = []
  if (event.ctrlKey || event.metaKey) parts.push('ctrl')
  if (event.altKey) parts.push('alt')
  if (event.shiftKey) parts.push('shift')
  parts.push(keyName(event))
  return parts.join('+')
}

export const KEYMAP: Binding[] = [
  // anywhere
  { combo: 'ctrl+Z', operator: 'edit.undo' },
  { combo: 'ctrl+shift+Z', operator: 'edit.redo' },
  { combo: 'ctrl+Y', operator: 'edit.redo' },
  { combo: 'ctrl+S', operator: 'file.save' },
  { combo: 'F3', operator: 'edit.search' },
  { combo: 'F9', operator: 'edit.lastOp' },
  { combo: 'shift+R', operator: 'edit.repeatLast' },
  { combo: 'Tab', operator: 'mode.toggle' },
  { combo: 'A', operator: 'select.all' },
  { combo: 'alt+A', operator: 'select.none' },
  { combo: 'ctrl+I', operator: 'select.invert' },
  { combo: 'B', operator: 'select.box' },
  { combo: 'G', operator: 'transform.translate' },
  { combo: 'R', operator: 'transform.rotate' },
  { combo: 'S', operator: 'transform.scale' },
  { combo: 'Z', operator: 'view.shadingPie' },
  { combo: 'shift+Z', operator: 'view.toggleWireframe' },
  { combo: 'alt+Z', operator: 'view.xray' },
  { combo: '`', operator: 'view.pie' },
  { combo: 'Numpad1', operator: 'view.front' },
  { combo: 'ctrl+Numpad1', operator: 'view.back' },
  { combo: 'Numpad3', operator: 'view.right' },
  { combo: 'ctrl+Numpad3', operator: 'view.left' },
  { combo: 'Numpad7', operator: 'view.top' },
  { combo: 'ctrl+Numpad7', operator: 'view.bottom' },
  { combo: 'Numpad9', operator: 'view.opposite' },
  { combo: 'Numpad5', operator: 'view.projection' },
  { combo: 'Numpad0', operator: 'view.camera' },
  { combo: 'ctrl+alt+Numpad0', operator: 'view.cameraToView' },
  { combo: 'ctrl+Numpad0', operator: 'object.setActiveCamera', mode: 'object' },
  { combo: 'Numpad2', operator: 'view.orbitDown' },
  { combo: 'Numpad8', operator: 'view.orbitUp' },
  { combo: 'Numpad4', operator: 'view.orbitLeft' },
  { combo: 'Numpad6', operator: 'view.orbitRight' },
  { combo: 'NumpadPlus', operator: 'view.zoomIn' },
  { combo: 'NumpadMinus', operator: 'view.zoomOut' },
  { combo: 'NumpadPeriod', operator: 'view.frameSelected' },
  { combo: 'Home', operator: 'view.frameAll' },
  { combo: 'shift+C', operator: 'view.reset' },
  { combo: 'N', operator: 'view.sidebar' },
  { combo: 'T', operator: 'view.toolbar' },
  { combo: 'ctrl+Space', operator: 'view.maximize' },
  { combo: 'shift+A', operator: 'add.menu' },
  { combo: 'shift+S', operator: 'snap.pie' },
  { combo: '.', operator: 'pivot.pie' },
  { combo: ',', operator: 'orientation.pie' },
  { combo: 'O', operator: 'view.proportional' },
  { combo: 'ctrl+0', operator: 'object.subdivision0' },
  { combo: 'ctrl+1', operator: 'object.subdivision1' },
  { combo: 'ctrl+2', operator: 'object.subdivision2' },
  { combo: 'ctrl+3', operator: 'object.subdivision3' },
  // Object mode
  { combo: 'F', operator: 'view.frameSelected', mode: 'object' },
  { combo: 'F2', operator: 'object.rename', mode: 'object' },
  { combo: 'shift+D', operator: 'object.duplicate', mode: 'object' },
  { combo: 'alt+D', operator: 'object.duplicateLinked', mode: 'object' },
  { combo: 'X', operator: 'object.deleteMenu', mode: 'object' },
  { combo: 'Delete', operator: 'object.delete', mode: 'object' },
  { combo: 'H', operator: 'object.hide', mode: 'object' },
  { combo: 'shift+H', operator: 'object.hideUnselected', mode: 'object' },
  { combo: 'alt+H', operator: 'object.reveal', mode: 'object' },
  { combo: 'ctrl+P', operator: 'object.parent', mode: 'object' },
  { combo: 'alt+P', operator: 'object.clearParent', mode: 'object' },
  { combo: 'ctrl+J', operator: 'object.join', mode: 'object' },
  { combo: 'ctrl+A', operator: 'object.applyMenu', mode: 'object' },
  { combo: 'alt+G', operator: 'object.clearLocation', mode: 'object' },
  { combo: 'alt+R', operator: 'object.clearRotation', mode: 'object' },
  { combo: 'alt+S', operator: 'object.clearScale', mode: 'object' },
  // Edit mode
  { combo: '1', operator: 'mode.vert', mode: 'edit' },
  { combo: '2', operator: 'mode.edge', mode: 'edit' },
  { combo: '3', operator: 'mode.face', mode: 'edit' },
  { combo: 'ctrl+Tab', operator: 'mode.selectPie', mode: 'edit' },
  { combo: 'E', operator: 'mesh.extrude', mode: 'edit' },
  { combo: 'I', operator: 'mesh.inset', mode: 'edit' },
  { combo: 'ctrl+R', operator: 'mesh.loopCut', mode: 'edit' },
  { combo: 'ctrl+B', operator: 'mesh.bevel', mode: 'edit' },
  { combo: 'ctrl+shift+B', operator: 'mesh.bevelVertices', mode: 'edit' },
  { combo: 'K', operator: 'mesh.knife', mode: 'edit' },
  { combo: 'C', operator: 'select.circle', mode: 'edit' },
  { combo: 'shift+G', operator: 'select.similar', mode: 'edit' },
  { combo: 'H', operator: 'mesh.hide', mode: 'edit' },
  { combo: 'shift+H', operator: 'mesh.hideUnselected', mode: 'edit' },
  { combo: 'alt+H', operator: 'mesh.reveal', mode: 'edit' },
  { combo: 'F', operator: 'mesh.fill', mode: 'edit' },
  { combo: 'M', operator: 'mesh.mergeMenu', mode: 'edit' },
  { combo: 'X', operator: 'mesh.deleteMenu', mode: 'edit' },
  { combo: 'Delete', operator: 'mesh.deleteMenu', mode: 'edit' },
  { combo: 'shift+D', operator: 'mesh.duplicate', mode: 'edit' },
  { combo: 'P', operator: 'mesh.separate', mode: 'edit' },
  { combo: 'shift+N', operator: 'mesh.recalcOutside', mode: 'edit' },
  { combo: 'ctrl+shift+N', operator: 'mesh.recalcInside', mode: 'edit' },
  { combo: 'alt+N', operator: 'mesh.flip', mode: 'edit' },
  { combo: 'ctrl+L', operator: 'select.linked', mode: 'edit' },
  { combo: 'L', operator: 'select.linkedPick', mode: 'edit' },
  { combo: 'ctrl+NumpadPlus', operator: 'select.more', mode: 'edit' },
  { combo: 'ctrl+NumpadMinus', operator: 'select.less', mode: 'edit' },
]

export function resolveKey(combo: string, mode: Mode, keymap: readonly Binding[] = KEYMAP): Binding | undefined {
  return keymap.find((binding) => binding.combo === combo && binding.mode === mode) ?? keymap.find((binding) => binding.combo === combo && !binding.mode)
}

/** The first key bound to an operator (in this mode first), for menus and tooltips. */
export function shortcutOf(operator: string, mode?: Mode, keymap: readonly Binding[] = KEYMAP): string | undefined {
  const binding = (mode ? keymap.find((b) => b.operator === operator && b.mode === mode) : undefined) ?? keymap.find((b) => b.operator === operator && (!b.mode || !mode || b.mode === mode))
  return binding?.combo
}

/** A combo as a person reads it: Ctrl + Shift + Z (⌘ ⇧ Z on a Mac). */
export function displayCombo(combo: string, mac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform ?? '')): string {
  return combo
    .split('+')
    .map((part) => {
      if (part === 'ctrl') return mac ? '⌘' : 'Ctrl'
      if (part === 'alt') return mac ? '⌥' : 'Alt'
      if (part === 'shift') return mac ? '⇧' : 'Shift'
      if (part.startsWith('Numpad')) return `Num ${part.slice(6).replace('Period', '.').replace('Plus', '+').replace('Minus', '−')}`
      return part
    })
    .join(mac ? ' ' : '+')
}

/** No two bindings may claim the same key in the same mode. */
export function conflicts(keymap: readonly Binding[] = KEYMAP): string[] {
  const seen = new Map<string, string>()
  const out: string[] = []
  for (const binding of keymap) {
    const modes = binding.mode ? [binding.mode] : (['object', 'edit'] as const)
    for (const mode of modes) {
      const own = keymap.find((b) => b.combo === binding.combo && b.mode === mode)
      // a mode's own binding takes over the shared one; only two of the same kind clash
      const key = `${mode}:${binding.combo}:${binding.mode ? 'own' : own ? 'shadowed' : 'shared'}`
      if (key.endsWith('shadowed')) continue
      const existing = seen.get(key)
      if (existing && existing !== binding.operator) out.push(`${binding.combo} in ${mode}: ${existing} / ${binding.operator}`)
      seen.set(key, binding.operator)
    }
  }
  return out
}
