import type { FolioLayout } from '../layout/layout'
import type { FolioPayload } from '../model/types'
import { threadOf } from '../model/threads'
import { fieldsIn } from '../model/long'
import type { FolioLink } from './links'
import type { PrintProblemKind } from './output'
import type { SourceState } from './tableSource'

/**
 * What is wrong with a publication, found while it is worked on (29.12 builds
 * its preflight on this): text with nowhere to go, pictures that are gone, out
 * of date or too coarse for the size they are printed at, fonts this machine
 * does not have.
 */
export type ProblemKind = PrintProblemKind | 'overset' | 'missingImage' | 'staleImage' | 'lowResolution' | 'missingFont' | 'staleTable' | 'missingTable' | 'brokenReference' | 'staleReference' | 'staleText'

export interface FolioProblem {
  kind: ProblemKind
  severity: 'error' | 'warning'
  frameId: string | null
  /** The font, the file, the resolution. */
  detail: string
  /** Where the frame is, when it is not on a page of the document: the master that has it. */
  masterId?: string | null
  pageId?: string
  page?: string
  /** Where in a text it is. */
  at?: { storyId: string; offset: number }
}

export function folioProblems(payload: FolioPayload, layout: FolioLayout, files: readonly FolioLink[], tables: ReadonlyMap<string, SourceState> = new Map(), outdated: ReadonlySet<string> = new Set()): FolioProblem[] {
  const out: FolioProblem[] = layout.overset().map(({ storyId, frameId }) => ({ kind: 'overset', severity: 'error', frameId, detail: payload.stories[storyId]?.name ?? '' }))
  for (const family of layout.missingFonts()) out.push({ kind: 'missingFont', severity: 'error', frameId: null, detail: family })
  for (const [storyId, state] of tables) {
    const frame = state === 'current' || !payload.stories[storyId] ? undefined : threadOf(payload.tree, storyId)[0]
    if (frame) out.push({ kind: state === 'stale' ? 'staleTable' : 'missingTable', severity: 'warning', frameId: frame.id, detail: frame.name })
  }
  for (const storyId of Object.keys(payload.long.refs).length ? layout.order() : []) {
    for (const { field, at: offset } of fieldsIn(payload.stories[storyId].content)) {
      // one that leads to nothing the document knows of is as broken as one whose place is gone
      const state = field.kind !== 'ref' ? 'current' : payload.long.refs[field.id] ? (layout.speech.refs.get(field.id) ?? 'current') : 'broken'
      if (state === 'current') continue
      const page = layout.pageOf(storyId, offset)
      out.push({ kind: state === 'broken' ? 'brokenReference' : 'staleReference', severity: state === 'broken' ? 'error' : 'warning', frameId: threadOf(payload.tree, storyId)[0]?.id ?? null, detail: payload.long.refs[field.id]?.said ?? '', at: { storyId, offset }, ...(page && page !== 'unknown' ? { pageId: page.page.id, page: page.label } : {}) })
    }
  }
  for (const id of outdated) {
    const frame = threadOf(payload.tree, id)[0]
    if (frame) out.push({ kind: 'staleText', severity: 'warning', frameId: frame.id, detail: payload.stories[id]?.generated?.title || frame.name })
  }
  const at = new Map<string, number>()
  const pictures: FolioProblem[] = []
  for (const { row, pictures: list } of files) {
    for (const q of list) {
      const where = { frameId: q.frameId, masterId: q.masterId, pageId: q.pageId, page: q.page }
      const n = pictures.length
      // one a page shows through its master is the master's to put right
      if (row.status === 'missing' || row.status === 'forbidden') q.own && pictures.push({ kind: 'missingImage', severity: 'error', detail: row.name ?? q.image.name, ...where })
      else if (Math.round(q.ppi) < payload.setup.minPpi) pictures.push({ kind: 'lowResolution', severity: 'warning', detail: `${row.name ?? q.image.name} · ${Math.round(q.ppi)} ppi`, ...where })
      if (row.status === 'stale' && q.own) pictures.push({ kind: 'staleImage', severity: 'warning', detail: row.name ?? q.image.name, ...where })
      if (pictures.length > n) at.set(q.frameId, layout.pages.byId.get(q.pageId)?.index ?? Infinity)
    }
  }
  // in the order the pages are read in
  return [...out, ...pictures.sort((a, b) => at.get(a.frameId!)! - at.get(b.frameId!)!)]
}
