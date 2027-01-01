/**
 * Shortcuts for the creative suite (25.3).
 *
 * Three things live here: the **reserved key map** for shared tools, the
 * **rule** for mode-specific keys, and **conflict detection at registration**.
 *
 * The third is the one with teeth. A shortcut map assembled by four
 * environments registering into it is a map where the fourth environment
 * silently steals `V` from the first, on a machine nobody tested, in a
 * language nobody read. So a conflicting registration throws — at startup,
 * naming both claimants — rather than letting the last one win.
 *
 * ## The rule for mode-specific keys
 *
 * Single unmodified letters are the scarce resource, and the shared tools have
 * first claim on them: the twelve in `RESERVED` cannot be taken by an
 * environment, in any environment. Everything else an environment wants is
 * either a modified key or one of the letters no shared tool holds. This is
 * checked, not asked for.
 */

export type ShortcutScope = 'shared' | 'mode'

export interface ShortcutBinding {
  /** Canonical key string: modifiers in a fixed order, then the key. */
  combo: string
  /** What it invokes — a tool id, or a command id. */
  commandId: string
  scope: ShortcutScope
  /** For a mode-scoped binding, which environment claims it. */
  modeId?: string
  /** i18n key for the shortcut reference. */
  labelKey: string
  /**
   * Another key for a command that already has one, left out of the reference
   * (26.15): `Ctrl++` is `Ctrl+=` on one keyboard and `Ctrl+Shift+=` on another.
   */
  alias?: boolean
  /**
   * A mode binding that takes a key the suite shares, in that mode only (owner,
   * 2026-11-21: Trace's keys are Illustrator's, and Illustrator's Ctrl+2 locks
   * where the suite's zooms to the selection). Said, never silent: without it
   * the clash still throws. The shared binding keeps working in every other mode.
   */
  overrides?: boolean
}

/**
 * The reserved single letters. These are the industry keys for the shared
 * twelve; a person arriving from another vector tool should not have to learn
 * that `V` means something else here, and a person moving between Lattice
 * environments should not have to learn it twice.
 */
export const RESERVED: Readonly<Record<string, string>> = {
  v: 'select',
  h: 'hand',
  z: 'zoom',
  i: 'eyedropper',
  t: 'text',
  e: 'transform',
}

/** Canonical form: `mod` for ctrl/cmd, then alt, then shift, then the key. */
export function normalizeCombo(input: {
  key: string
  mod?: boolean
  alt?: boolean
  shift?: boolean
}): string {
  const parts: string[] = []
  if (input.mod) parts.push('mod')
  if (input.alt) parts.push('alt')
  if (input.shift) parts.push('shift')
  parts.push(input.key.length === 1 ? input.key.toLowerCase() : input.key)
  return parts.join('+')
}

/** The combo for a keyboard event, using the platform modifier. */
export function comboFromEvent(e: {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}): string {
  return normalizeCombo({
    key: e.key,
    mod: e.ctrlKey || e.metaKey,
    alt: e.altKey,
    shift: e.shiftKey,
  })
}

export class ShortcutConflict extends Error {
  constructor(
    readonly combo: string,
    readonly existing: ShortcutBinding,
    readonly incoming: ShortcutBinding,
  ) {
    super(
      `shortcut ${combo} is claimed by ${existing.commandId}` +
        `${existing.modeId ? ` (${existing.modeId})` : ''} and by ${incoming.commandId}` +
        `${incoming.modeId ? ` (${incoming.modeId})` : ''}`,
    )
    this.name = 'ShortcutConflict'
  }
}

class ShortcutRegistry {
  /** `combo` -> binding, for shared bindings (global across environments). */
  private readonly shared = new Map<string, ShortcutBinding>()
  /** `modeId` -> `combo` -> binding. */
  private readonly perMode = new Map<string, Map<string, ShortcutBinding>>()

  reset(): void {
    this.shared.clear()
    this.perMode.clear()
  }

  register(binding: ShortcutBinding): void {
    if (binding.scope === 'shared') {
      const existing = this.shared.get(binding.combo)
      if (existing && existing.commandId !== binding.commandId) {
        throw new ShortcutConflict(binding.combo, existing, binding)
      }
      this.shared.set(binding.combo, binding)
      return
    }
    const modeId = binding.modeId
    if (!modeId) throw new Error('a mode-scoped shortcut must name its environment')
    // an environment may not take a key the whole suite relies on, unless it says it does: In is I in every editor of film, and has no pipette to clash with
    const reservedFor = RESERVED[binding.combo]
    if (reservedFor && reservedFor !== binding.commandId && !binding.overrides) {
      throw new ShortcutConflict(
        binding.combo,
        { combo: binding.combo, commandId: reservedFor, scope: 'shared', labelKey: '' },
        binding,
      )
    }
    const shared = this.shared.get(binding.combo)
    if (shared && shared.commandId !== binding.commandId && !binding.overrides) {
      throw new ShortcutConflict(binding.combo, shared, binding)
    }
    let map = this.perMode.get(modeId)
    if (!map) {
      map = new Map()
      this.perMode.set(modeId, map)
    }
    const existing = map.get(binding.combo)
    if (existing && existing.commandId !== binding.commandId) {
      throw new ShortcutConflict(binding.combo, existing, binding)
    }
    map.set(binding.combo, binding)
  }

  /** What a combo invokes in an environment: its own binding, else the shared one. */
  resolve(combo: string, modeId: string | null): ShortcutBinding | undefined {
    if (modeId) {
      const own = this.perMode.get(modeId)?.get(combo)
      if (own) return own
    }
    return this.shared.get(combo)
  }

  /** Every binding an environment can currently use, for the reference sheet. */
  listFor(modeId: string | null): ShortcutBinding[] {
    const out = new Map<string, ShortcutBinding>()
    for (const [combo, binding] of this.shared) out.set(combo, binding)
    if (modeId) {
      for (const [combo, binding] of this.perMode.get(modeId) ?? []) out.set(combo, binding)
    }
    // an alias is the same command on another keyboard: the reference names it once
    return [...out.values()].filter((b) => !b.alias).sort((a, b) => a.combo.localeCompare(b.combo))
  }

  all(): ShortcutBinding[] {
    return [
      ...this.shared.values(),
      ...[...this.perMode.values()].flatMap((m) => [...m.values()]),
    ]
  }
}

export const creativeShortcuts = new ShortcutRegistry()

/**
 * Shell shortcuts that belong to no single tool. `Tab` is here rather than in
 * the shell component because #138 asks for it explicitly — "register the
 * shortcut in 25.3 so all four modes share it" — and because a binding that
 * lives in a component is a binding the conflict check cannot see.
 */
export const SHELL_SHORTCUTS: readonly ShortcutBinding[] = [
  { combo: 'Tab', commandId: 'shell.togglePanels', scope: 'shared', labelKey: 'creative.shell.togglePanels' },
  { combo: 'mod+0', commandId: 'shell.fit', scope: 'shared', labelKey: 'creative.shell.fit' },
  { combo: 'mod+2', commandId: 'shell.zoomToSelection', scope: 'shared', labelKey: 'creative.shell.zoomToSelection' },
  // the drawing's zoom, never the page's (26.15): the browser's own Ctrl+plus and
  // Ctrl+minus enlarged the whole interface. `+` is `=` with or without Shift,
  // or a key of its own, depending on the keyboard
  { combo: 'mod+=', commandId: 'shell.zoomIn', scope: 'shared', labelKey: 'creative.shell.zoomIn' },
  { combo: 'mod++', commandId: 'shell.zoomIn', scope: 'shared', labelKey: 'creative.shell.zoomIn', alias: true },
  { combo: 'mod+shift++', commandId: 'shell.zoomIn', scope: 'shared', labelKey: 'creative.shell.zoomIn', alias: true },
  { combo: 'mod+shift+=', commandId: 'shell.zoomIn', scope: 'shared', labelKey: 'creative.shell.zoomIn', alias: true },
  { combo: 'mod+-', commandId: 'shell.zoomOut', scope: 'shared', labelKey: 'creative.shell.zoomOut' },
  { combo: 'mod+shift+_', commandId: 'shell.zoomOut', scope: 'shared', labelKey: 'creative.shell.zoomOut', alias: true },
  { combo: 'mod+z', commandId: 'history.undo', scope: 'shared', labelKey: 'creative.history.undo' },
  { combo: 'mod+shift+z', commandId: 'history.redo', scope: 'shared', labelKey: 'creative.history.redo' },
  { combo: 'mod+shift+e', commandId: 'export.open', scope: 'shared', labelKey: 'creative.export.title' },
  { combo: 'mod+alt+1', commandId: 'workMode.edit', scope: 'shared', labelKey: 'creative.workMode.edit' },
  { combo: 'mod+alt+2', commandId: 'workMode.review', scope: 'shared', labelKey: 'creative.workMode.review' },
  { combo: 'mod+alt+3', commandId: 'workMode.present', scope: 'shared', labelKey: 'creative.workMode.present' },
  /**
   * `?` rather than the app's own `Ctrl+/`, which already opens the shell-wide
   * reference and must go on doing so from inside a creative environment: two
   * references on one key is worse than two keys.
   */
  { combo: 'shift+?', commandId: 'shell.shortcuts', scope: 'shared', labelKey: 'creative.shell.shortcutsTitle' },
]

/**
 * The modifier that suspends snapping for as long as it is held (26.10), in
 * every environment alike: the platform modifier — Ctrl, ⌘ on a Mac. Snapping
 * that fights a person is worse than none, so a drag can always be placed
 * freely without going to a menu; and one key for it across the suite is the
 * difference between a habit and four.
 */
export const SNAP_SUSPEND_MODIFIER = 'mod' as const

/** Is snapping suspended by what is held during this pointer step? */
/**
 * `mod+shift+z` as a person reads it (moved here from the shortcut reference
 * in 26.20, so a menu shows a key the same way). `mod` is spelled for the
 * platform, because a Mac user told to press Ctrl presses Ctrl.
 */
export function prettyCombo(combo: string): string {
  const mac = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform ?? '')
  return combo
    .split('+')
    .map((part) => {
      if (part === 'mod') return mac ? 'Cmd' : 'Ctrl'
      if (part === 'alt') return mac ? 'Opt' : 'Alt'
      if (part === 'shift') return 'Shift'
      return part.length === 1 ? part.toUpperCase() : part
    })
    .join(' + ')
}

export function snapSuspended(input: { mod?: boolean }): boolean {
  return !!input.mod
}
