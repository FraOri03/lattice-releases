/**
 * The creative document status bar (25.10).
 *
 * One bar, in the same position, with the same grammar, in every creative
 * environment; only the facts differ. It is where a creative document tells
 * the truth about itself — and the slot that matters most is Health, because a
 * document with problems should say so permanently, not only when somebody
 * goes looking for a preflight panel.
 *
 * ## Slots are registered, not hard-coded
 *
 * A mode adds a slot without touching the shell. The Core owns four — zoom,
 * health, cursor metrics and persistence — and every environment gets them for
 * free; separations, snap, timecode and the rest are mode slots, tagged the
 * same way panels are in 25.2.
 *
 * ## The bar reads, it does not own
 *
 * A slot is a function from a snapshot to a value. It holds no state of its
 * own, because a slot with its own copy of the autosave status is a slot that
 * will eventually disagree with the real one — and a status bar that lies is
 * worse than no status bar.
 *
 * ## Cursor metrics and the re-render trap
 *
 * The cursor slot updates on every pointer move. #212 flags this as a real
 * performance trap on a surface already meeting a latency budget, so the
 * pointer readout is deliberately **not** part of the snapshot the bar
 * subscribes to: `cursorChannel` is a plain callback the slot writes into the
 * DOM through, so a pointer move costs one text-node write and no React render
 * at all.
 */

import type { MemoryPressure } from '../perf/memory'

export type StatusSlotScope = 'core' | 'mode'

/** Everything a slot may read. One object, so a slot cannot reach further. */
export interface StatusSnapshot {
  zoomPercent: number
  /** Document colour state, e.g. `sRGB` or a profile name. */
  colorMode: string | null
  health: { errors: number; warnings: number }
  persistence:
    | { state: 'saved'; version: number }
    | { state: 'saving' }
    | { state: 'failed' }
    | { state: 'offline' }
    | { state: 'realtime-down' }
    | { state: 'quota' }
    /** A document that persists nothing (a sample, an interface prototype): neither saved nor failed. */
    | { state: 'unsaved' }
    /** No document is open, so there is nothing to have saved. */
    | { state: 'none' }
  /** The window's memory pressure (26.14); absent is normal. */
  memory?: MemoryPressure
  /** Facts a mode publishes for its own slots. */
  mode: Readonly<Record<string, string | number | null>>
}

export interface StatusSlot {
  id: string
  scope: StatusSlotScope
  modeId?: string
  labelKey: string
  /**
   * Where it sits, left to right. The Core reserves 0–100 so a mode slot
   * cannot land between zoom and the colour readout by accident.
   */
  order: number
  /** The text to show, or `null` to drop the slot entirely. */
  render(snapshot: StatusSnapshot): string | null
  /** What clicking it opens, if anything. Keyboard reachable when set. */
  opens?: string
  /**
   * Severity, so the slot is legible without colour: the shell prefixes a
   * warning or error glyph and announces it, rather than tinting the text.
   */
  severity?(snapshot: StatusSnapshot): 'none' | 'warning' | 'error'
  /**
   * Drop order as the surface narrows — higher goes first. Persistence and
   * health never drop, which is why they are 0.
   */
  dropPriority: number
}

class StatusSlotRegistry {
  private readonly slots = new Map<string, StatusSlot>()

  register(slot: StatusSlot): void {
    if (this.slots.has(slot.id)) throw new Error(`status slot already registered: ${slot.id}`)
    if (slot.scope === 'mode' && !slot.modeId) {
      throw new Error(`status slot ${slot.id} is mode-scoped but names no environment`)
    }
    this.slots.set(slot.id, slot)
  }

  reset(): void {
    this.slots.clear()
  }

  all(): StatusSlot[] {
    return [...this.slots.values()].sort((a, b) => a.order - b.order)
  }

  /** The slots an environment shows: every core slot plus its own. */
  forMode(modeId: string): StatusSlot[] {
    return this.all().filter((s) => s.scope === 'core' || s.modeId === modeId)
  }
}

export const creativeStatusSlots = new StatusSlotRegistry()

/**
 * Which slots fit, and in what order they go as the bar narrows.
 * Given a width budget and a per-slot cost, the highest `dropPriority` leaves
 * first — so a narrow window loses the colour profile before it loses whether
 * the document saved.
 */
export function fitSlots(
  slots: readonly StatusSlot[],
  budget: number,
  costOf: (slot: StatusSlot) => number,
): StatusSlot[] {
  const kept = [...slots]
  let total = kept.reduce((sum, s) => sum + costOf(s), 0)
  while (total > budget && kept.length) {
    let worstIndex = -1
    let worst = -1
    kept.forEach((slot, i) => {
      if (slot.dropPriority > worst) {
        worst = slot.dropPriority
        worstIndex = i
      }
    })
    if (worstIndex === -1 || worst <= 0) break
    total -= costOf(kept[worstIndex])
    kept.splice(worstIndex, 1)
  }
  return kept
}

/**
 * The Core slots.
 *
 * Persistence is the honest one. Every failure state #212 names — autosave
 * failed, offline, realtime down, quota exceeded — has a value here and a
 * sentence in the catalogue, because `docs/limitations.md` commits the app to
 * saying when something did not work, and the status bar is the natural place
 * for a document to say it.
 */
const CORE_SLOTS: readonly StatusSlot[] = [
  {
    id: 'core.zoom',
    scope: 'core',
    labelKey: 'creative.status.zoom',
    order: 0,
    dropPriority: 0,
    render: (s) => `${s.zoomPercent}%`,
    opens: 'shell.zoom',
  },
  {
    id: 'core.color',
    scope: 'core',
    labelKey: 'creative.status.colorMode',
    order: 10,
    dropPriority: 3,
    render: (s) => s.colorMode,
    opens: 'panel.core.colors',
  },
  {
    id: 'core.health',
    scope: 'core',
    labelKey: 'creative.status.health',
    order: 20,
    dropPriority: 0,
    render: (s) =>
      s.health.errors > 0
        ? `${s.health.errors}`
        : s.health.warnings > 0
          ? `${s.health.warnings}`
          : '0',
    severity: (s) => (s.health.errors ? 'error' : s.health.warnings ? 'warning' : 'none'),
    opens: 'panel.core.links',
  },
  {
    id: 'core.cursor',
    scope: 'core',
    labelKey: 'creative.status.cursor',
    order: 80,
    dropPriority: 2,
    // deliberately empty: the pointer readout is written through
    // `cursorChannel` rather than re-rendered — see the module comment
    render: () => '',
  },
  {
    id: 'core.persistence',
    scope: 'core',
    labelKey: 'creative.status.persistence',
    order: 90,
    dropPriority: 0,
    render: (s) => (s.persistence.state === 'none' ? null : s.persistence.state),
    severity: (s) =>
      s.persistence.state === 'failed' || s.persistence.state === 'quota'
        ? 'error'
        : s.persistence.state === 'offline' || s.persistence.state === 'realtime-down'
          ? 'warning'
          : 'none',
    opens: 'panel.core.history',
  },
  {
    // shown only while memory is critical (26.14): the degradation policy
    // (`perf/memory.ts`) says the app degrades visibly, and this is where
    id: 'core.memory',
    scope: 'core',
    labelKey: 'creative.status.memory',
    order: 95,
    dropPriority: 0,
    render: (s) => (s.memory === 'critical' ? 'critical' : null),
    severity: (s) => (s.memory === 'critical' ? 'warning' : 'none'),
  },
]

export const CORE_STATUS_SLOT_IDS: readonly string[] = CORE_SLOTS.map((s) => s.id)

export function installCoreStatusSlots(): void {
  // the Core's own, not "anything": a mode installed first used to leave the bar without them (26.14)
  if (creativeStatusSlots.all().some((s) => s.scope === 'core')) return
  for (const slot of CORE_SLOTS) creativeStatusSlots.register(slot)
}

export function resetCoreStatusSlots(): void {
  creativeStatusSlots.reset()
}

/**
 * The pointer readout channel.
 *
 * A single mutable subscription rather than a store: the producer is a pointer
 * handler at up to a thousand events a second, and the consumer is one text
 * node. Anything with a subscription list in between is a re-render per pointer
 * move on the surface that has the tightest latency budget in the product.
 */
export interface CursorReadout {
  x: number
  y: number
  width: number
  height: number
  angle: number
  /** i18n key for the document's unit, so nothing is hard-coded to mm or px. */
  unitKey: string
}

type CursorListener = (readout: CursorReadout | null) => void

let cursorListener: CursorListener | null = null

export const cursorChannel = {
  subscribe(fn: CursorListener): () => void {
    cursorListener = fn
    return () => {
      if (cursorListener === fn) cursorListener = null
    }
  },
  publish(readout: CursorReadout | null): void {
    cursorListener?.(readout)
  },
}
