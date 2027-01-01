import type { CreativeColor } from '../../../services/color'
import { MAX_PAGE } from './document'
import type { PageSides } from './types'

/** Reading a stored field, or its default when it is not what it should be. */
export type Raw = Record<string, unknown>
export const isObj = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v)
export const obj = (v: unknown): Raw => (isObj(v) ? v : {})
export const num = (v: unknown, or: number, min = -Infinity, max = Infinity): number => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : or)
export const bool = (v: unknown, or: boolean): boolean => (typeof v === 'boolean' ? v : or)
export const str = (v: unknown, or = ''): string => (typeof v === 'string' ? v : or)
export const oneOf = <T extends string>(v: unknown, list: readonly T[], or: T): T => (list.includes(v as T) ? (v as T) : or)
export const idOr = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
export const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])

export function readSides(v: unknown, or: PageSides, min = -MAX_PAGE): PageSides {
  if (!isObj(v)) return or
  return { top: num(v.top, or.top, min, MAX_PAGE), inside: num(v.inside, or.inside, min, MAX_PAGE), bottom: num(v.bottom, or.bottom, min, MAX_PAGE), outside: num(v.outside, or.outside, min, MAX_PAGE) }
}

export function readColor(v: unknown): CreativeColor | null {
  if (!isObj(v) || typeof v.space !== 'string' || !Array.isArray(v.components) || !v.components.every((n) => typeof n === 'number' && Number.isFinite(n))) return null
  return { ...(v as unknown as CreativeColor), alpha: num(v.alpha, 1, 0, 1) }
}
