import { storage as defaultStorage, type StorageProvider } from '@/lib/storage/StorageProvider'
import { creativeFonts, faceKey, fontBytes, type FontFaceRecord } from './fonts'
import { loadHarfBuzz } from './harfbuzz'
import { ProjectRecords } from './projectPalette'
import { sha256Hex } from '@/lib/assets/contentHash'

/**
 * Fonts added to a project (26.8).
 *
 * A browser will not hand a page the bytes of the fonts installed on the
 * machine, and shaping and outlining need bytes — so a font a person wants
 * beyond the bundled faces is added to the project: the file's bytes go to
 * the project's blob storage, and a small record lists what is there. Every
 * document of the project, in every environment, can then set type in it.
 *
 * A file is read by HarfBuzz before it is kept: what cannot be opened as a
 * face is refused, with that said, not stored.
 */

export interface ProjectFont {
  family: string
  weight: number
  italic: boolean
  weightRange?: [number, number]
  /** Where the bytes are, in the project's blob storage. */
  blobId: string
  fileName: string
}

const isFontList = (v: unknown): v is ProjectFont[] =>
  Array.isArray(v) && v.every((f) => f && typeof f === 'object' && typeof (f as ProjectFont).family === 'string' && typeof (f as ProjectFont).blobId === 'string')

export class ProjectFonts extends ProjectRecords<ProjectFont[]> {
  constructor(private readonly blobs: StorageProvider = defaultStorage) {
    super('creative.fonts.', [], isFontList, blobs, 'lattice.creative.fonts')
  }

  /** Register a project's fonts with the font service and hand their bytes over. */
  async activate(projectId: string): Promise<FontFaceRecord[]> {
    const list = await this.load(projectId)
    const out: FontFaceRecord[] = []
    for (const f of list) {
      const face = faceOf(f)
      if (!creativeFonts.available().some((a) => faceKey(a) === faceKey(face))) creativeFonts.register(face)
      if (!fontBytes.get(face)) {
        const blob = await this.blobs.getBlob(f.blobId)
        if (blob) fontBytes.provide(face, await blob.arrayBuffer())
      }
      out.push(face)
    }
    return out
  }

  /** Add a font file to a project. Null when the file is not a font this editor can read. */
  async add(projectId: string, bytes: ArrayBuffer, fileName: string): Promise<ProjectFont | null> {
    const info = await describeFont(bytes)
    if (!info) return null
    const blobId = `font-${await digest(bytes)}`
    await this.blobs.putBlob(blobId, new Blob([bytes], { type: 'font/ttf' }))
    const font: ProjectFont = { ...info, blobId, fileName }
    const list = (await this.load(projectId)).filter((f) => f.blobId !== blobId)
    await this.update(projectId, () => [...list, font])
    const face = faceOf(font)
    creativeFonts.register(face)
    fontBytes.provide(face, bytes)
    return font
  }
}

function faceOf(f: ProjectFont): FontFaceRecord {
  return {
    family: f.family,
    weight: f.weight,
    italic: f.italic,
    source: 'asset',
    assetId: f.blobId,
    scripts: ['Latn'],
    ...(f.weightRange ? { weightRange: f.weightRange } : {}),
  }
}

const WEIGHT_WORDS: [RegExp, number][] = [
  [/thin|hairline/i, 100],
  [/extra\s*light|ultra\s*light/i, 200],
  [/light/i, 300],
  [/medium/i, 500],
  [/semi\s*bold|demi\s*bold/i, 600],
  [/extra\s*bold|ultra\s*bold/i, 800],
  [/black|heavy/i, 900],
  [/bold/i, 700],
]

/** A font file's family, weight and slant, from its own name table — or null if it is not a font. */
export async function describeFont(bytes: ArrayBuffer): Promise<Omit<ProjectFont, 'blobId' | 'fileName'> | null> {
  try {
    const hb = await loadHarfBuzz()
    const face = new hb.Face(new hb.Blob(bytes))
    if (!face.upem || face.collectUnicodes().length === 0) return null
    const name = (id: number) => {
      try {
        return face.getName(id, 'en') || ''
      } catch {
        return ''
      }
    }
    const family = (name(16) || name(1)).trim()
    if (!family) return null
    const sub = (name(17) || name(2)).trim()
    const axes = face.getAxisInfos()
    const wght = axes.wght
    const weight = wght ? wght.default : (WEIGHT_WORDS.find(([re]) => re.test(sub))?.[1] ?? 400)
    return {
      family,
      weight,
      italic: /italic|oblique/i.test(sub) || (!!axes.ital && axes.ital.default > 0),
      ...(wght ? { weightRange: [wght.min, wght.max] as [number, number] } : {}),
    }
  } catch {
    return null
  }
}

/**
 * A short content digest of a file's bytes: what a project stores it under,
 * and what a document names it by. The first 96 bits of the full SHA-256.
 *
 * A local name, not an identity (27.3.8): nothing verifies a download
 * against it, and an image that needs a verified copy travels as an asset,
 * whose full SHA-256 is its identity. It is kept as it is: ids already
 * written stay valid, so nothing is migrated or aliased. Without WebCrypto it
 * is the same SHA-256 computed in JavaScript, never the FNV hash it used to
 * fall back to, under which two different files of one length could share a
 * name and one silently replace the other.
 */
export async function digest(bytes: ArrayBuffer): Promise<string> {
  return (await sha256Hex(new Uint8Array(bytes))).slice(0, 24)
}

export const projectFonts = new ProjectFonts()
