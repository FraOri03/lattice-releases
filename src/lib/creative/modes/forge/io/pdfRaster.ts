import { name, PdfContent, PdfWriter, ref, text } from '../../../services/pdf/pdfWriter'
import type { ForgeLayer } from '../model/types'
import type { PixelRect, TilePixels } from '../raster/tiles'
import { PdfVectors } from './pdfVectors'

/**
 * A PDF of the picture (28.13): one page the size the image is meant to print at
 * (its pixels over its resolution, in points), the picture on it as an image
 * XObject in the **document's colour space** — an `ICCBased` colour space with
 * the working space's profile as its stream, so a reader colour-manages it as the
 * document is — its alpha as a soft mask, Flate-compressed by the shared PDF
 * writer (26.12), the same one Trace's PDF is made by.
 *
 * Text and shapes over the picture are drawn over it as vectors (`pdfVectors.ts`);
 * what is under pixels is in them by the time it gets here. No PDF/X output intent,
 * no CMYK: those are the print path's, which this hands pixels to and does not
 * replace.
 */

export interface PdfRasterOptions {
  /** Straight RGBA, `width × height × 4`, at the depth. */
  pixels: TilePixels
  width: number
  height: number
  depth: 8 | 16
  ppi: number
  /** The profile the pixels are in, embedded as the image's colour space. */
  icc?: Uint8Array | null
  /** What the Info dictionary says. Neither given writes no Info dictionary at all: the metadata policy `none`. */
  title?: string
  producer?: string
  /** Layers drawn over the picture as vectors, bottom first, and the document's rectangle the page shows. */
  vectors?: { layers: readonly ForgeLayer[]; crop: PixelRect; color: (hex: string) => readonly number[]; subsetWasm?: () => Promise<ArrayBuffer> }
  /** The picture has nothing in it: only the vectors are written. */
  empty?: boolean
}

export async function encodePdfRaster(options: PdfRasterOptions): Promise<Uint8Array> {
  const { pixels, width, height, depth } = options
  const bytes = depth === 16 ? 2 : 1
  const rgb = new Uint8Array(width * height * 3 * bytes)
  const alpha = new Uint8Array(width * height * bytes)
  let anyAlpha = false
  const max = depth === 16 ? 65535 : 255
  for (let i = 0; i < width * height; i++) {
    for (let c = 0; c < 3; c++) {
      const v = pixels[i * 4 + c]
      if (depth === 16) {
        rgb[(i * 3 + c) * 2] = v >> 8
        rgb[(i * 3 + c) * 2 + 1] = v & 255
      } else rgb[i * 3 + c] = v
    }
    const a = pixels[i * 4 + 3]
    if (a < max) anyAlpha = true
    if (depth === 16) {
      alpha[i * 2] = a >> 8
      alpha[i * 2 + 1] = a & 255
    } else alpha[i] = a
  }
  const w = new PdfWriter()
  const catalog = w.reserve()
  const pages = w.reserve()
  const page = w.reserve()
  const info = options.title || options.producer ? w.reserve() : null
  const pageWidth = (width * 72) / Math.max(1, options.ppi)
  const pageHeight = (height * 72) / Math.max(1, options.ppi)
  const icc = options.icc ? w.stream({ N: 3, Alternate: name('DeviceRGB') }, options.icc) : null
  const space = icc ? [name('ICCBased'), ref(icc)] : name('DeviceRGB')
  const mask = anyAlpha && !options.empty ? w.stream({ Type: name('XObject'), Subtype: name('Image'), Width: width, Height: height, ColorSpace: name('DeviceGray'), BitsPerComponent: depth }, alpha) : null
  const image = options.empty ? null : w.stream(
    {
      Type: name('XObject'),
      Subtype: name('Image'),
      Width: width,
      Height: height,
      ColorSpace: space,
      BitsPerComponent: depth,
      ...(mask ? { SMask: ref(mask) } : {}),
    },
    rgb,
  )
  const content = new PdfContent()
  if (image) content.save().transform([pageWidth, 0, 0, pageHeight, 0, 0]).xobject('Im0').restore()
  let drawn: PdfVectors | null = null
  const v = options.vectors
  if (v?.layers.length) {
    drawn = new PdfVectors({ writer: w, space, color: v.color, subsetWasm: v.subsetWasm, box: [v.crop.x, v.crop.y, v.crop.width, v.crop.height] })
    // the page from here is the document: its pixels, y down, the crop's corner at the page's top left
    content.save().transform([pageWidth / v.crop.width, 0, 0, -pageHeight / v.crop.height, (-v.crop.x * pageWidth) / v.crop.width, pageHeight + (v.crop.y * pageHeight) / v.crop.height])
    for (const layer of v.layers) drawn.layer(content, layer)
    content.restore()
    await drawn.finish()
  }
  const xobjects = { ...(image ? { Im0: ref(image) } : {}), ...Object.fromEntries(Object.entries(drawn?.formResources() ?? {}).map(([k, id]) => [k, ref(id)])) }
  // the page's transparency is blended in the picture's own space, as the document's is
  w.add(
    { Type: name('Page'), Parent: ref(pages), MediaBox: [0, 0, pageWidth, pageHeight], Group: { S: name('Transparency'), CS: space }, Resources: { XObject: xobjects, ...(drawn?.resources() ?? {}) }, Contents: ref(w.stream({}, content.toString())) },
    page,
  )
  w.add({ Type: name('Pages'), Kids: [ref(page)], Count: 1 }, pages)
  w.add({ Type: name('Catalog'), Pages: ref(pages) }, catalog)
  if (info) w.add({ ...(options.title ? { Title: text(options.title) } : {}), ...(options.producer ? { Producer: text(options.producer) } : {}) }, info)
  // 16 bits a component needs PDF 1.5
  return w.finish(catalog, info, '1.6')
}
