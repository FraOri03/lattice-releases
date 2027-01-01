import { escapeMarkup as esc } from '@/lib/escapeMarkup'
import { linesOf, type TextLine, type TextRun } from '@/lib/present/richtext'
import { capturePages, type CaptureMode } from './capture'
import type {
  ChartComponent,
  PitchAsset,
  PitchBody,
  PitchComponent,
  TableComponent,
  TextComponent,
} from './model'
import { sceneStateAt, type ResolvedComponent } from './steps'

/**
 * Pitch → PPTX (43.4).
 *
 * PowerPoint is a static format with its own idea of animation, so each scene
 * becomes one slide at its captured step (by default every build shown, the
 * way PDF does it). What PowerPoint can hold natively stays editable there:
 * text as text with its runs and bullets, shapes as shapes, tables as tables,
 * charts as chart parts carrying their numbers. What it cannot — a custom
 * block, a 3D scene, a video — becomes its declared fallback, and every such
 * substitution is listed in the report the export dialog shows.
 *
 * The stage is 1920 × 1080 px on a 13.333 × 7.5 in slide: 6350 EMU and half
 * a point per stage pixel.
 */

const EMU = 6350
const PT = 0.5

export type PptxNoteCode =
  | 'video-poster'
  | 'video-dropped'
  | 'audio-dropped'
  | 'custom-fallback'
  | 'custom-dropped'
  | 'image-missing'
  | 'image-format'
  | 'step-captured'
  /** a gallery, control, tabs or hotspot kept the state the deck saved (43.9) */
  | 'interactive-state'
  /** a map became its picture and a list of its places (43.10) */
  | 'map-flattened'

export interface PptxNote {
  code: PptxNoteCode
  sceneId: string
  componentId?: string
}

export interface PptxOptions {
  /** which step each slide shows; default `declared` (the scene's print step, else final) */
  mode?: CaptureMode
  /** the bytes of an asset; defaults to fetching its `src` */
  loadAsset?: (asset: PitchAsset) => Promise<Blob | undefined>
  /** turn a picture PowerPoint cannot read (WebP, SVG…) into PNG */
  toPng?: (blob: Blob) => Promise<Blob | undefined>
}

const hex6 = (color: string | null | undefined, fallback: string): string => {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})(?:[0-9a-f]{2})?$/i.exec(color ?? '')
  const f = /^#([0-9a-f]{6})/i.exec(fallback)?.[1] ?? '000000'
  if (!m) return f.toUpperCase()
  const v = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1]
  return v.toUpperCase()
}

const emu = (px: number): number => Math.round(px * EMU)

function xfrm(c: { x: number; y: number; w: number; h: number; rotation?: number }, scale = 1, tag = 'a:xfrm'): string {
  const w = c.w * scale
  const h = c.h * scale
  const x = c.x - (w - c.w) / 2
  const y = c.y - (h - c.h) / 2
  const rot = c.rotation ? ` rot="${Math.round(c.rotation * 60000)}"` : ''
  return `<${tag}${rot}><a:off x="${emu(x)}" y="${emu(y)}"/><a:ext cx="${emu(w)}" cy="${emu(h)}"/></${tag}>`
}

const alpha = (opacity: number | undefined): string =>
  opacity !== undefined && opacity < 1 ? `<a:alpha val="${Math.round(Math.max(0, opacity) * 100000)}"/>` : ''

const solid = (color: string, opacity?: number): string =>
  `<a:solidFill><a:srgbClr val="${color}">${alpha(opacity)}</a:srgbClr></a:solidFill>`

/* ---------------- text ---------------- */

function runXml(run: TextRun, t: TextComponent, color: string, font: string): string {
  const s = t.style
  const b = run.bold || s.weight >= 600 ? ' b="1"' : ''
  const i = run.italic || s.italic ? ' i="1"' : ''
  const u = run.underline ? ' u="sng"' : ''
  const spc = s.letterSpacing ? ` spc="${Math.round(s.letterSpacing * s.size * PT * 100)}"` : ''
  return `<a:r><a:rPr lang="en-US" sz="${Math.round(s.size * PT * 100)}"${b}${i}${u}${spc} dirty="0">${solid(color, t.opacity)}<a:latin typeface="${esc(font)}"/></a:rPr><a:t>${esc(run.text)}</a:t></a:r>`
}

function paragraphs(lines: TextLine[], t: TextComponent, color: string, font: string): string {
  const s = t.style
  const algn = s.align === 'center' ? 'ctr' : s.align === 'right' ? 'r' : 'l'
  const lnSpc = `<a:lnSpc><a:spcPct val="${Math.round(s.lineHeight * 100000)}"/></a:lnSpc>`
  return lines
    .map((line) => {
      const indent = line.list ? ` marL="${(line.level + 1) * 342900}" indent="-342900"` : ''
      const bullet = line.list === 'bullet' ? '<a:buChar char="•"/>' : line.list === 'number' ? '<a:buAutoNum type="arabicPeriod"/>' : '<a:buNone/>'
      return `<a:p><a:pPr algn="${algn}"${indent}>${lnSpc}${bullet}</a:pPr>${line.runs.map((r) => runXml(r, t, color, font)).join('')}<a:endParaRPr lang="en-US" sz="${Math.round(s.size * PT * 100)}"/></a:p>`
    })
    .join('')
}

/** The first family of a CSS font stack, which is what PowerPoint wants. */
export const firstFamily = (stack: string | undefined, fallback = 'Calibri'): string =>
  (stack ?? '').split(',')[0]?.trim().replace(/^["']|["']$/g, '') || fallback

function textXml(id: number, t: ResolvedComponent & TextComponent, body: PitchBody): string {
  const s = t.style
  const color = hex6(s.color ?? body.theme.text, body.theme.text)
  const heading = t.variant === 'heading' && body.theme.headingFamily
  const font = firstFamily(s.fontFamily ?? (heading ? body.theme.headingFamily : body.theme.fontFamily))
  let lines = linesOf(t.doc)
  if (!lines.length) lines = t.text.split('\n').map((text) => ({ runs: [{ text }], level: 0 }))
  if (t.citation) lines = [...lines, { runs: [{ text: `— ${t.citation}`, italic: true }], level: 0 }]
  const anchor = s.valign === 'middle' ? 'ctr' : s.valign === 'bottom' ? 'b' : 't'
  const inset = emu(s.padding)
  const bodyPr = `<a:bodyPr wrap="square" lIns="${inset}" tIns="${inset}" rIns="${inset}" bIns="${inset}" anchor="${anchor}" rtlCol="0"><a:noAutofit/></a:bodyPr>`
  // a callout (43.8) is PowerPoint's own callout shape, filled, with its pointer where ours is
  const geom = t.box ? calloutGeometry(t, body) : '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/>'
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(t.name ?? `Text ${id}`)}"/><p:cNvSpPr${t.box ? '' : ' txBox="1"'}/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(t, t.scale)}${geom}</p:spPr><p:txBody>${bodyPr}<a:lstStyle/>${paragraphs(lines, t, color, font)}</p:txBody></p:sp>`
}

/** A text box with plain lines — metrics, audio labels, text fallbacks. */
function plainBox(id: number, c: ResolvedComponent, lines: { text: string; size: number; bold?: boolean; muted?: boolean }[], body: PitchBody): string {
  const font = firstFamily(body.theme.fontFamily)
  const paras = lines
    .map((l) => {
      const color = hex6(l.muted ? body.theme.textMuted : body.theme.text, '#1f1f24')
      return `<a:p><a:r><a:rPr lang="en-US" sz="${Math.round(l.size * PT * 100)}"${l.bold ? ' b="1"' : ''} dirty="0">${solid(color, c.opacity)}<a:latin typeface="${esc(font)}"/></a:rPr><a:t>${esc(l.text)}</a:t></a:r></a:p>`
    })
    .join('')
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(c.name ?? `Text ${id}`)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(c, c.scale)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`
}

/* ---------------- shapes, tables, charts ---------------- */

function calloutGeometry(t: ResolvedComponent & TextComponent, body: PitchBody): string {
  const box = t.box!
  const fill = solid(hex6(box.fill ?? body.theme.surface, '#f4f4f5'), t.opacity)
  if (box.tail === 'none') {
    const adj = Math.round(Math.min(50000, (box.radius / Math.max(1, Math.min(t.w, t.h))) * 100000))
    return `<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val ${adj}"/></a:avLst></a:prstGeom>${fill}<a:ln><a:noFill/></a:ln>`
  }
  // the pointer's tip, as a fraction of the box from its centre (1/100000ths)
  const tip = box.tail === 'left' ? [-62500, 0] : box.tail === 'bottom' ? [0, 70000] : [-30000, 70000]
  return `<a:prstGeom prst="wedgeRoundRectCallout"><a:avLst><a:gd name="adj1" fmla="val ${tip[0]}"/><a:gd name="adj2" fmla="val ${tip[1]}"/><a:gd name="adj3" fmla="val 16667"/></a:avLst></a:prstGeom>${fill}<a:ln><a:noFill/></a:ln>`
}

/** A connector: PowerPoint's straight connector, flipped for one that climbs, with its arrowheads. */
function connectorXml(id: number, c: ResolvedComponent & { type: 'shape' }): string {
  const flat = !c.direction || c.direction === 'flat'
  const box = flat ? { ...c, y: c.y + c.h / 2, h: 0 } : c
  const flip = c.direction === 'up' ? ' flipV="1"' : ''
  const ends = `${c.arrowStart ? '<a:headEnd type="triangle"/>' : ''}${c.arrowEnd ? '<a:tailEnd type="triangle"/>' : ''}`
  const line = `<a:ln w="${emu(Math.max(1, c.strokeWidth || 2))}">${solid(hex6(c.stroke, '#888888'), c.opacity)}${ends}</a:ln>`
  return `<p:cxnSp><p:nvCxnSpPr><p:cNvPr id="${id}" name="${esc(c.name ?? `Connector ${id}`)}"/><p:cNvCxnSpPr/><p:nvPr/></p:nvCxnSpPr><p:spPr>${xfrm(box, c.scale).replace('<a:xfrm', `<a:xfrm${flip}`)}<a:prstGeom prst="straightConnector1"><a:avLst/></a:prstGeom>${line}</p:spPr></p:cxnSp>`
}

function shapeXml(id: number, c: ResolvedComponent & { type: 'shape' }): string {
  if (c.shape === 'connector') return connectorXml(id, c)
  const geom = c.shape === 'ellipse' ? 'ellipse' : c.shape === 'line' ? 'line' : c.shape === 'triangle' ? 'triangle' : c.radius ? 'roundRect' : 'rect'
  const adj = geom === 'roundRect' ? `<a:gd name="adj" fmla="val ${Math.round(Math.min(50000, (c.radius! / Math.max(1, Math.min(c.w, c.h))) * 100000))}"/>` : ''
  const fill = c.fill && c.shape !== 'line' ? solid(hex6(c.fill, '#cccccc'), c.opacity) : '<a:noFill/>'
  const line = c.stroke || c.shape === 'line'
    ? `<a:ln w="${emu(c.strokeWidth || 2)}">${solid(hex6(c.stroke, '#888888'), c.opacity)}</a:ln>`
    : '<a:ln><a:noFill/></a:ln>'
  // a line is drawn along the middle of its box
  const box = c.shape === 'line' ? { ...c, y: c.y + c.h / 2, h: 0 } : c
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(c.name ?? `Shape ${id}`)}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(box, c.scale)}<a:prstGeom prst="${geom}"><a:avLst>${adj}</a:avLst></a:prstGeom>${fill}${line}</p:spPr><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:endParaRPr lang="en-US"/></a:p></p:txBody></p:sp>`
}

function tableXml(id: number, c: ResolvedComponent & TableComponent, body: PitchBody): string {
  const cols = c.cells.reduce((n, r) => Math.max(n, r.length), 0) || 1
  const colW = Math.round(emu(c.w) / cols)
  const rowH = Math.round(emu(c.h) / Math.max(1, c.cells.length))
  const color = hex6(body.theme.text, '#1f1f24')
  const border = `<a:lnL w="9525">${solid(hex6(body.theme.textMuted, '#71717a'))}</a:lnL><a:lnR w="9525">${solid(hex6(body.theme.textMuted, '#71717a'))}</a:lnR><a:lnT w="9525">${solid(hex6(body.theme.textMuted, '#71717a'))}</a:lnT><a:lnB w="9525">${solid(hex6(body.theme.textMuted, '#71717a'))}</a:lnB>`
  const rows = c.cells
    .map((row, r) => {
      const cells = Array.from({ length: cols }, (_, k) => {
        const bold = c.headerRow && r === 0 ? ' b="1"' : ''
        return `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="en-US" sz="${Math.round(c.fontSize * PT * 100)}"${bold} dirty="0">${solid(color)}</a:rPr><a:t>${esc(String(row[k] ?? ''))}</a:t></a:r></a:p></a:txBody><a:tcPr>${border}</a:tcPr></a:tc>`
      }).join('')
      return `<a:tr h="${rowH}">${cells}</a:tr>`
    })
    .join('')
  const grid = Array.from({ length: cols }, () => `<a:gridCol w="${colW}"/>`).join('')
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${esc(c.name ?? `Table ${id}`)}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr>${xfrm(c, 1, 'p:xfrm')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="${c.headerRow ? 1 : 0}"/><a:tblGrid>${grid}</a:tblGrid>${rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`
}

/**
 * A native chart part with its cached numbers, so PowerPoint can restyle and
 * re-plot it without Lattice. Each kind is PowerPoint's own (after 43): a
 * waffle has no equivalent there and goes as the doughnut of the same parts.
 */
export function chartPartXml(c: ChartComponent, palette: string[]): string {
  const kind = c.chart
  const whole = kind === 'donut' || kind === 'pie' || kind === 'waffle'
  const cats = c.data.categories
  const col = (i: number) => String.fromCharCode(66 + (i % 25))
  const strCache = (values: string[]) =>
    `<c:strRef><c:f>Sheet1!$A$2:$A$${values.length + 1}</c:f><c:strCache><c:ptCount val="${values.length}"/>${values.map((v, i) => `<c:pt idx="${i}"><c:v>${esc(v)}</c:v></c:pt>`).join('')}</c:strCache></c:strRef>`
  const numCache = (values: number[], i: number) =>
    `<c:numRef><c:f>Sheet1!$${col(i)}$2:$${col(i)}$${values.length + 1}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>${values.map((v, k) => (Number.isFinite(v) ? `<c:pt idx="${k}"><c:v>${v}</c:v></c:pt>` : '')).join('')}</c:numCache></c:numRef>`
  const series = c.data.series
    .map((s, i) => {
      const color = hex6(palette[i % palette.length], '#0d99ff')
      const sp = kind === 'line' || kind === 'radar' ? `<c:spPr><a:ln w="28575">${solid(color)}</a:ln></c:spPr>` : `<c:spPr>${solid(color)}</c:spPr>`
      // the parts of a whole take a colour each
      const points = whole
        ? cats.map((_, k) => `<c:dPt><c:idx val="${k}"/><c:bubble3D val="0"/><c:spPr>${solid(hex6(palette[k % palette.length], '#0d99ff'))}</c:spPr></c:dPt>`).join('')
        : ''
      return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>Sheet1!$${col(i)}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${esc(s.name)}</c:v></c:pt></c:strCache></c:strRef></c:tx>${whole ? '' : sp}${points}${c.showValues ? '<c:dLbls><c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/></c:dLbls>' : ''}<c:cat>${strCache(cats)}</c:cat><c:val>${numCache(s.values, i)}</c:val></c:ser>`
    })
    .join('')
  const axes = '<c:axId val="1"/><c:axId val="2"/>'
  const plot =
    kind === 'line' ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}<c:marker val="1"/>${axes}</c:lineChart>`
    : kind === 'area' ? `<c:areaChart><c:grouping val="standard"/><c:varyColors val="0"/>${series}${axes}</c:areaChart>`
    : kind === 'radar' ? `<c:radarChart><c:radarStyle val="marker"/><c:varyColors val="0"/>${series}${axes}</c:radarChart>`
    : kind === 'pie' ? `<c:pieChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/></c:pieChart>`
    : whole ? `<c:doughnutChart><c:varyColors val="1"/>${series}<c:firstSliceAng val="0"/><c:holeSize val="58"/></c:doughnutChart>`
    : kind === 'stacked' ? `<c:barChart><c:barDir val="col"/><c:grouping val="stacked"/><c:varyColors val="0"/>${series}<c:gapWidth val="80"/><c:overlap val="100"/>${axes}</c:barChart>`
    : `<c:barChart><c:barDir val="${kind === 'hbar' ? 'bar' : 'col'}"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series}<c:gapWidth val="80"/>${axes}</c:barChart>`
  // a pie and a doughnut have no axes; horizontal bars put the categories on the left
  const side = kind === 'hbar' ? ['l', 'b'] : ['b', 'l']
  const axisXml = whole
    ? ''
    : `<c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${side[0]}"/><c:crossAx val="2"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${side[1]}"/><c:crossAx val="1"/></c:valAx>`
  const title = c.title
    ? `<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${esc(c.title)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title><c:autoTitleDeleted val="0"/>`
    : '<c:autoTitleDeleted val="1"/>'
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><c:chart>${title}<c:plotArea><c:layout/>${plot}${axisXml}</c:plotArea>${c.showLegend === false ? '' : '<c:legend><c:legendPos val="b"/><c:overlay val="0"/></c:legend>'}<c:plotVisOnly val="1"/></c:chart></c:chartSpace>`
}

/* ---------------- package ---------------- */

interface Media {
  name: string
  data: Uint8Array
}

interface SlideCtx {
  rels: string[]
  seq: number
}

const NS =
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"'

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'

const rels = (items: string[]): string =>
  `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${items.join('')}</Relationships>`

function themeXml(body: PitchBody): string {
  const p = body.theme.chartPalette
  const acc = (i: number) => hex6(p[i % Math.max(1, p.length)] ?? body.theme.accent, '#0d99ff')
  const font = esc(firstFamily(body.theme.fontFamily))
  const heading = esc(firstFamily(body.theme.headingFamily ?? body.theme.fontFamily))
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Lattice Pitch"><a:themeElements><a:clrScheme name="Lattice Pitch"><a:dk1><a:srgbClr val="${hex6(body.theme.text, '#1f1f24')}"/></a:dk1><a:lt1><a:srgbClr val="${hex6(body.theme.bg, '#ffffff')}"/></a:lt1><a:dk2><a:srgbClr val="${hex6(body.theme.textMuted, '#71717a')}"/></a:dk2><a:lt2><a:srgbClr val="${hex6(body.theme.surface, '#f4f4f6')}"/></a:lt2><a:accent1><a:srgbClr val="${hex6(body.theme.accent, '#ff9a3c')}"/></a:accent1><a:accent2><a:srgbClr val="${acc(1)}"/></a:accent2><a:accent3><a:srgbClr val="${acc(2)}"/></a:accent3><a:accent4><a:srgbClr val="${acc(3)}"/></a:accent4><a:accent5><a:srgbClr val="${acc(4)}"/></a:accent5><a:accent6><a:srgbClr val="${acc(5)}"/></a:accent6><a:hlink><a:srgbClr val="${hex6(body.theme.accent, '#0d99ff')}"/></a:hlink><a:folHlink><a:srgbClr val="${hex6(body.theme.textMuted, '#71717a')}"/></a:folHlink></a:clrScheme><a:fontScheme name="Lattice Pitch"><a:majorFont><a:latin typeface="${heading}"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${font}"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`
}

const CLRMAP = 'bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"'
const EMPTY_TREE = '<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/></p:spTree>'

const PICTURE = /^image\/(png|jpeg|gif)$/i
const EXT: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif' }

async function defaultLoad(asset: PitchAsset): Promise<Blob | undefined> {
  if (!asset.src) return undefined
  try {
    const res = await fetch(asset.src)
    return res.ok ? await res.blob() : undefined
  } catch {
    return undefined
  }
}

async function canvasPng(blob: Blob): Promise<Blob | undefined> {
  if (typeof createImageBitmap !== 'function' || typeof OffscreenCanvas !== 'function') return undefined
  const bitmap = await createImageBitmap(blob)
  try {
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
    return await canvas.convertToBlob({ type: 'image/png' })
  } finally {
    bitmap.close()
  }
}

export interface PptxResult {
  blob: Blob
  notes: PptxNote[]
  slides: number
}

export async function exportPitchPptx(body: PitchBody, opts: PptxOptions = {}): Promise<PptxResult> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip()
  const load = opts.loadAsset ?? defaultLoad
  const toPng = opts.toPng ?? canvasPng
  const notes: PptxNote[] = []
  const pages = capturePages(body, opts.mode ?? 'declared')

  // one media part per asset, however many slides use it
  const media = new Map<string, Media | null>()
  const picture = async (assetId: string): Promise<Media | null | 'format'> => {
    if (media.has(assetId)) return media.get(assetId) ?? null
    const asset = body.assets[assetId]
    let blob = asset ? await load(asset) : undefined
    if (blob && !PICTURE.test(blob.type || asset!.mime)) {
      const png = await toPng(blob).catch(() => undefined)
      if (!png) {
        media.set(assetId, null)
        return 'format'
      }
      blob = png
    }
    if (!blob) {
      media.set(assetId, null)
      return null
    }
    const type = PICTURE.test(blob.type) ? blob.type.toLowerCase() : asset!.mime.toLowerCase()
    const m: Media = { name: `image${media.size + 1}.${EXT[type] ?? 'png'}`, data: new Uint8Array(await blob.arrayBuffer()) }
    media.set(assetId, m)
    zip.file(`ppt/media/${m.name}`, m.data)
    return m
  }

  const charts: string[] = []
  const slideOverrides: string[] = []
  const presRels: string[] = [`<Relationship Id="rIdMaster" Type="${REL}/slideMaster" Target="slideMasters/slideMaster1.xml"/>`]
  const slideIds: string[] = []

  for (let i = 0; i < pages.length; i++) {
    const { scene, step } = pages[i]
    const n = i + 1
    const ctx: SlideCtx = { rels: [`<Relationship Id="rIdLayout" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`], seq: 1 }
    const state = sceneStateAt(scene, step)
    if (step < scene.steps.length - 1) notes.push({ code: 'step-captured', sceneId: scene.id })

    const pic = async (c: ResolvedComponent, assetId: string, crop?: { x: number; y: number; w: number; h: number }): Promise<string | null> => {
      const m = await picture(assetId)
      if (m === 'format') {
        notes.push({ code: 'image-format', sceneId: scene.id, componentId: c.id })
        return null
      }
      if (!m) return null
      const relId = `rIdImg${ctx.rels.length}`
      ctx.rels.push(`<Relationship Id="${relId}" Type="${REL}/image" Target="../media/${m.name}"/>`)
      const id = ++ctx.seq
      const src = crop
        ? `<a:srcRect l="${Math.round(crop.x * 100000)}" t="${Math.round(crop.y * 100000)}" r="${Math.round((1 - crop.x - crop.w) * 100000)}" b="${Math.round((1 - crop.y - crop.h) * 100000)}"/>`
        : ''
      const op = c.opacity !== undefined && c.opacity < 1 ? `<a:alphaModFix amt="${Math.round(c.opacity * 100000)}"/>` : ''
      const name = esc(c.name ?? (c.type === 'image' ? c.alt : '') ?? `Picture ${id}`) || `Picture ${id}`
      const descr = c.type === 'image' && c.alt ? ` descr="${esc(c.alt)}"` : ''
      return `<p:pic><p:nvPicPr><p:cNvPr id="${id}" name="${name}"${descr}/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${relId}">${op}</a:blip>${src}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(c, c.scale)}<a:prstGeom prst="${c.type === 'image' && c.radius ? 'roundRect' : 'rect'}"><a:avLst/></a:prstGeom></p:spPr></p:pic>`
    }

    const fallbackOf = async (c: ResolvedComponent, dropped: PptxNoteCode): Promise<string> => {
      const f = c.fallback
      if (f?.kind === 'asset') {
        const xml = await pic(c, f.assetId)
        if (xml) return xml
      }
      if (f?.kind === 'text') return plainBox(++ctx.seq, c, [{ text: f.text, size: 32, muted: true }], body)
      notes.push({ code: dropped, sceneId: scene.id, componentId: c.id })
      return ''
    }

    const parts: string[] = []
    for (const c of state as (ResolvedComponent & PitchComponent)[]) {
      if (c.hidden) continue
      switch (c.type) {
        case 'text':
          parts.push(textXml(++ctx.seq, c, body))
          break
        case 'shape':
          parts.push(shapeXml(++ctx.seq, c))
          break
        case 'table':
          parts.push(tableXml(++ctx.seq, c, body))
          break
        case 'chart': {
          const name = `chart${charts.length + 1}.xml`
          charts.push(name)
          zip.file(`ppt/charts/${name}`, chartPartXml(c, body.theme.chartPalette))
          const relId = `rIdChart${ctx.rels.length}`
          ctx.rels.push(`<Relationship Id="${relId}" Type="${REL}/chart" Target="../charts/${name}"/>`)
          const id = ++ctx.seq
          parts.push(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="${esc(c.name ?? `Chart ${id}`)}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${xfrm(c, 1, 'p:xfrm')}<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${relId}"/></a:graphicData></a:graphic></p:graphicFrame>`)
          break
        }
        case 'metric':
          parts.push(
            plainBox(++ctx.seq, c, [
              { text: c.label, size: 24, muted: true },
              { text: c.value, size: 120, bold: true },
              ...(c.context ? [{ text: c.context, size: 30 }] : []),
              ...(c.source ? [{ text: c.source, size: 20, muted: true }] : []),
            ], body),
          )
          break
        case 'image': {
          const xml = await pic(c, c.assetId, c.crop)
          if (xml) parts.push(xml)
          else if (!notes.some((x) => x.componentId === c.id && x.code === 'image-format')) {
            notes.push({ code: 'image-missing', sceneId: scene.id, componentId: c.id })
          }
          break
        }
        case 'video': {
          const xml = c.posterAssetId ? await pic(c, c.posterAssetId) : null
          if (xml) {
            parts.push(xml)
            notes.push({ code: 'video-poster', sceneId: scene.id, componentId: c.id })
          } else parts.push(await fallbackOf(c, 'video-dropped'))
          break
        }
        case 'audio':
          parts.push(await fallbackOf(c, 'audio-dropped'))
          break
        // interactive components keep the state the deck saved, as PDF does (43.9)
        case 'gallery': {
          const items = c.layout === 'carousel' ? [c.items[c.index] ?? c.items[0]].filter(Boolean) : c.items
          if (!items.length) break
          if (c.layout === 'compare') {
            const [before, after = before] = c.items
            const a = await pic(c, before.assetId)
            const right = { ...c, x: c.x + c.w * c.split, w: Math.max(1, c.w * (1 - c.split)) }
            const b = await pic(right, after.assetId, { x: c.split, y: 0, w: 1 - c.split, h: 1 })
            parts.push(...[a, b].filter((x): x is string => !!x))
          } else if (c.layout === 'grid') {
            const cols = Math.max(1, c.columns)
            const rows = Math.ceil(items.length / cols)
            const gap = 16
            const w = (c.w - gap * (cols - 1)) / cols
            const h = (c.h - gap * (rows - 1)) / rows
            for (const [k, item] of items.entries()) {
              const cell = { ...c, x: c.x + (k % cols) * (w + gap), y: c.y + Math.floor(k / cols) * (h + gap), w, h }
              const xml = await pic(cell, item.assetId)
              if (xml) parts.push(xml)
            }
          } else {
            const xml = await pic(c, items[0].assetId)
            if (xml) parts.push(xml)
          }
          notes.push({ code: 'interactive-state', sceneId: scene.id, componentId: c.id })
          break
        }
        case 'control':
          parts.push(plainBox(++ctx.seq, c, [{ text: c.options.map((o) => (o.value === c.value ? `● ${o.label}` : `○ ${o.label}`)).join('    '), size: 26, bold: true }], body))
          notes.push({ code: 'interactive-state', sceneId: scene.id, componentId: c.id })
          break
        case 'panels': {
          const lines =
            c.layout === 'tabs'
              ? [{ text: c.panels.map((p, k) => (k === c.open ? `[${p.title}]` : p.title)).join('   '), size: 26, bold: true }, { text: c.panels[c.open]?.body ?? '', size: 24 }]
              : c.panels.flatMap((p, k) => [{ text: p.title, size: 26, bold: true }, ...(k === c.open ? [{ text: p.body, size: 24 }] : [])])
          parts.push(plainBox(++ctx.seq, c, lines, body))
          notes.push({ code: 'interactive-state', sceneId: scene.id, componentId: c.id })
          break
        }
        case 'map': {
          const img = c.kind !== 'globe' && c.imageAssetId ? await pic(c, c.imageAssetId) : null
          if (img) parts.push(img)
          const places = c.markers.map((m, k) => ({ text: `${k + 1}. ${m.label}`, size: 20 }))
          const title = [{ text: c.alt || c.name || 'Map', size: 24, bold: true }]
          if (places.length || !img) parts.push(plainBox(++ctx.seq, img ? { ...c, y: c.y + c.h * 0.7, h: c.h * 0.3 } : c, img ? places : [...title, ...places], body))
          notes.push({ code: 'map-flattened', sceneId: scene.id, componentId: c.id })
          break
        }
        case 'hotspot': {
          const img = c.assetId ? await pic(c, c.assetId) : null
          if (img) parts.push(img)
          const legend = c.spots.map((p, k) => ({ text: `${k + 1}. ${p.label}${p.body ? ` — ${p.body}` : ''}`, size: 20 }))
          if (legend.length) parts.push(plainBox(++ctx.seq, { ...c, y: c.y + c.h * 0.7, h: c.h * 0.3 }, legend, body))
          notes.push({ code: 'interactive-state', sceneId: scene.id, componentId: c.id })
          break
        }
        default: {
          const xml = await fallbackOf(c, 'custom-dropped')
          if (xml) notes.push({ code: 'custom-fallback', sceneId: scene.id, componentId: c.id })
          parts.push(xml)
        }
      }
    }

    let bg = `<p:bg><p:bgPr>${solid(hex6(scene.background ?? body.theme.bg, '#ffffff'))}<a:effectLst/></p:bgPr></p:bg>`
    if (scene.backgroundAssetId) {
      const m = await picture(scene.backgroundAssetId)
      if (m && m !== 'format') {
        const relId = `rIdBg${ctx.rels.length}`
        ctx.rels.push(`<Relationship Id="${relId}" Type="${REL}/image" Target="../media/${m.name}"/>`)
        bg = `<p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="${relId}"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>`
      }
    }
    const tree = `<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr/>${parts.join('')}</p:spTree>`
    const hidden = scene.hidden ? ' show="0"' : ''
    zip.file(`ppt/slides/slide${n}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sld ${NS}${hidden}><p:cSld name="${esc(scene.title)}">${bg}${tree}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`)
    zip.file(`ppt/slides/_rels/slide${n}.xml.rels`, rels(ctx.rels))
    slideOverrides.push(`<Override PartName="/ppt/slides/slide${n}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`)
    presRels.push(`<Relationship Id="rIdSlide${n}" Type="${REL}/slide" Target="slides/slide${n}.xml"/>`)
    slideIds.push(`<p:sldId id="${256 + i}" r:id="rIdSlide${n}"/>`)
  }

  const chartOverrides = charts.map(
    (name) => `<Override PartName="/ppt/charts/${name}" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`,
  )
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Default Extension="gif" ContentType="image/gif"/><Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/><Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/><Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/><Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>${slideOverrides.join('')}${chartOverrides.join('')}</Types>`,
  )
  zip.file(
    '_rels/.rels',
    rels([
      `<Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/>`,
      `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>`,
    ]),
  )
  const title = esc(body.scenes[0]?.title ?? 'Presentation')
  zip.file(
    'docProps/core.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>Lattice Pitch</dc:creator></cp:coreProperties>`,
  )
  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:presentation ${NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rIdMaster"/></p:sldMasterIdLst><p:sldIdLst>${slideIds.join('')}</p:sldIdLst><p:sldSz cx="${emu(body.stage.w)}" cy="${emu(body.stage.h)}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`,
  )
  zip.file('ppt/_rels/presentation.xml.rels', rels(presRels))
  zip.file(
    'ppt/slideMasters/slideMaster1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sldMaster ${NS}><p:cSld>${EMPTY_TREE}</p:cSld><p:clrMap ${CLRMAP}/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`,
  )
  zip.file(
    'ppt/slideMasters/_rels/slideMaster1.xml.rels',
    rels([
      `<Relationship Id="rId1" Type="${REL}/slideLayout" Target="../slideLayouts/slideLayout1.xml"/>`,
      `<Relationship Id="rId2" Type="${REL}/theme" Target="../theme/theme1.xml"/>`,
    ]),
  )
  zip.file(
    'ppt/slideLayouts/slideLayout1.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<p:sldLayout ${NS} type="blank" preserve="1"><p:cSld name="Blank">${EMPTY_TREE}</p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`,
  )
  zip.file('ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([`<Relationship Id="rId1" Type="${REL}/slideMaster" Target="../slideMasters/slideMaster1.xml"/>`]))
  zip.file('ppt/theme/theme1.xml', themeXml(body))

  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation' })
  return { blob, notes, slides: pages.length }
}
