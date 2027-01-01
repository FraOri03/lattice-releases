import type { EffectKind, TransitionKind } from '@/lib/creative/modes/flux/model/look'
import type { ClipSource } from '@/lib/creative/modes/flux/model/types'

/** What is carried from the project's panels to the timeline. A drag's data cannot be read before the drop, so what it is is kept here too. */
export const fluxDrag = 'application/x-lattice-flux-source'

let held: ClipSource | null = null
export const carried = (): ClipSource | null => held
export const carry = (source: ClipSource | null): void => void (held = source)

/** Something done to a clip, carried from the effects to one on the timeline. */
export type CarriedLook = { kind: 'effect'; effect: EffectKind } | { kind: 'transition'; transition: TransitionKind } | { kind: 'preset'; apply: (clipId: string) => void }
let look: CarriedLook | null = null
export const carriedLook = (): CarriedLook | null => look
export const carriesLook = (what: CarriedLook, enabled: boolean) => ({
  draggable: enabled,
  onDragStart: (e: React.DragEvent) => {
    look = what
    e.dataTransfer.setData(fluxDrag, what.kind)
    e.dataTransfer.effectAllowed = 'copy'
  },
  onDragEnd: () => void (look = null),
})

/** The props of a row a source is dragged by. */
export const carries = (source: ClipSource, enabled: boolean) => ({
  draggable: enabled,
  onDragStart: (e: React.DragEvent) => {
    carry(source)
    e.dataTransfer.setData(fluxDrag, source.kind)
    e.dataTransfer.effectAllowed = 'copyMove'
  },
  onDragEnd: () => carry(null),
})
