import type { ReactElement } from 'react'
import {
  IcAlignLeft,
  IcCheck,
  IcChevronRight,
  IcClock,
  IcCursor,
  IcDownload,
  IcEye,
  IcEyeOff,
  IcHand,
  IcHistory,
  IcImage,
  IcInfo,
  IcLayers,
  IcLink,
  IcFolder,
  IcLock,
  IcMagnet,
  IcMessage,
  IcMove,
  IcPalette,
  IcPlus,
  IcRefresh,
  IcRotate,
  IcSection,
  IcSettings,
  IcSquare,
  IcUnlock,
  IcX,
  IcZoomIn,
} from '@/components/Icons'
import { IcBleed } from '@/components/IconsBleed'

/**
 * The creative icon registry (25.3).
 *
 * One icon id resolves to exactly one component, and creative code asks the
 * registry rather than importing an icon by name. That indirection is the
 * whole point, and #139 supplies the measurement that justifies it: the Trace
 * prototype exists in two iterations by the same author weeks apart, the first
 * reused `IcCursor` from `src/components/Icons.tsx` verbatim, and the second
 * silently redrew it.
 *
 * ```
 * v1  m3 3 7.1 17 2.5-7.4L20 10.1z              <- IcCursor
 * v2  M6 3l13 10-5.5.8L16 20l-2.6 1-2.7-6L6.8 19z <- redrawn
 * ```
 *
 * Nobody did anything wrong: there was no registry to reuse, only a convention
 * to remember. One environment lost a shared icon in weeks; four environments
 * over several years would lose all of them. So reuse is mechanical here —
 * `creativeIcon('tool.select')` cannot drift, and `noInlineSvg.test.tsx`
 * fails the build if a creative module draws its own.
 *
 * ## It extends `Icons.tsx`, it does not fork it
 *
 * Every entry below points at a component that already exists. This phase adds
 * an id space and a lookup, not an 86th icon and not a second icon system —
 * the second icon system is precisely the thing that already happened once
 * (`src/lib/photo/icons.ts`) and that this registry exists to stop happening
 * four more times. Non-creative surfaces keep importing `Icons.tsx` directly;
 * they are not migrated here.
 */

export interface CreativeIconProps {
  size?: number
  className?: string
  'aria-hidden'?: boolean
}

export type CreativeIconComponent = (props: CreativeIconProps) => ReactElement

const registry = new Map<string, CreativeIconComponent>()

/**
 * Register an icon id. Re-registering the same id with the same component is
 * fine (module reloads in dev); with a *different* one it throws, because
 * "the last import wins" is how two Selection icons come to exist.
 */
export function registerCreativeIcon(id: string, component: CreativeIconComponent): void {
  const existing = registry.get(id)
  if (existing && existing !== component) {
    throw new Error(`creative icon ${id} is already registered to a different drawing`)
  }
  registry.set(id, component)
}

export class UnknownCreativeIcon extends Error {
  constructor(id: string) {
    super(`no creative icon registered for ${id}`)
    this.name = 'UnknownCreativeIcon'
  }
}

/**
 * The component for an id. Throws rather than rendering a placeholder: a
 * missing icon that renders as a blank square is a missing icon that ships.
 */
export function creativeIcon(id: string): CreativeIconComponent {
  const component = registry.get(id)
  if (!component) throw new UnknownCreativeIcon(id)
  return component
}

export function hasCreativeIcon(id: string): boolean {
  return registry.has(id)
}

export function registeredIconIds(): string[] {
  return [...registry.keys()].sort()
}

/**
 * The one way creative code draws an icon.
 *
 * `aria-hidden` by default: an icon in this suite always sits inside a control
 * that carries its own accessible name from the terminology catalogue, so
 * announcing the icon as well would read the label twice. A tool state is
 * never conveyed by the icon's colour alone — see `ToolRail`, where the active
 * tool is marked by a pressed state and not by a tint.
 */
export function CreativeIcon({
  id,
  size = 15,
  className,
}: CreativeIconProps & { id: string }): ReactElement {
  const Component = creativeIcon(id)
  return <Component size={size} className={className} aria-hidden />
}

/**
 * The shared set. Ids are namespaced (`tool.` / `ui.`) so an environment can
 * add its own without colliding, and so a stray id is legible in a stack trace.
 */
const SHARED: Record<string, CreativeIconComponent> = {
  'tool.select': IcCursor,
  'tool.hand': IcHand,
  'tool.zoom': IcZoomIn,
  'tool.eyedropper': IcPalette,
  'tool.text': IcSection,
  'tool.transform': IcMove,
  'tool.align': IcAlignLeft,
  'tool.color': IcPalette,
  'tool.assets': IcImage,
  'tool.history': IcHistory,
  'tool.comments': IcMessage,
  'tool.export': IcDownload,

  'ui.layers': IcLayers,
  'ui.properties': IcSettings,
  'ui.links': IcLink,
  // 36.26: the Project panel
  'ui.navigator': IcFolder,
  'ui.snap': IcMagnet,
  'ui.rotate': IcRotate,
  'ui.frame': IcSquare,
  'ui.visible': IcEye,
  'ui.hidden': IcEyeOff,
  'ui.locked': IcLock,
  'ui.unlocked': IcUnlock,
  // 37.6: the note under a card — what a link does
  'ui.info': IcInfo,
  // 37.7: Save a version, and the versions' empty state
  'ui.add': IcPlus,
  'ui.close': IcX,
  'ui.bleed': IcBleed,
  'ui.clock': IcClock,
  // the chosen one of a list, a row that opens, a value taken again
  'ui.check': IcCheck,
  'ui.next': IcChevronRight,
  'ui.reset': IcRefresh,
}

for (const [id, component] of Object.entries(SHARED)) {
  registerCreativeIcon(id, component as CreativeIconComponent)
}

/** The ids the Core itself guarantees. Environments add to them, never remove. */
export const SHARED_ICON_IDS = Object.keys(SHARED)
