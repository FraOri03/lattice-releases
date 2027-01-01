import { importCopy } from '@/lib/i18n/importMessages'
import { useStore } from '@/store/useStore'
import type { AssetDoc, NotConverted } from '@/types/model'
import { ImportError } from './importError'
import { openZipSafely, UnsafeArchiveError } from './safeZip'

/**
 * Why an Office file is kept without becoming a document. Loaded with the
 * first one that fails: what the converters throw is about zip directories and
 * missing streams, and the commonest cause, a password, is not among what they
 * say.
 */

const startsWith = (bytes: Uint8Array, ...magic: number[]) => magic.every((b, i) => bytes[i] === b)
/** The container of the old Office formats, and of a new one under a password. */
const isCompoundFile = (bytes: Uint8Array) => startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0)
const isZip = (bytes: Uint8Array) => startsWith(bytes, 0x50, 0x4b)

/** A password on a DOCX, XLSX or PPTX puts the whole package inside this stream; its name is UTF-16. */
const ENCRYPTED_STREAM = [...'EncryptedPackage'].join('\0')

async function hasPassword(file: Blob, err: unknown): Promise<boolean> {
  // SheetJS says so of an .xls, whose encryption is a record among the others
  if (/password|encrypt/i.test((err as { message?: string } | null)?.message ?? '')) return true
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (isCompoundFile(bytes)) return new TextDecoder('latin1').decode(bytes).includes(ENCRYPTED_STREAM)
  if (!isZip(bytes)) return false
  // OpenDocument encrypts each part, and lists which in the manifest
  const manifest = await (await openZipSafely(file)).file('META-INF/manifest.xml')?.async('string')
  return !!manifest?.includes('encryption-data')
}

/** The reason to keep with the file, and the sentence to say now: a refusal has figures of its own. */
async function whyNotConverted(file: Blob, err: unknown): Promise<{ reason: NotConverted; message: string }> {
  const { kept } = importCopy[useStore.getState().locale]
  if (err instanceof UnsafeArchiveError) return { reason: 'refused', message: err.message }
  if (await hasPassword(file, err).catch(() => false)) return { reason: 'password', message: kept.password }
  return { reason: 'damaged', message: err instanceof ImportError ? err.message : kept.damaged }
}

/**
 * A file that did not convert: it stays as it came, and says why, now and
 * whenever it is opened. A refused archive is told the same way (22.21): the
 * user asked for this file and is owed the reason, whichever it is.
 */
export async function keepWithReason(file: File, asset: AssetDoc, err: unknown): Promise<{ kind: 'asset'; asset: AssetDoc; problem: string }> {
  console.error(`“${file.name}” was not converted, keeping it as it is`, err)
  const { reason, message } = await whyNotConverted(file, err)
  useStore.getState().patchAsset(asset.id, { notConverted: reason })
  return { kind: 'asset', asset: { ...asset, notConverted: reason }, problem: message }
}
