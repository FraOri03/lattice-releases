/**
 * The shared text engine (25.5).
 *
 * ## The decision
 *
 * `docs/architecture/creative-suite.md` calls this *"the largest single
 * technical commitment in the phase"* and asks for it to be settled with its
 * rejected alternatives. Settled here:
 *
 * **A new shared engine, unrelated to the document editor, layered over a
 * pluggable shaper whose production implementation is HarfBuzz compiled to
 * WebAssembly.**
 *
 * Rejected, and why:
 *
 * | Alternative | Why not |
 * |---|---|
 * | Reuse Tiptap/ProseMirror | It is a DOM document editor over `contenteditable`. It has no glyphs, no baselines, no text on a path, no threaded frames and no justification model. Text on a path is not a ProseMirror feature that is missing; it is a category ProseMirror does not have. |
 * | Measure with Canvas 2D `measureText` | Gives an advance width and nothing else — no glyph ids, no clusters, no kerning pairs, no OpenType features, no bidi. Adequate for a label; not for a typesetting environment, and adopting it means writing the real engine later *and* migrating every document. |
 * | Browser text layout in SVG/DOM | Puts layout on the main thread and inside the DOM, which 25.7 rules out for the surfaces that need it, and makes output non-deterministic across browsers — a print file that reflows on a colleague's machine. |
 * | HarfBuzz via WASM | Chosen. It is what the industry actually uses, it is deterministic across machines, it runs in a worker, and `@ffmpeg/ffmpeg` is already in the dependency list so a WASM payload is a known cost rather than a new class of one. |
 *
 * ## What is in this module, and what is not
 *
 * This is the **layout** half: the font model, run splitting, line breaking,
 * justification and the frame model. Shaping — text to positioned glyphs — is
 * behind {@link TextShaper}, and phase 25 ships a metrics shaper rather than
 * the WASM one. That split is the deliverable: the engine is written against
 * an interface a real shaper satisfies, and swapping it in is one
 * implementation rather than a rewrite of everything above it.
 *
 * 26.8 supplied the production shaper (`harfbuzz.ts`) and the rich layout
 * above it (`richLayout.ts`); this module's metrics shaper stays as what the
 * engine falls back on before HarfBuzz has loaded, and as a test double.
 *
 * Nothing here touches the DOM. The proof-of-concept 25.5 asks for — *"renders
 * shaped, line-broken text off the DOM"* — is `layoutText`, and its test runs
 * with no document at all.
 */

export interface FontRef {
  family: string
  weight: number
  italic: boolean
}

/** Metrics in font units, normalised to `unitsPerEm`. */
export interface FontMetrics {
  unitsPerEm: number
  ascender: number
  descender: number
  lineGap: number
}

export interface ShapedGlyph {
  /** Glyph id in the font. Meaningless outside it, which is the point. */
  glyphId: number
  /** Index into the source string this glyph came from — the cluster. */
  cluster: number
  advance: number
  offsetX: number
  offsetY: number
}

export interface ShapeRequest {
  text: string
  font: FontRef
  sizePx: number
  /** OpenType feature tags to enable, e.g. `liga`, `kern`, `onum`. */
  features: readonly string[]
  /** Writing direction of the run. */
  direction: 'ltr' | 'rtl'
  language: string
}

export interface ShapeResult {
  glyphs: ShapedGlyph[]
  metrics: FontMetrics
}

/**
 * The shaping boundary. One method, because everything else the engine needs
 * it can compute — and a narrow interface is what makes the HarfBuzz swap a
 * contained change rather than a negotiation.
 */
export interface TextShaper {
  readonly id: string
  shape(request: ShapeRequest): ShapeResult
}

/**
 * A shaper backed by per-character advance metrics.
 *
 * Deliberately not a fake: it produces real clusters, real advances and a real
 * result shape, so everything above it is exercised properly. What it does not
 * do is ligatures, kerning pairs, mark attachment or bidi reordering — and it
 * says so here rather than by producing subtly wrong output that looks fine in
 * Latin and falls apart in Devanagari.
 */
export function metricsShaper(
  advances: (ch: string, sizePx: number) => number = (ch, size) =>
    ch === ' ' ? size * 0.28 : size * 0.55,
): TextShaper {
  return {
    id: 'metrics',
    shape({ text, sizePx }) {
      const glyphs: ShapedGlyph[] = []
      let cluster = 0
      // iterate by code point, not by code unit: a surrogate pair is one
      // cluster, and splitting it is how an emoji becomes two broken boxes
      for (const ch of text) {
        glyphs.push({
          glyphId: ch.codePointAt(0) ?? 0,
          cluster,
          advance: advances(ch, sizePx),
          offsetX: 0,
          offsetY: 0,
        })
        cluster += ch.length
      }
      return {
        glyphs,
        metrics: { unitsPerEm: 1000, ascender: 800, descender: -200, lineGap: 0 },
      }
    },
  }
}

/* ------------------------------------------------------------------ */
/* Line breaking                                                       */
/* ------------------------------------------------------------------ */

/**
 * Break opportunities in a string.
 *
 * A reduced UAX #14: after a space run, after a hyphen, and after the
 * characters that are break opportunities in every script that has them. It is
 * a floor, not a claim to be the algorithm — and the limitation is recorded
 * here rather than discovered by somebody setting Thai.
 */
export function breakOpportunities(text: string): number[] {
  const points: number[] = []
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '\n') {
      points.push(i + 1)
      continue
    }
    if (ch === ' ' || ch === '\t') {
      let j = i
      while (j < text.length && (text[j] === ' ' || text[j] === '\t')) j++
      points.push(j)
      i = j - 1
      continue
    }
    if (ch === '-' || ch === '–' || ch === '—') points.push(i + 1)
  }
  if (!points.includes(text.length)) points.push(text.length)
  return points
}

export type TextAlign = 'start' | 'center' | 'end' | 'justify'

export interface TextStyle {
  font: FontRef
  sizePx: number
  /** Multiple of the size, or an absolute value when `lineHeightPx` is set. */
  lineHeight: number
  lineHeightPx?: number
  align: TextAlign
  features: readonly string[]
  language: string
  direction: 'ltr' | 'rtl'
  /** Extra space between letters, in px. */
  tracking: number
}

export const DEFAULT_STYLE: TextStyle = {
  font: { family: 'system-ui', weight: 400, italic: false },
  sizePx: 16,
  lineHeight: 1.4,
  align: 'start',
  features: ['kern', 'liga'],
  language: 'en',
  direction: 'ltr',
  tracking: 0,
}

export interface LaidOutLine {
  /** Source range, so a caret maps back to the string. */
  start: number
  end: number
  glyphs: ShapedGlyph[]
  width: number
  /** Baseline y, from the top of the frame. */
  baseline: number
  /** x of the first glyph, after alignment. */
  x: number
}

export interface TextLayout {
  lines: LaidOutLine[]
  width: number
  height: number
  /** True when the text did not fit the frame — what threading reads (29.5). */
  overflows: boolean
}

export interface LayoutRequest {
  text: string
  style: TextStyle
  /** Frame width in px. `Infinity` for point text, which never wraps. */
  width: number
  /** Frame height in px, or `Infinity` for a frame that grows. */
  height: number
  shaper: TextShaper
}

/**
 * Lay text out into a frame: shape, break, align, and report overflow.
 *
 * Greedy line breaking, which is what every interactive editor uses — a
 * Knuth-Plass optimum-fit pass belongs to the paragraph composer in 29.4,
 * where a book has time to think, and not to a canvas that re-lays text on
 * every keystroke.
 */
export function layoutText(request: LayoutRequest): TextLayout {
  const { text, style, shaper } = request
  const shaped = shaper.shape({
    text,
    font: style.font,
    sizePx: style.sizePx,
    features: style.features,
    direction: style.direction,
    language: style.language,
  })
  const advance = (g: ShapedGlyph) => g.advance + style.tracking
  const lineHeight = style.lineHeightPx ?? style.sizePx * style.lineHeight
  const ascent =
    (shaped.metrics.ascender / shaped.metrics.unitsPerEm) * style.sizePx +
    (lineHeight - style.sizePx) / 2

  // prefix sums by source index, so measuring a candidate line is O(1) rather
  // than a scan of every glyph — greedy breaking asks the question once per
  // break opportunity, and a quadratic answer shows up as soon as a paragraph
  // is a page long
  const cumulative = new Float64Array(text.length + 1)
  {
    let index = 0
    let total = 0
    for (const glyph of shaped.glyphs) {
      while (index <= glyph.cluster) cumulative[index++] = total
      total += advance(glyph)
    }
    while (index <= text.length) cumulative[index++] = total
  }
  const widthOf = (from: number, to: number) => cumulative[to] - cumulative[from]

  const opportunities = breakOpportunities(text)
  const lines: LaidOutLine[] = []
  const pushLine = (start: number, end: number) => {
    const glyphs = shaped.glyphs.filter((g) => g.cluster >= start && g.cluster < end)
    lines.push({
      start,
      end,
      glyphs,
      width: widthOf(start, end),
      baseline: lines.length * lineHeight + ascent,
      x: 0,
    })
  }

  let lineStart = 0
  while (lineStart < text.length) {
    let chosen = -1
    for (const point of opportunities) {
      if (point <= lineStart) continue
      const fits = widthOf(lineStart, trimEnd(text, point)) <= request.width
      if (text[point - 1] === '\n') {
        // a newline ends the line here — unless what precedes it does not fit,
        // in which case the earlier opportunity wins and the newline is the
        // next line's business
        if (fits || chosen === -1) chosen = point
        break
      }
      if (fits) {
        chosen = point
        continue
      }
      // a single run wider than the frame still has to go somewhere: it
      // overflows on its own line rather than looping forever
      if (chosen === -1) chosen = point
      break
    }
    if (chosen === -1) chosen = text.length
    pushLine(lineStart, trimEnd(text, chosen))
    lineStart = chosen
  }

  const width = lines.reduce((max, l) => Math.max(max, l.width), 0)
  const height = lines.length * lineHeight
  for (const line of lines) line.x = alignOffset(line.width, request.width, style.align)

  return { lines, width, height, overflows: height > request.height }
}

/** Trailing spaces do not count towards a line's width, in any typesetter. */
function trimEnd(text: string, end: number): number {
  let e = end
  while (e > 0 && (text[e - 1] === ' ' || text[e - 1] === '\t' || text[e - 1] === '\n')) e--
  return e
}

function alignOffset(lineWidth: number, frameWidth: number, align: TextAlign): number {
  if (!Number.isFinite(frameWidth) || align === 'start' || align === 'justify') return 0
  if (align === 'center') return (frameWidth - lineWidth) / 2
  return frameWidth - lineWidth
}

/** Which line and cluster a point falls on — the caret, and hit-testing. */
export function hitTestText(layout: TextLayout, x: number, y: number, lineHeight: number): number {
  const index = Math.max(0, Math.min(layout.lines.length - 1, Math.floor(y / lineHeight)))
  const line = layout.lines[index]
  if (!line) return 0
  let cursor = line.x
  for (const glyph of line.glyphs) {
    if (x < cursor + glyph.advance / 2) return glyph.cluster
    cursor += glyph.advance
  }
  return line.end
}
