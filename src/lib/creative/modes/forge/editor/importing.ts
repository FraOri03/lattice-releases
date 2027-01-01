import type { DecodedImage } from '../io/decode'
import { ImportError, type ImportNote } from '../io/formats'
import { documentFromImage, layerFromImage } from '../io/importDocument'
import { orderBetween } from '../../../object/node'
import { childrenBottomUp } from '../model/document'
import type { ForgeLayer, ForgeMetadata } from '../model/types'
import { ForgeEditor } from './editor'

/**
 * Importing (28.12): files into new images of a project — a batch, one
 * background job with progress and cancel — or into the open image as
 * layers. The decoding is the decoder's (a worker in the browser); this is
 * what happens to what it returns.
 */

export interface ImportSource {
  name: string
  bytes(): Promise<ArrayBuffer>
}

/** Anything that turns bytes into a decoded image: the worker's client, or a test's function. */
export interface Decoder {
  decode(bytes: ArrayBuffer, name: string): Promise<DecodedImage>
  dispose(): void
}

export interface ImportResult {
  name: string
  /** The new image's document, when it was made. */
  documentId?: string
  notes: readonly ImportNote[]
  /** Why it was not: a refusal naming the format, or another failure. */
  error?: ImportError | Error
}

/** A file's name without its extension: the new image's title. */
export function titleOf(name: string): string {
  const base = name.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').trim()
  return base || name
}

const aborted = (e: unknown) => (e as { name?: string })?.name === 'AbortError'

/**
 * Open files as new images, one after another. A file that cannot be opened
 * is reported and the rest carry on; a cancel stops after the image being
 * made, keeping the ones finished.
 */
export async function importFiles(
  files: readonly ImportSource[],
  options: {
    decoder: Decoder
    layerName: string
    signal: AbortSignal
    makeEditor: () => ForgeEditor
    onProgress?: (fraction: number, index: number) => void
  },
): Promise<ImportResult[]> {
  const results: ImportResult[] = []
  const stop = () => options.decoder.dispose()
  options.signal.addEventListener('abort', stop, { once: true })
  try {
    for (let i = 0; i < files.length; i++) {
      if (options.signal.aborted) break
      const file = files[i]
      options.onProgress?.(i / files.length, i)
      let image: DecodedImage
      try {
        image = await options.decoder.decode(await file.bytes(), file.name)
      } catch (e) {
        if (options.signal.aborted || aborted(e)) break
        results.push({ name: file.name, notes: [], error: e as Error })
        continue
      }
      if (options.signal.aborted) break
      const editor = options.makeEditor()
      try {
        await editor.open(undefined, { title: titleOf(file.name), layer: options.layerName }, { create: true, imported: (store) => documentFromImage(image, store, options.layerName) })
        if (editor.phase.kind !== 'ready') throw new Error(editor.phase.kind === 'refused' ? editor.phase.message : 'the image could not be made')
        results.push({ name: file.name, documentId: editor.documentId ?? undefined, notes: image.notes })
      } catch (e) {
        results.push({ name: file.name, notes: image.notes, error: e as Error })
      } finally {
        await editor.dispose()
      }
    }
  } finally {
    options.signal.removeEventListener('abort', stop)
  }
  options.onProgress?.(1, files.length)
  return results
}

/**
 * Place files into the open image as layers above the active one — one undo
 * step for all of them — each centred, in the image's colour space and
 * depth. A file that cannot be read is reported; the others are placed.
 */
export async function placeFiles(
  editor: ForgeEditor,
  files: readonly ImportSource[],
  options: { decoder: Decoder; label: string; signal: AbortSignal; onProgress?: (fraction: number) => void },
): Promise<ImportResult[]> {
  const results: ImportResult[] = []
  const layers: ForgeLayer[] = []
  const stop = () => options.decoder.dispose()
  options.signal.addEventListener('abort', stop, { once: true })
  // where the layers go: above the active one, each above the last, all below the next sibling up
  const first = editor.placeAboveActive()
  const start = editor.payload
  const ceiling = start ? (childrenBottomUp(start.tree, first.parentId).find((s) => s.order > first.order)?.order ?? null) : null
  // a save can run between two files: the layers made so far name tiles nothing else does yet
  const release = editor.store.holdCollection()
  try {
    for (let i = 0; i < files.length; i++) {
      if (options.signal.aborted) return results
      options.onProgress?.(i / files.length)
      const file = files[i]
      const p = editor.payload
      if (!p) break
      try {
        const image = await options.decoder.decode(await file.bytes(), file.name)
        const last = layers[layers.length - 1]
        const where = last ? { parentId: first.parentId, order: orderBetween(last.order, ceiling) } : first
        const { layer, converted } = await layerFromImage(image, { canvas: p.canvas, depth: p.depth, space: p.color.rgb }, editor.store, titleOf(file.name), where, options.signal)
        layers.push(layer)
        results.push({ name: file.name, notes: converted ? [...image.notes, { kind: 'converted', values: { from: image.space, to: p.color.rgb } }] : image.notes })
      } catch (e) {
        if (options.signal.aborted || aborted(e)) return results
        results.push({ name: file.name, notes: [], error: e as Error })
      }
    }
    if (layers.length && !options.signal.aborted) editor.insertLayers(layers, options.label)
  } finally {
    release()
    options.signal.removeEventListener('abort', stop)
  }
  options.onProgress?.(1)
  return results
}

/* ------------------------------------------------------------------ */
/* Editing the metadata                                                */
/* ------------------------------------------------------------------ */

export type EditableField = 'title' | 'creator' | 'copyright' | 'description' | 'keywords'

/** Change one field of the image's metadata: one undo step, merged while the person types. */
export function setMetadataField(editor: ForgeEditor, field: EditableField, value: string, label: string): boolean {
  const p = editor.payload
  if (!p || !editor.canEdit) return false
  const before: ForgeMetadata = p.metadata ?? { title: '', creator: '', copyright: '', description: '', keywords: [] }
  const after: ForgeMetadata =
    field === 'keywords'
      ? {
          ...before,
          keywords: value
            .split(',')
            .map((k) => k.trim())
            .filter(Boolean),
        }
      : { ...before, [field]: value }
  if (JSON.stringify(after) === JSON.stringify(before)) return false
  return editor.applyMerging({ op: 'doc', before: { metadata: p.metadata }, after: { metadata: after } }, label, `metadata:${field}`)
}
