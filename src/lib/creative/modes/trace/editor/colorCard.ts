import { nid } from '@/lib/id'
import { orderKeysAfter } from '../../../object/node'
import { nextOrderIn } from '../../../object/tree'
import { translation } from '../../../object/transform'
import { srgb, type CreativeColor } from '../../../services/color'
import {
  chromaticityDisplay,
  D65_XY,
  P3_PRIMARIES,
  SPECTRAL_LOCUS,
  spectralResponses,
  SRGB_PRIMARIES,
  textOn,
  type ColorReader,
  type ColorReading,
  type SwatchMatch,
} from '../../../services/colorReading'
import { richFromPlain } from '../../../services/richText'
import { ellipseGeometry, polygonGeometry, rectGeometry, type PathGeometry } from '../geometry/path'
import { shapeGeometry, type ShapeParams } from '../geometry/shapes'
import { basicAppearance } from '../model/appearance'
import { objectSelection } from '../model/selection'
import { drawingParent } from './pathOps'
import type { TraceEditor } from './editor'
import { groupObject, pathObject, textObject } from '../model/document'
import type { TracePatch } from '../model/patch'
import type { Appearance, GradientPaint, TraceObject, TracePayload } from '../model/types'

/**
 * A color card, placed in the drawing (26.16) — what Color Picker Pro's
 * "Generate card" made in Illustrator, made here from the picker: the color as
 * a rounded card, its values and the nearest swatches of the project's own
 * libraries in black or white, whichever reads, and, if asked, its place on
 * the CIE 1931 diagram and its spectral responses. One group, one step to
 * undo — where the plugin, without undo grouping in Illustrator's scripting,
 * left a step per item.
 */

export interface ColorCardWords {
  primary: string
  libraries: string
  diagram: string
  responses: string
  /** The models' short names, as the picker shows them. */
  models: { hex: string; rgb: string; hsb: string; cmyk: string; css: string; lab: string; oklch: string; xy: string }
  legend: { led: string; cone: string; cie: string }
  deltaE: (d: string) => string
  wavelength: string
}

export interface ColorCardInput {
  color: CreativeColor
  reading: ColorReading
  matches: readonly SwatchMatch[]
  diagram: boolean
  responses: boolean
}

const W = 340
const PAD = 24
const LINE = 24
const VALUE_X = 110

const fixed = (v: number, digits: number) => (Math.abs(v) < Math.pow(10, -digits) / 2 ? 0 : v).toFixed(digits)

/** The rows of values the card states, in the picker's order; a model with no value is left out. */
export function cardRows(reading: ColorReading, words: ColorCardWords): [string, string][] {
  const rows: [string, string][] = []
  if (reading.hex) rows.push([words.models.hex, reading.hex])
  if (reading.rgb255) rows.push([words.models.rgb, reading.rgb255.join(', ')])
  if (reading.hsb) rows.push([words.models.hsb, `${fixed(reading.hsb[0], 0)}°, ${fixed(reading.hsb[1], 0)}%, ${fixed(reading.hsb[2], 0)}%`])
  if (reading.cmyk) rows.push([words.models.cmyk, reading.cmyk.map((v) => `${fixed(v, 0)}%`).join(', ')])
  if (reading.css) rows.push([words.models.css, reading.css])
  if (reading.lab) rows.push([words.models.lab, reading.lab.map((v) => fixed(v, 1)).join(', ')])
  if (reading.oklch) rows.push([words.models.oklch, `${fixed(reading.oklch[0], 3)} ${fixed(reading.oklch[1], 3)} ${fixed(reading.oklch[2], 1)}`])
  if (reading.xy) rows.push([words.models.xy, `${fixed(reading.xy[0], 4)}, ${fixed(reading.xy[1], 4)}`])
  return rows
}

/**
 * The card's objects, its group first, with its top-left at `at`. Returns
 * the insert patch and the group's id, for the selection to land on.
 */
export function colorCardPatch(
  payload: TracePayload,
  parentId: string,
  at: { x: number; y: number },
  input: ColorCardInput,
  words: ColorCardWords,
  reader?: ColorReader,
): { patch: TracePatch; groupId: string } {
  const groupId = nid('obj')
  const children: TraceObject[] = []
  const ink: CreativeColor = textOn(input.reading) === 'black' ? srgb(0, 0, 0) : srgb(1, 1, 1)
  const inkLook = basicAppearance(ink, null)
  let y = at.y + PAD

  const text = (value: string, x: number, baseline: number, size: number, weight = 400, name = value) =>
    children.push(
      textObject({
        name,
        parentId: groupId,
        order: '',
        kind: 'point',
        // in the order the loader writes them, so a card saves byte for byte as it reloads
        content: richFromPlain(value, { weight, size }),
        appearance: inkLook,
        transform: translation(x, baseline),
      }),
    )
  const path = (name: string, geometry: PathGeometry, appearance: Appearance, shape?: ShapeParams) => {
    const object = pathObject({ parentId: groupId, order: '', geometry, appearance, name })
    children.push(shape ? { ...object, domain: { ...(object.domain as object), shape } as TraceObject['domain'] } : object)
  }

  // the values
  text(words.primary, at.x + PAD, y + 18, 18, 700)
  y += 40
  for (const [label, value] of cardRows(input.reading, words)) {
    text(label, at.x + PAD, y + 14, 13, 700)
    text(value, at.x + VALUE_X, y + 14, 13)
    y += LINE
  }

  // the person's own libraries
  if (input.matches.length) {
    y += 12
    text(words.libraries, at.x + PAD, y + 18, 18, 700)
    y += 36
    for (const m of input.matches) {
      const chip: ShapeParams = { kind: 'rect', x: at.x + PAD, y, width: 40, height: 20, radii: [6, 6, 6, 6] }
      path(m.swatch.name, shapeGeometry(chip), basicAppearance(m.swatch.color, ink, { width: 1 }), chip)
      text(`${m.swatch.name}${m.swatch.group ? ` · ${m.swatch.group}` : ''} · ${words.deltaE(fixed(m.deltaE, 1))}`, at.x + PAD + 52, y + 15, 12)
      y += 30
    }
  }

  // the chromaticity diagram
  if (input.diagram && input.reading.xy) {
    y += 12
    text(words.diagram, at.x + PAD, y + 18, 18, 700)
    y += 34
    const plotW = W - PAD * 2
    const plotH = 230
    const map = (x: number, cy: number) => ({ x: at.x + PAD + (x / 0.8) * plotW, y: y + plotH - (cy / 0.9) * plotH })
    path(words.diagram, rectGeometry(at.x + PAD, y, plotW, plotH), basicAppearance(srgb(1, 1, 1), null))
    const locus = SPECTRAL_LOCUS.map(([, x, cy]) => map(x, cy))
    const xs = locus.map((p) => p.x)
    const ys = locus.map((p) => p.y)
    const box = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
    const unit = (p: { x: number; y: number }) => ({ x: (p.x - box.x) / box.w, y: (p.y - box.y) / box.h })
    const white = map(D65_XY[0], D65_XY[1])
    // the eye's colours as a freeform gradient: one at every point of the locus, white at D65
    const fill: GradientPaint = {
      type: 'gradient',
      gradient: {
        kind: 'freeform',
        stops: [
          { offset: 0, color: srgb(1, 1, 1) },
          { offset: 1, color: srgb(1, 1, 1) },
        ],
        interpolation: 'oklab',
        angle: 0,
        points: [
          ...SPECTRAL_LOCUS.map(([, x, cy]) => ({ ...unit(map(x, cy)), color: srgb(...chromaticityDisplay(x, cy)), spread: 0.35 })),
          { ...unit(white), color: srgb(1, 1, 1), spread: 0.6 },
        ],
      },
      origin: { x: 0, y: 0.5 },
      end: { x: 1, y: 0.5 },
    }
    path(`${words.diagram} · CIE 1931`, polygonGeometry(locus), { items: [{ id: nid('app'), kind: 'fill', paint: fill, opacity: 1, blend: 'normal', visible: true }], opacity: 1, blend: 'normal' })
    path('CIE 1931', polygonGeometry(locus), basicAppearance(null, srgb(0.19, 0.19, 0.19), { width: 1.5 }))
    path('sRGB', polygonGeometry(SRGB_PRIMARIES.map(([x, cy]) => map(x, cy))), basicAppearance(null, srgb(1, 1, 1), { width: 2 }))
    path('Display P3', polygonGeometry(P3_PRIMARIES.map(([x, cy]) => map(x, cy))), basicAppearance(null, srgb(0.19, 0.19, 0.19), { width: 1, dash: [4, 3] }))
    path('D65', ellipseGeometry(white.x, white.y, 2.5, 2.5), basicAppearance(srgb(0.19, 0.19, 0.19), null))
    const m = map(input.reading.xy[0], input.reading.xy[1])
    path('·', ellipseGeometry(m.x, m.y, 6, 6), basicAppearance(srgb(1, 1, 1), srgb(0.13, 0.13, 0.13), { width: 1.5 }))
    path('·', ellipseGeometry(m.x, m.y, 3, 3), basicAppearance(input.color, null))
    y += plotH + 8
    text(`x ${fixed(input.reading.xy[0], 4)}  y ${fixed(input.reading.xy[1], 4)}`, at.x + PAD, y + 12, 11)
    y += 22
  }

  // the spectral responses
  const responses = input.responses ? spectralResponses(input.color, reader, 10) : null
  if (responses) {
    y += 12
    text(words.responses, at.x + PAD, y + 18, 18, 700)
    y += 34
    const left = at.x + PAD + 24
    const plotW = W - PAD * 2 - 24
    const plotH = 160
    const first = responses.wavelengths[0]
    const last = responses.wavelengths[responses.wavelengths.length - 1]
    const px = (w: number) => left + ((w - first) / (last - first)) * plotW
    const py = (v: number) => y + plotH - (Math.min(responses.max, Math.max(0, v)) / responses.max) * plotH
    path(words.responses, rectGeometry(left, y, plotW, plotH), basicAppearance(srgb(1, 1, 1), null))
    for (const w of [400, 450, 500, 550, 600, 650, 700]) {
      path(`${w} nm`, polygonGeometry([{ x: px(w), y }, { x: px(w), y: y + plotH }], false), basicAppearance(null, srgb(0.78, 0.78, 0.78), { width: 0.45 }))
    }
    path('axes', polygonGeometry([{ x: left, y }, { x: left, y: y + plotH }, { x: left + plotW, y: y + plotH }], false), basicAppearance(null, srgb(0.13, 0.13, 0.13), { width: 1.2 }))
    const CHANNEL = { r: srgb(0.93, 0.17, 0.17), g: srgb(0.06, 0.65, 0.29), b: srgb(0.19, 0.34, 0.72) }
    const DASH: Record<string, number[]> = { led: [2, 3], cone: [7, 5], cie: [] }
    for (const curve of responses.curves) {
      path(
        curve.id,
        polygonGeometry(curve.values.map((v, i) => ({ x: px(responses.wavelengths[i]), y: py(v) })), false),
        basicAppearance(null, CHANNEL[curve.channel], { width: 1.7, dash: DASH[curve.family] }),
      )
    }
    y += plotH + 8
    text(`${words.wavelength} · ${words.legend.led} ··· ${words.legend.cone} - - ${words.legend.cie} —`, at.x + PAD, y + 12, 9)
    y += 22
  }

  y += PAD - 8
  const height = y - at.y
  const card: ShapeParams = { kind: 'rect', x: at.x, y: at.y, width: W, height, radii: [20, 20, 20, 20] }
  const background = pathObject({ parentId: groupId, order: '', geometry: shapeGeometry(card), appearance: basicAppearance(input.color, null), name: input.reading.hex ?? words.primary })
  const ordered = [{ ...background, domain: { ...(background.domain as object), shape: card } as TraceObject['domain'] }, ...children]
  const keys = orderKeysAfter(null, ordered.length)
  const group: TraceObject = { ...groupObject(`${words.primary} ${input.reading.hex ?? ''}`.trim(), parentId, nextOrderIn(payload.tree, parentId)), id: groupId }
  return {
    patch: { op: 'insert', objects: [group, ...ordered.map((o, i) => ({ ...o, order: keys[i] }))] },
    groupId,
  }
}

/**
 * Place a color card in the middle of the view, where a new path would go,
 * and select it — one step to undo. Null when there is nowhere to draw.
 */
export function insertColorCard(editor: TraceEditor, input: ColorCardInput, words: ColorCardWords, label: string, reader?: ColorReader): string | null {
  const payload = editor.payload
  if (!payload) return null
  const parentId = drawingParent(payload, editor.selection)
  if (!parentId) return null
  const view = editor.visibleRect()
  const at = { x: Math.round(view.x + view.width / 2 - W / 2), y: Math.round(view.y + Math.max(16, view.height / 2 - 260)) }
  const { patch, groupId } = colorCardPatch(payload, parentId, at, input, words, reader)
  return editor.commit(patch, label, { selection: objectSelection([groupId]) }) ? groupId : null
}
