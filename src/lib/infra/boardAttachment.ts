import type { AssetDoc, AssetKind, BoardNode } from '../../types/model.js'
import { assetKey, isSha256Hex, storedAssetId } from './objectKeys.js'

/** A verified remote file attached to a board by an agent. The vault adopts
 * only this small descriptor, not the bytes or a caller-provided URL. */
export interface BoardAttachment {
  name: string
  sha256: string
  size: number
  mime: string
  at: number
  /** Omitted only by legacy bucket-backed attachments created before 46.1-1. */
  storage?: 'drive'
}

/** Ordinary project files go to Drive, independently of the AI bucket policy. */
export const MAX_BOARD_ATTACHMENT_BYTES = 128 * 1024 * 1024
const BOARD_MIME = new Set([
  'image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif', 'application/pdf',
  'video/mp4', 'video/webm', 'audio/mpeg', 'audio/wav', 'audio/ogg', 'audio/mp4',
  'text/plain', 'text/markdown', 'text/csv', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
])

export const safeAttachmentName = (name: unknown): name is string =>
  typeof name === 'string' && name.trim().length > 0 && name.length <= 200 && !/[\\/\x00-\x1f\x7f]/.test(name) && name !== '.' && name !== '..'

function kindAndExtension(name: string, mime: string): { kind: AssetKind; ext: string } {
  const suffix = /\.([a-z0-9]{1,12})$/i.exec(name)?.[1]?.toLowerCase()
  if (mime === 'application/pdf') return { kind: 'pdf', ext: 'pdf' }
  if (mime.startsWith('image/')) return { kind: 'image', ext: mime === 'image/jpeg' ? 'jpg' : mime.slice(6) }
  if (mime.startsWith('audio/')) return { kind: 'audio', ext: mime === 'audio/mp4' ? 'm4a' : mime === 'audio/mpeg' ? 'mp3' : mime.slice(6) }
  if (mime.startsWith('video/')) return { kind: 'video', ext: mime.slice(6) }
  if (mime === 'text/csv') return { kind: 'spreadsheet', ext: 'csv' }
  if (mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') return { kind: 'spreadsheet', ext: 'xlsx' }
  return { kind: 'file', ext: suffix === 'md' || mime === 'text/markdown' ? 'md' : 'txt' }
}

/** Rebuild the asset from fields we recognise, bound to this board's project.
 * Nothing in a CRDT record can choose another project's key or a local path. */
export function attachmentAsset(projectId: string, value: unknown): AssetDoc | null {
  if (!value || typeof value !== 'object') return null
  const a = value as Partial<BoardAttachment>
  if (!safeAttachmentName(a.name) || !isSha256Hex(a.sha256) || typeof a.size !== 'number' || !Number.isInteger(a.size) || a.size < 1 || a.size > MAX_BOARD_ATTACHMENT_BYTES || typeof a.mime !== 'string' || typeof a.at !== 'number' || !Number.isFinite(a.at) || a.at < 0 || !BOARD_MIME.has(a.mime.toLowerCase()) || (a.storage !== undefined && a.storage !== 'drive')) return null
  const mime = a.mime.toLowerCase()
  const { kind, ext } = kindAndExtension(a.name, mime)
  try {
    const id = storedAssetId(projectId, a.sha256)
    return {
      id, name: a.name, kind, ext, mime, size: a.size, sha256: a.sha256,
      originalName: a.name, importedAt: a.at, projectId,
      assetPath: `assets/${id}.${ext}`, importPath: `imports/${a.name}`,
      ...(a.storage === 'drive' ? { driveImported: true } : { remote: { objectKey: assetKey(projectId, a.sha256), sha256: a.sha256, size: a.size } }),
    }
  } catch { return null }
}

/** Never replace a local asset, its rename, its trash state, or its copy. */
export function adoptBoardAttachments(projectId: string | undefined, nodes: readonly BoardNode[], assets: Record<string, AssetDoc>): Record<string, AssetDoc> {
  if (!projectId) return assets
  let result = assets
  for (const card of nodes) {
    if (card.type !== 'asset') continue
    const asset = attachmentAsset(projectId, card.data.boardAttachment)
    if (!asset || asset.id !== card.data.assetId || result[asset.id]) continue
    if (result === assets) result = { ...assets }
    result[asset.id] = asset
  }
  return result
}
