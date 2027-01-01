import { creativeExports, type ExportDescriptor, type ExportOptionSchema, type FidelityNote } from '../../../services/exportPipeline'
import { RGB_WORKING_SPACES, type RgbWorkingSpace } from '../../../services/colorManagement'
import { knownEncoder, probeEncoder } from '../../../services/rasterEncode'
import type { ForgePayload } from '../model/types'
import { FORGE_MODE_ID } from '../model/types'
import type { TileStore } from '../raster/tileStore'
import { DOCUMENT_TARGET, forgeTargets, isolateLayer, isSliceTarget, SELECTION_TARGET, sliceOf } from './exportScope'
import { splitVectors } from './exportVectors'
import { DEFAULT_METADATA_POLICY, METADATA_POLICIES, type MetadataPolicy } from './metadata'
import { RESAMPLINGS } from '../raster/resample'
import { exportBytes, fileDepth, fileSize, fileSpace, MAX_EXPORT_BYTES, resamplingFor, SCALES, type DepthChoice, type ResamplingChoice, type SpaceChoice } from './exportChoices'

/**
 * Forge's exports (28.12, 28.13), through the shared dialogue and job tray (25.5,
 * 26.12): PNG, JPEG, WebP, AVIF, TIFF and a PDF of the composited image —
 * or of one layer, a slice, or the selection's box — in its colour space with the
 * profile embedded, at 16 bits where the format has them, with **what happens to
 * its metadata an option** of every format that keeps any (#170: "stripping on
 * export must be available and its default stated").
 *
 * Presets, the file names and exporting several targets at once are the shared
 * dialogue's, which every environment's formats get by declaring their options
 * and their targets here.
 *
 * What the file will **lose** is said before it is made (`forgeExportNotes`), and
 * `docs/file-formats.md` holds the table of it, which a test checks against the
 * notes.
 */

/** What an export needs: the document, and the tiles its ids name. */
export interface ForgeExportSource {
  payload: ForgePayload
  store: TileStore
}

export type ForgeRasterFormat = 'png' | 'jpeg' | 'webp' | 'avif' | 'tiff' | 'pdf'

export const FORGE_FORMATS: readonly ForgeRasterFormat[] = ['png', 'jpeg', 'webp', 'avif', 'tiff', 'pdf']

/** What each format can keep: the table `docs/file-formats.md` prints, and what the notes are computed from. */
export interface FormatFacts {
  mime: string
  extension: string
  /** Bits a channel the format can hold. */
  depths: readonly (8 | 16)[]
  alpha: boolean
  /** Carries an embedded ICC profile (AVIF carries its colour another way, and is written in sRGB). */
  profile: boolean
  /** Which metadata it keeps: everything the policy allows, the XMP packet alone, the title, or nothing. */
  metadata: 'all' | 'xmp' | 'title' | 'none'
  /** Quality is lossy compression's; TIFF has its own compression choice. */
  lossy: boolean
}

export const FORMAT_FACTS: Readonly<Record<ForgeRasterFormat, FormatFacts>> = {
  png: { mime: 'image/png', extension: 'png', depths: [8, 16], alpha: true, profile: true, metadata: 'all', lossy: false },
  jpeg: { mime: 'image/jpeg', extension: 'jpg', depths: [8], alpha: false, profile: true, metadata: 'all', lossy: true },
  webp: { mime: 'image/webp', extension: 'webp', depths: [8], alpha: true, profile: true, metadata: 'all', lossy: true },
  avif: { mime: 'image/avif', extension: 'avif', depths: [8], alpha: true, profile: false, metadata: 'none', lossy: true },
  tiff: { mime: 'image/tiff', extension: 'tif', depths: [8, 16], alpha: true, profile: true, metadata: 'xmp', lossy: false },
  pdf: { mime: 'application/pdf', extension: 'pdf', depths: [8, 16], alpha: true, profile: true, metadata: 'title', lossy: false },
}

const METADATA_OPTION: ExportOptionSchema = {
  kind: 'select',
  id: 'metadata',
  labelKey: 'forge.export.option.metadata',
  default: DEFAULT_METADATA_POLICY,
  options: METADATA_POLICIES.map((p) => ({ value: p, labelKey: `forge.export.metadata.${p}`, hintKey: `forge.export.metadata.${p}Hint` })),
}

function policyOf(options: Record<string, unknown>): MetadataPolicy {
  return METADATA_POLICIES.includes(options.metadata as MetadataPolicy) ? (options.metadata as MetadataPolicy) : DEFAULT_METADATA_POLICY
}

const spaceChoice = (options: Record<string, unknown>): SpaceChoice => RGB_WORKING_SPACES.find((s) => s === options.colorSpace) ?? 'document'
const depthChoice = (options: Record<string, unknown>): DepthChoice => (options.depth === '8' ? '8' : 'auto')
const scaleOf = (options: Record<string, unknown>): number => SCALES.find((s) => String(s) === String(options.scale)) ?? 1
const resamplingOf = (options: Record<string, unknown>): ResamplingChoice => RESAMPLINGS.find((m) => m === options.resampling) ?? 'auto'
const targetOf = (options: Record<string, unknown>): string => (typeof options.target === 'string' ? options.target : DOCUMENT_TARGET)

const liveLayers = (payload: ForgePayload): number => Object.values(payload.tree.objects).filter((l) => l.domain.type === 'forge.text' || l.domain.type === 'forge.shape').length
const keepsVectors = (format: ForgeRasterFormat, options: Record<string, unknown>): boolean => format === 'pdf' && options.vectors !== false

/** What this export changes, said before it runs. */
export function forgeExportNotes(source: ForgeExportSource, format: ForgeRasterFormat, options: Record<string, unknown>): FidelityNote[] {
  const { payload } = source
  const facts = FORMAT_FACTS[format]
  const notes: FidelityNote[] = []
  // said before the export, not found out by it
  if (format !== 'tiff' && format !== 'pdf' && knownEncoder(format) === false) notes.push({ key: 'forge.export.note.noEncoder', severity: 'lost', blocks: true })
  const target = targetOf(options)
  // what is in the file: the whole picture, the box of a selection, or one layer and what is in it
  const shown = target !== DOCUMENT_TARGET && target !== SELECTION_TARGET && !isSliceTarget(target) ? (isolateLayer(payload, target) ?? payload) : payload
  // a PDF keeps the text and shapes over the picture as they are: the rest is what is flattened
  const flat = keepsVectors(format, options) ? splitVectors(shown).raster : shown
  const layers = Object.keys(flat.tree.objects).length
  if (layers > 1) notes.push({ key: 'forge.export.note.layers', severity: 'degrades', count: layers })
  const live = liveLayers(flat)
  if (live) notes.push(keepsVectors(format, options) ? { key: 'forge.export.note.liveUnder', severity: 'degrades', count: live } : { key: 'forge.export.note.live', severity: 'degrades' })
  if (target === SELECTION_TARGET) notes.push({ key: 'forge.export.note.selection', severity: 'degrades' })
  const rgb = (payload.color as ForgePayload['color'] | undefined)?.rgb
  const depth = fileDepth(format, payload.depth, depthChoice(options))
  if (payload.depth === 16 && depth === 8) notes.push({ key: 'forge.export.note.depth', severity: 'degrades' })
  // a size other than the picture's own resamples every pixel; one too large to make is said, and stops the export before it starts
  const scale = scaleOf(options)
  if (scale !== 1) notes.push({ key: 'forge.export.note.resample', severity: 'degrades', values: { percent: Math.round(scale * 100), method: resamplingFor(resamplingOf(options), scale) } })
  // the box of a selection is read when the export runs; the picture and a layer are the canvas
  if (target !== SELECTION_TARGET) {
    const box = sliceOf(payload, target) ?? payload.canvas
    const size = fileSize(box.width, box.height, scale)
    if (exportBytes(size.width, size.height, depth) > MAX_EXPORT_BYTES) notes.push({ key: 'forge.export.note.tooLarge', severity: 'lost', blocks: true, values: { size: `${size.width} × ${size.height}` } })
  }
  // a conversion is said first, and by what it is from and to: never silent (25.6)
  if (rgb) {
    const space = fileSpace(format, rgb, spaceChoice(options))
    if (space !== rgb) notes.push({ key: 'forge.export.note.convert', severity: 'degrades', values: { from: rgb, to: space } })
  }
  if (!facts.alpha || options.background === 'white') notes.push({ key: 'forge.export.note.transparency', severity: 'degrades' })
  const policy = policyOf(options)
  const m = payload.metadata
  const wantsMeta = !!m && !!(m.location || m.camera || m.lens || m.exposure || m.taken || m.title || m.creator || m.copyright || m.description)
  if (facts.metadata === 'none') {
    if (wantsMeta) notes.push({ key: 'forge.export.note.noMetadata', severity: 'lost' })
    return notes
  }
  if (facts.metadata === 'title' && policy !== 'none') {
    // the title is written under every policy but `none`, and nothing else is: the credit, camera and location are the notes
    if (m && (m.location || m.camera || m.lens || m.exposure || m.taken || m.creator || m.copyright || m.description)) notes.push({ key: 'forge.export.note.pdfMetadata', severity: 'lost' })
    return notes
  }
  // below, what the policy leaves out of a format that keeps the metadata at all; `none` strips a PDF's title too, so it reads the same
  if (m?.location && policy !== 'all') notes.push({ key: 'forge.export.note.location', severity: 'lost' })
  if ((m?.camera || m?.lens || m?.exposure || m?.taken) && (policy === 'none' || policy === 'copyright')) notes.push({ key: 'forge.export.note.camera', severity: 'lost' })
  if ((m?.title || m?.creator || m?.copyright || m?.description) && policy === 'none') notes.push({ key: 'forge.export.note.credit', severity: 'lost' })
  // a TIFF keeps the XMP packet, which carries the credit and the description; EXIF's camera block is JPEG's, PNG's and WebP's
  if (facts.metadata === 'xmp' && (m?.camera || m?.lens || m?.exposure || m?.taken) && policy !== 'none' && policy !== 'copyright') notes.push({ key: 'forge.export.note.tiffExif', severity: 'lost' })
  return notes
}

function raster(format: ForgeRasterFormat): ExportDescriptor<ForgeExportSource> {
  const facts = FORMAT_FACTS[format]
  const options: ExportOptionSchema[] = []
  // every format that keeps any metadata offers what happens to it: stripping must be available, its default stated
  if (facts.metadata !== 'none') options.push(METADATA_OPTION)
  if (facts.alpha && format !== 'pdf')
    options.push({
      kind: 'select',
      id: 'background',
      labelKey: 'forge.export.option.background',
      default: 'transparent',
      options: [
        { value: 'transparent', labelKey: 'forge.export.background.transparent' },
        { value: 'white', labelKey: 'forge.export.background.white' },
      ],
    })
  if (format !== 'avif')
    options.push({
      kind: 'select',
      id: 'colorSpace',
      labelKey: 'forge.export.option.colorSpace',
      default: 'document',
      options: [{ value: 'document', labelKey: 'forge.export.colorSpace.document', hintKey: 'forge.export.colorSpace.documentHint' }, ...RGB_WORKING_SPACES.map((s: RgbWorkingSpace) => ({ value: s, labelKey: `forge.spaces.${s}` }))],
    })
  if (facts.depths.length > 1)
    options.push({
      kind: 'select',
      id: 'depth',
      labelKey: 'forge.export.option.depth',
      default: 'auto',
      options: [
        { value: 'auto', labelKey: 'forge.export.depth.auto', hintKey: 'forge.export.depth.autoHint' },
        { value: '8', labelKey: 'forge.export.depth.eight' },
      ],
    })
  options.push({
    kind: 'select',
    id: 'scale',
    labelKey: 'forge.export.option.scale',
    default: '1',
    options: SCALES.map((s) => ({ value: String(s), labelKey: `forge.export.scale.x${String(s).replace('.', '')}`, hintKey: 'forge.export.scale.hint' })),
  })
  options.push({
    kind: 'select',
    id: 'resampling',
    labelKey: 'forge.export.option.resampling',
    default: 'auto',
    when: { option: 'scale', is: SCALES.filter((s) => s !== 1).map(String) },
    options: [{ value: 'auto', labelKey: 'forge.export.resampling.auto', hintKey: 'forge.export.resampling.autoHint' }, ...RESAMPLINGS.map((m) => ({ value: m, labelKey: `forge.export.resampling.${m}` }))],
  })
  if (format === 'tiff')
    options.push({
      kind: 'select',
      id: 'compression',
      labelKey: 'forge.export.option.compression',
      default: 'deflate',
      options: [
        { value: 'deflate', labelKey: 'forge.export.compression.deflate', hintKey: 'forge.export.compression.deflateHint' },
        { value: 'none', labelKey: 'forge.export.compression.none' },
      ],
    })
  if (format === 'pdf') options.push({ kind: 'toggle', id: 'vectors', labelKey: 'forge.export.option.vectors', default: true })
  if (facts.lossy) options.push({ kind: 'number', id: 'quality', labelKey: 'forge.export.option.quality', default: 90, min: 1, max: 100, step: 1 })
  const choices = (chosen: Record<string, unknown>) => ({
    format,
    policy: policyOf(chosen),
    background: chosen.background === 'white' || format === 'jpeg' ? ('white' as const) : ('transparent' as const),
    quality: (typeof chosen.quality === 'number' ? chosen.quality : 90) / 100,
    space: spaceChoice(chosen),
    depth: depthChoice(chosen),
    compression: chosen.compression === 'none' ? ('none' as const) : ('deflate' as const),
    scale: scaleOf(chosen),
    resampling: resamplingOf(chosen),
    target: targetOf(chosen),
    vectors: chosen.vectors !== false,
  })
  return {
    modeId: FORGE_MODE_ID,
    reportsProgress: true,
    // a picture and its layers, not artboards and objects
    words: { pages: 'forge.export.words.pages', assets: 'forge.export.words.assets' },
    options,
    // text and the faces it names must be in before what the export will lose can be told
    prepare: async (source) => {
      const { prepareText } = await import('../computed/textEngine')
      await prepareText(source.payload)
      if (format !== 'tiff' && format !== 'pdf') await probeEncoder(format)
    },
    targets: (source, context) => forgeTargets(source.payload, context?.selection ?? [], { document: 'Image', selection: 'Selection' }),
    // a job reads the document's tiles after its editor has closed
    hold: (source) => source.store.lease(),
    estimate: async (source, chosen, signal) => {
      const { estimateExport } = await import('./exportRun')
      return estimateExport(source, { ...choices(chosen), signal })
    },
    fidelity: (source, chosen) => forgeExportNotes(source, format, chosen),
    format: {
      id: `forge.${format}`,
      labelKey: `forge.export.${format}`,
      extension: facts.extension,
      mimeType: facts.mime,
      async run(source, chosen, signal, progress) {
        // the encoders load when an export runs
        const [{ exportRaster }, { subsetWasm }] = await Promise.all([import('./exportRun'), import('../../../services/subsetWasm')])
        try {
          const bytes = await exportRaster(source, { ...choices(chosen), subsetWasm, signal, progress: (f) => progress?.(f) })
          return new Blob([bytes as BlobPart], { type: facts.mime })
        } catch (e) {
          // a refusal the encoders give, as a failure the jobs tray can say in the reader's words
          const named = e as { name?: string; reason?: string; messageKey?: string }
          if (named.name === 'RasterEncodeError' && named.reason) throw Object.assign(new Error(named.reason), { messageKey: `forge.export.error.${named.reason}` })
          throw e
        }
      },
    },
  }
}

export const FORGE_EXPORTS: readonly ExportDescriptor<ForgeExportSource>[] = FORGE_FORMATS.map(raster)

/** Offer Forge's formats to the shared dialogue. Idempotent. */
export function registerForgeExports(): void {
  for (const d of FORGE_EXPORTS) if (!creativeExports.get(d.format.id)) creativeExports.register(d as ExportDescriptor)
}
