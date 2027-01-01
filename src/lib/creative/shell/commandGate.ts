import { isMutable, type WorkMode } from './workMode'

/**
 * The command layer, and the gate across it (25.9).
 *
 * Every action a creative environment can perform is a registered command, and
 * every registered command declares whether it **mutates the document**. That
 * one flag is what makes Review and Present provably non-destructive: the gate
 * is here, not on the button, because a keyboard shortcut and a drag handler
 * both reach the action without going anywhere near a disabled button.
 *
 * The property test in `commandGate.test.ts` is the point of the whole design:
 * it fires every command in the registry in Review and in Present and diffs
 * the document. A mutating command that forgot to declare itself fails there,
 * once, rather than in four environments separately.
 */

export interface CreativeCommand {
  id: string
  /** i18n key for the command palette and the shortcut reference. */
  labelKey: string
  /**
   * True when running it changes the document. The Core does not guess this:
   * an unmarked command is treated as non-mutating and therefore *runs* in
   * Review, so getting it wrong is visible rather than merely permissive.
   */
  mutates: boolean
  /** `null` for a shared command, or the environment that owns it. */
  modeId: string | null
}

export type GateResult = { allowed: true } | { allowed: false; reasonKey: string }

class CommandRegistry {
  private readonly commands = new Map<string, CreativeCommand>()

  register(command: CreativeCommand): void {
    const existing = this.commands.get(command.id)
    if (existing && existing.modeId !== command.modeId) {
      throw new Error(`command ${command.id} is claimed by two owners`)
    }
    this.commands.set(command.id, command)
  }

  reset(): void {
    this.commands.clear()
  }

  get(id: string): CreativeCommand | undefined {
    return this.commands.get(id)
  }

  all(): CreativeCommand[] {
    return [...this.commands.values()]
  }

  mutating(): CreativeCommand[] {
    return this.all().filter((c) => c.mutates)
  }
}

export const creativeCommands = new CommandRegistry()

/**
 * May this command run right now?
 *
 * An unknown command is refused rather than allowed. A shortcut that reaches a
 * command nobody registered is a bug, and running it in Present mode is the
 * worst possible moment to discover that.
 */
export function gate(commandId: string, workMode: WorkMode): GateResult {
  const command = creativeCommands.get(commandId)
  if (!command) return { allowed: false, reasonKey: 'creative.workMode.blocked' }
  if (!command.mutates) return { allowed: true }
  if (isMutable(workMode)) return { allowed: true }
  return { allowed: false, reasonKey: 'creative.workMode.blocked' }
}

/**
 * Run a command through the gate. The only way a creative environment is
 * allowed to invoke one — a direct call is what the gate exists to prevent.
 */
export function runCommand<T>(
  commandId: string,
  workMode: WorkMode,
  run: () => T,
): { ok: true; value: T } | { ok: false; reasonKey: string } {
  const result = gate(commandId, workMode)
  if (!result.allowed) return { ok: false, reasonKey: result.reasonKey }
  return { ok: true, value: run() }
}

/**
 * The shared commands the Core registers. Every one of the shell shortcuts in
 * 25.3 resolves to one of these, so the shortcut map and the gate cannot
 * disagree about what a key does.
 */
const SHARED_COMMANDS: readonly CreativeCommand[] = [
  { id: 'shell.togglePanels', labelKey: 'creative.shell.togglePanels', mutates: false, modeId: null },
  { id: 'shell.fit', labelKey: 'creative.shell.fit', mutates: false, modeId: null },
  { id: 'shell.zoomToSelection', labelKey: 'creative.shell.zoomToSelection', mutates: false, modeId: null },
  { id: 'shell.zoomIn', labelKey: 'creative.shell.zoomIn', mutates: false, modeId: null },
  { id: 'shell.zoomOut', labelKey: 'creative.shell.zoomOut', mutates: false, modeId: null },
  { id: 'history.undo', labelKey: 'creative.history.undo', mutates: true, modeId: null },
  { id: 'history.redo', labelKey: 'creative.history.redo', mutates: true, modeId: null },
  { id: 'export.open', labelKey: 'creative.export.title', mutates: false, modeId: null },
  { id: 'shell.shortcuts', labelKey: 'creative.shell.shortcutsTitle', mutates: false, modeId: null },
  { id: 'workMode.edit', labelKey: 'creative.workMode.edit', mutates: false, modeId: null },
  { id: 'workMode.review', labelKey: 'creative.workMode.review', mutates: false, modeId: null },
  { id: 'workMode.present', labelKey: 'creative.workMode.present', mutates: false, modeId: null },
  { id: 'select', labelKey: 'creative.tool.select', mutates: false, modeId: null },
  { id: 'hand', labelKey: 'creative.tool.hand', mutates: false, modeId: null },
  { id: 'zoom', labelKey: 'creative.tool.zoom', mutates: false, modeId: null },
  { id: 'eyedropper', labelKey: 'creative.tool.eyedropper', mutates: false, modeId: null },
  { id: 'text', labelKey: 'creative.tool.text', mutates: true, modeId: null },
  { id: 'transform', labelKey: 'creative.tool.transform', mutates: true, modeId: null },
  { id: 'align', labelKey: 'creative.tool.align', mutates: true, modeId: null },
  { id: 'color', labelKey: 'creative.tool.color', mutates: false, modeId: null },
  { id: 'assets', labelKey: 'creative.tool.assets', mutates: false, modeId: null },
  { id: 'history', labelKey: 'creative.tool.history', mutates: false, modeId: null },
  { id: 'comments', labelKey: 'creative.tool.comments', mutates: false, modeId: null },
  { id: 'export', labelKey: 'creative.tool.export', mutates: false, modeId: null },
]

export function installSharedCommands(): void {
  for (const command of SHARED_COMMANDS) creativeCommands.register(command)
}

export function resetCommands(): void {
  creativeCommands.reset()
}

export const SHARED_COMMAND_IDS: readonly string[] = SHARED_COMMANDS.map((c) => c.id)
