import { styleChain } from '../../../services/typeStyles'
import { fitImage } from '../editor/images'
import { changedKeys, editFrames } from './overrides'
import type { FolioPatch } from './patch'
import { isFrame, type FolioFrame, type FolioPayload, type FrameDomain, type FrameLook, type FrameText, type ObjectStyle, type OverrideKey } from './types'

/**
 * Object styles (29.6): a frame's look, by name.
 *
 * A frame keeps every value of its own look, so that whatever reads a frame has
 * no style to resolve. What it has changed of its style is what differs from it;
 * and when the style changes, the frames that had its old value take the new one.
 */

export const LOOK_KEYS = ['fill', 'gradient', 'stroke', 'strokeWidth', 'cornerRadius', 'corner', 'corners', 'opacity', 'blend', 'shadow', 'wrap', 'fit', 'columns', 'gutter', 'insets', 'align', 'firstBaseline', 'firstBaselineMin', 'ignoreWrap'] as const satisfies readonly (keyof FrameLook)[]
export type LookKey = (typeof LOOK_KEYS)[number]

const TEXT_KEYS: ReadonlySet<string> = new Set<LookKey>(['columns', 'gutter', 'insets', 'align', 'firstBaseline', 'firstBaselineMin', 'ignoreWrap'])

/** Which of a page's changes to a master's item each part of the look is. */
const OVERRIDE: Record<LookKey, OverrideKey> = { fill: 'fill', gradient: 'fill', stroke: 'stroke', strokeWidth: 'stroke', cornerRadius: 'shape', corner: 'shape', corners: 'shape', opacity: 'opacity', blend: 'effects', shadow: 'effects', wrap: 'wrap', fit: 'image', columns: 'text', gutter: 'text', insets: 'text', align: 'text', firstBaseline: 'text', firstBaselineMin: 'text', ignoreWrap: 'text' }

/** What a frame's look is; of a frame with no text or no picture, what only they have is left out. */
export function lookOf(d: FrameDomain): Partial<FrameLook> {
  const { fill, gradient, stroke, strokeWidth, cornerRadius, corner, corners, opacity, blend, shadow, wrap } = d
  const { storyId: _s, thread: _t, ...text } = d.text ?? ({} as FrameText)
  return { fill, gradient, stroke, strokeWidth, cornerRadius, corner, corners, opacity, blend, shadow, wrap, ...(d.image ? { fit: d.image.autoFit } : {}), ...text }
}

/** A frame with some of a look put on it. */
export function withLook(d: FrameDomain, look: Partial<FrameLook>): FrameDomain {
  const own: Record<string, unknown> = {}
  const text: Record<string, unknown> = {}
  for (const k of LOOK_KEYS) if (k in look && k !== 'fit') (TEXT_KEYS.has(k) ? text : own)[k] = look[k]
  // a colour from before there were gradients is a colour
  if ('fill' in own && !('gradient' in own)) own.gradient = null
  const next: FrameDomain = { ...d, ...own, text: d.text && { ...d.text, ...text } }
  if (look.fit && d.image && d.image.autoFit !== look.fit) next.image = { ...(look.fit === 'none' ? d.image : fitImage(d.image, d, look.fit)), autoFit: look.fit }
  return next
}

/** A style with everything it is based on folded in. */
export const resolveObjectStyle = (styles: readonly ObjectStyle[], id: string | null): Partial<FrameLook> => Object.assign({}, ...styleChain(styles, id).map((s) => s.look)) as Partial<FrameLook>

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** What of its style a frame has changed. */
export function lookOverrides(styles: readonly ObjectStyle[], d: FrameDomain): LookKey[] {
  if (!d.style) return []
  const mine = lookOf(d)
  const from = resolveObjectStyle(styles, d.style)
  return LOOK_KEYS.filter((k) => k in from && k in mine && !same(mine[k], from[k]))
}

export const framesOfStyle = (p: FolioPayload, id: string): FolioFrame[] => Object.values(p.tree.objects).filter((o): o is FolioFrame => isFrame(o) && o.domain.style === id)

/** What a change to the styles changes in the frames that use them. */
export function restyleFrames(p: FolioPayload, after: readonly ObjectStyle[]): FolioPatch | null {
  const memo = new Map<string, { was: Partial<FrameLook>; now: Partial<FrameLook>; keys: LookKey[] }>()
  const of = (id: string) => {
    let m = memo.get(id)
    if (!m) {
      const was = resolveObjectStyle(p.objectStyles, id)
      const now = resolveObjectStyle(after, id)
      memo.set(id, (m = { was, now, keys: LOOK_KEYS.filter((k) => k in now && !same(was[k], now[k])) }))
    }
    return m
  }
  const ids = Object.values(p.tree.objects).flatMap((o) => (isFrame(o) && o.domain.style && of(o.domain.style).keys.length ? [o.id] : []))
  return editFrames(p, ids, (f) => {
    const { was, now, keys } = of(f.domain.style!)
    const mine = lookOf(f.domain)
    const raw = p.tree.objects[f.id] as FolioFrame
    const own = raw.domain.override
    // where a page's version still follows the master's item, it is the item that changes
    const take = keys.filter((k) => (!own || own.keys.includes(OVERRIDE[k])) && k in mine && (!(k in was) || same(mine[k], was[k])))
    if (!take.length) return f
    const next = { ...f, domain: withLook(f.domain, Object.fromEntries(take.map((k) => [k, now[k]]))) }
    return changedKeys(f, next).length ? next : f
  })
}
