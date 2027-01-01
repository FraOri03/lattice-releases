import type { VersionEntry } from '@/types/collab'
import { provideVersionSource, type CapturedVersion, type VersionPolicy } from '../../../services/versions'
import { comparePublications, inventory, type Comparison } from '../model/compare'
import { diffPayloads } from '../model/diff'
import { loadFolio, saveFolio } from '../model/serialize'
import type { Spread } from '../model/spreads'
import { FOLIO_PAYLOAD_SCHEMA, type FolioPayload } from '../model/types'
import { drawPage, pageContent } from '../render/page'
import type { FolioEditor } from './editor'

/**
 * Versions of a publication (29.14): when one is worth keeping, what it holds,
 * and what it changed.
 *
 * ## When
 *
 * 25.5 leaves the grain to each environment. A publication is written a
 * keystroke at a time and laid out a frame at a time, so steps alone say
 * little: a version falls due after steps *and* time, and the longer the
 * publication the further apart, because each version is the whole of it.
 *
 * | publication | steps since the last | and at least |
 * |---|---|---|
 * | up to 2,000 frames and texts | 20 | 10 minutes |
 * | up to 10,000 | 40 | 20 minutes |
 * | more | 80 | 40 minutes |
 *
 * A checkpoint somebody asks for is kept at once.
 *
 * ## What it holds
 *
 * The publication as it is saved, a picture of the first spread that changed,
 * and what changed in words: pages, frames and words, not a count of steps.
 */
export const FOLIO_VERSION_POLICY: VersionPolicy = {
  due({ edits, sinceMs, size }) {
    const [steps, minutes] = size > 10_000 ? [80, 40] : size > 2_000 ? [40, 20] : [20, 10]
    return edits >= steps && sinceMs >= minutes * 60_000
  },
}

export interface VersionWords {
  changes(c: { pages: number; frames: number; added: number; removed: number }): string
  first(pages: number): string
  checkpoint: string
}

export const ENGLISH_VERSIONS: VersionWords = {
  changes: (c) => `${c.pages} pages, ${c.frames} frames, +${c.added} −${c.removed} words`,
  first: (n) => `${n} pages`,
  checkpoint: 'Checkpoint',
}

interface StoredVersion {
  schema: number
  raw: unknown
}

export const versionData = (p: FolioPayload): StoredVersion => ({ schema: FOLIO_PAYLOAD_SCHEMA, raw: saveFolio(p) })

/** The publication a version holds; `null` when it is a newer build's, or damaged. */
export function versionPublication(data: unknown): FolioPayload | null {
  const v = data as Partial<StoredVersion> | null
  if (!v || typeof v.schema !== 'number' || v.schema > FOLIO_PAYLOAD_SCHEMA) return null
  try {
    return loadFolio(v.raw, v.schema)
  } catch {
    return null
  }
}

const PREVIEW = { width: 240, height: 160 }

function preview(editor: FolioEditor, spread: Spread | undefined): string | null {
  if (!spread || typeof document === 'undefined') return null
  const k = Math.min(PREVIEW.width / spread.rect.width, PREVIEW.height / spread.rect.height)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(spread.rect.width * k))
  canvas.height = Math.max(1, Math.round(spread.rect.height * k))
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  for (const pl of spread.pages) {
    ctx.setTransform(k, 0, 0, k, (pl.x - spread.rect.x) * k, (pl.y - spread.rect.y) * k)
    drawPage(ctx, pageContent(editor.layout, pl, k))
  }
  return canvas.toDataURL('image/png')
}

/** The last version there is, to say what changed since. */
async function lastVersion(editor: FolioEditor): Promise<FolioPayload | null> {
  const { since, versions, versionService } = editor.company
  if (since.base) return since.base
  if (!versions[0] || !versionService) return null
  return versionPublication(await versionService.data(versions[0]).catch(() => null))
}

async function capture(editor: FolioEditor): Promise<CapturedVersion | null> {
  const p = editor.payload
  if (!p) return null
  const { company } = editor
  const words = company.versionWords
  const base = await lastVersion(editor)
  const c = base && comparePublications(base, p)
  const summary = c
    ? words.changes({ pages: c.pages.length, frames: c.pages.reduce((n, x) => n + x.frames, 0), added: c.stories.reduce((n, s) => n + s.added, 0), removed: c.stories.reduce((n, s) => n + s.removed, 0) })
    : words.first(editor.layout.pages.pages.length)
  let picture: string | null = null
  try {
    const { pages } = editor.layout
    const at = editor.scope.kind === 'document' ? pages.byId.get(c?.pages.find((x) => x.kind !== 'removed')?.id ?? '') : undefined
    picture = editor.scope.kind === 'document' ? preview(editor, pages.spreads[at?.spread ?? 0]) : null
  } catch {
    picture = null
  }
  company.since.base = p
  company.since.at = editor.clock()
  company.since.edits = 0
  return { data: versionData(p), title: editor.title, ...(picture ? { preview: picture } : {}), summary }
}

/** Put a version back over the publication as it is: one step, for everybody at it, that can be taken back. */
export function restoreVersion(editor: FolioEditor, data: unknown): boolean {
  const back = versionPublication(data)
  const p = editor.payload
  if (!back || !p) return false
  const patch = diffPayloads(p, back)
  return !patch || editor.applyAsIs(patch, editor.text.restore)
}

/** Offer the open publication to the app's version history. */
export function withVersions(editor: FolioEditor): () => void {
  return provideVersionSource(editor.documentId!, {
    capture: () => capture(editor),
    restore: async (data) => restoreVersion(editor, data),
    text: (data) => {
      const p = versionPublication(data)
      return p ? inventory(p) : ''
    },
  })
}

export function versionDue(editor: FolioEditor, now: number): void {
  const { since, versionService } = editor.company
  const p = editor.payload
  if (!versionService || !p || since.edits < 20) return
  const size = Object.keys(p.tree.objects).length + Object.keys(p.stories).length
  if (FOLIO_VERSION_POLICY.due({ edits: since.edits, sinceMs: now - since.at, size })) versionService.due(editor.projectId, editor.documentId!)
}

export async function saveCheckpoint(editor: FolioEditor, label = ''): Promise<VersionEntry | null> {
  const { versionService, versions, versionWords } = editor.company
  if (!versionService || !editor.documentId) return null
  return versionService.save(editor.projectId, editor.documentId, label.trim() || `${versionWords.checkpoint} ${versions.length + 1}`)
}

/** What changed from a version to another, or to the publication as it is now. */
export async function compareVersions(editor: FolioEditor, from: VersionEntry, to: VersionEntry | null = null): Promise<Comparison | null> {
  const { versionService } = editor.company
  if (!versionService) return null
  const a = versionPublication(await versionService.data(from).catch(() => null))
  const b = to ? versionPublication(await versionService.data(to).catch(() => null)) : editor.payload
  return a && b && comparePublications(a, b)
}
