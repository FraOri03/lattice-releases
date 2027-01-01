import type { RenderContext } from './render'
import type { ResolvedComponent } from '../steps'

/** Small DOM helpers the renderers share (43.9 split them out of render.ts). */

export function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag)
  if (cls) node.className = cls
  if (text !== undefined) node.textContent = text
  return node
}

/** Set `src`/`poster` when the asset resolves; a missing asset leaves the box as it is. */
export function withAsset(ctx: RenderContext, id: string | undefined, apply: (url: string) => void): void {
  if (!id) return
  void ctx.resolveAsset(id).then((url) => {
    if (url) apply(url)
  })
}

/**
 * A drawing the player can move without redrawing it, and a timeline can stop
 * anywhere along a move (after 43): a map's camera, a chart's numbers, a
 * metric's count, a gallery's picture, the open panel or note.
 */
export type LiveNode = HTMLElement & {
  /** land on a state; a map can travel to it over `ms` */
  pitchUpdate?: (c: ResolvedComponent, animate: boolean, ms?: number) => void
  /** stand `t` (0..1, already on the step's curve, except a map's) of the way from one state to the next */
  pitchPose?: (from: ResolvedComponent, to: ResolvedComponent, t: number) => void
  pitchDispose?: () => void
}

/** The drawing inside a component's box, inside its device frame when it has one. */
export function liveOf(box: Element | null | undefined): LiveNode | null {
  if (!box) return null
  const screen = box.querySelector(':scope > .pdev > .pdev-screen')
  return ((screen ?? box).firstElementChild as LiveNode | null) ?? null
}
