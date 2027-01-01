import * as Y from 'yjs'
import { cellKey, type CellData, type SheetData, type SpreadsheetBody } from '@/lib/sheet/sheetModel'
import type { ProjectRoom } from './ProjectRoom'

/**
 * SheetCRDT — a spreadsheet, cell by cell, in the project's content doc (45.1).
 *
 * One root map per sheet document (`sheet:<id>`), like a board's nodes, so two
 * people opening it at once meet in one map (22.16). Its keys:
 *
 *  - `s:<tab>` — a tab: its name, its size, its place among the others;
 *  - `c:<tab>:<row>:<col>` — a cell;
 *  - `w:<tab>:<col>`, `h:<tab>:<row>` — a width, a height.
 *
 * Two people in different cells never meet; in the same cell the last one wins.
 * Inserting a row rewrites the cells below it, so a cell somebody else types at
 * that very moment lands where it was typed, not where it would have moved to.
 *
 * A formula's cached result is not here: each device works it out, and would
 * otherwise write to everybody whenever it recalculates.
 */

type Tab = Pick<SheetData, 'name' | 'rows' | 'cols'> & { at: number }

export const sheetMap = (room: ProjectRoom, sheetId: string): Y.Map<unknown> => room.content.getMap(`sheet:${sheetId}`)

const isRec = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const count = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 100_000 ? v : fallback)

function tabOf(v: unknown): Tab | null {
  if (!isRec(v)) return null
  return { name: typeof v.name === 'string' ? v.name : 'Sheet', rows: count(v.rows, 100), cols: count(v.cols, 26), at: typeof v.at === 'number' ? v.at : 0 }
}

/** A cell as it is shared: without its cached result. */
const bare = ({ c: _cached, ...cell }: CellData): CellData => cell
const text = (v: unknown) => JSON.stringify(v)

export const hasSheet = (map: Y.Map<unknown>): boolean => [...map.keys()].some((k) => k.startsWith('s:'))

const tabs = (map: Y.Map<unknown>): [string, Tab][] =>
  [...map.keys()]
    .flatMap((k): [string, Tab][] => {
      const tab = k.startsWith('s:') ? tabOf(map.get(k)) : null
      return tab ? [[k.slice(2), tab]] : []
    })
    .sort(([a, x], [b, y]) => x.at - y.at || (a < b ? -1 : 1))

/** The keys and values `body` is made of. */
function entries(body: SpreadsheetBody): Map<string, unknown> {
  const out = new Map<string, unknown>()
  body.sheets.forEach((s, at) => {
    out.set(`s:${s.id}`, { name: s.name, rows: s.rows, cols: s.cols, at } satisfies Tab)
    for (const [k, cell] of Object.entries(s.cells)) out.set(`c:${s.id}:${k}`, bare(cell))
    for (const [k, w] of Object.entries(s.colW)) out.set(`w:${s.id}:${k}`, w)
    for (const [k, h] of Object.entries(s.rowH)) out.set(`h:${s.id}:${k}`, h)
  })
  return out
}

/**
 * Write what changed between two bodies; all of `to` over whatever the room has
 * when `from` is null. A tab both hold by reference is not looked at.
 */
export function writeSheet(map: Y.Map<unknown>, from: SpreadsheetBody | null, to: SpreadsheetBody, origin: unknown): void {
  const kept = new Set(from ? to.sheets.filter((s) => from.sheets.includes(s)) : [])
  const next = entries({ ...to, sheets: to.sheets.map((s) => (kept.has(s) ? { ...s, cells: {}, colW: {}, rowH: {} } : s)) })
  const before = from ? entries({ ...from, sheets: from.sheets.map((s) => (kept.has(s) ? { ...s, cells: {}, colW: {}, rowH: {} } : s)) }) : new Map<string, unknown>(map.entries())
  map.doc?.transact(() => {
    for (const [k, v] of next) if (text(before.get(k)) !== text(v) && text(map.get(k)) !== text(v)) map.set(k, v)
    for (const k of before.keys()) if (!next.has(k)) map.delete(k)
  }, origin)
}

export function readSheet(map: Y.Map<unknown>): SpreadsheetBody | null {
  if (!hasSheet(map)) return null
  return withKeys({ version: 1, sheets: [] }, map, [...map.keys()])
}

/** `body` with the given keys as the room now has them. Copies only the tabs they are about. */
export function withKeys(body: SpreadsheetBody, map: Y.Map<unknown>, keys: Iterable<string>): SpreadsheetBody {
  const byId = new Map(body.sheets.map((s) => [s.id, s]))
  const copied = new Set<string>()
  let tabsMoved = false
  const own = (id: string): SheetData | null => {
    const s = byId.get(id)
    if (s && copied.has(id)) return s
    const tab = tabOf(map.get(`s:${id}`))
    if (!s && !tab) return null
    const copy = s ? { ...s, cells: { ...s.cells }, colW: { ...s.colW }, rowH: { ...s.rowH } } : { id, name: tab!.name, rows: tab!.rows, cols: tab!.cols, cells: {}, colW: {}, rowH: {} }
    byId.set(id, copy)
    copied.add(id)
    return copy
  }
  for (const key of keys) {
    const [what, id, a, b] = key.split(':')
    if (what === 's') {
      tabsMoved = true
      const tab = tabOf(map.get(key))
      if (!tab) byId.delete(id)
      else {
        const s = own(id)
        if (s) Object.assign(s, { name: tab.name, rows: tab.rows, cols: tab.cols })
      }
      continue
    }
    const s = own(id)
    if (!s) continue
    const v = map.get(key)
    if (what === 'c') {
      const at = cellKey(Number(a), Number(b))
      if (isRec(v)) s.cells[at] = v as CellData
      else delete s.cells[at]
    } else if (what === 'w' || what === 'h') {
      const sizes = what === 'w' ? s.colW : s.rowH
      if (typeof v === 'number') sizes[Number(a)] = v
      else delete sizes[Number(a)]
    }
  }
  // two people each deleted the other's last tab: there is still one to look at
  const order = tabsMoved ? tabs(map).map(([id]) => id) : body.sheets.map((s) => s.id)
  const sheets = order.flatMap((id) => byId.get(id) ?? [])
  return sheets.length ? { ...body, sheets } : body.sheets.length ? body : { ...body, sheets: [{ id: 's_empty', name: 'Sheet 1', rows: 100, cols: 26, cells: {}, colW: {}, rowH: {} }] }
}

export function clearSheet(map: Y.Map<unknown>, origin: unknown): void {
  map.doc?.transact(() => {
    for (const k of [...map.keys()]) map.delete(k)
  }, origin)
}
