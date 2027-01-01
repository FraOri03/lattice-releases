import { nid } from '@/lib/id'
import { adjustmentFilter, normalizeFocal } from '@/lib/present/media'
import { furnitureElements, masterTokensFor } from '@/lib/present/masters'
import { normalizePresentBody, type PresentElement, type PresentationBody, type TextElement } from '@/lib/present/presentModel'
import { docOf } from '@/lib/present/richtext'
import { resolveTextRender } from '@/lib/present/textStyles'
import { deckTokens, type ThemeTokens } from '@/lib/present/theme'
import {
  PITCH_APP,
  PITCH_BODY_VERSION,
  STAGE_H,
  STAGE_W,
  createStep,
  type PitchAsset,
  type PitchBody,
  type PitchComponent,
  type PitchScene,
  type PitchTheme,
  type TextVariant,
} from './model'

/**
 * Slide body v7 → Pitch (43.1).
 *
 * One slide becomes one scene with one step, at twice the size: the 960×540
 * canvas maps onto the 1920×1080 stage exactly, so nothing moves relative to
 * anything else. Text styles and masters are **resolved** rather than carried:
 * the scene paints with the values the slide painted with, which is the only
 * promise a migration can keep without a second style system. Master
 * furniture (rule, footer, number) becomes locked components so the PDF still
 * has its footer.
 *
 * Pictures held as data URLs become deck assets, deduplicated by content, so a
 * logo pasted on twenty slides is one asset used twenty times.
 */

const K = STAGE_W / 960

const scale = (n: number) => Math.round(n * K * 100) / 100

function themeFrom(tokens: ThemeTokens): PitchTheme {
  return {
    bg: tokens.bg,
    surface: tokens.surface,
    text: tokens.text,
    textMuted: tokens.textMuted,
    accent: tokens.accent,
    fontFamily: tokens.fontFamily,
    radius: scale(tokens.radius),
    chartPalette: [...tokens.chartPalette],
  }
}

const mimeOfDataUrl = (src: string): string => /^data:([^;,]+)/.exec(src)?.[1] ?? 'image/png'

/** Bytes a base64 data URL decodes to, without decoding it. */
function dataUrlBytes(src: string): number | undefined {
  const comma = src.indexOf(',')
  if (comma < 0 || !src.slice(0, comma).includes(';base64')) return undefined
  const b64 = src.length - comma - 1
  const pad = src.endsWith('==') ? 2 : src.endsWith('=') ? 1 : 0
  return Math.floor((b64 * 3) / 4) - pad
}

class AssetTable {
  readonly assets: Record<string, PitchAsset> = {}
  private bySource = new Map<string, string>()

  picture(src: string, registryId: string | undefined, name: string): string {
    const key = registryId ? `registry:${registryId}` : src
    const known = this.bySource.get(key)
    if (known) return known
    const id = nid('asset')
    this.assets[id] = {
      id,
      kind: 'image',
      mime: src.startsWith('data:') ? mimeOfDataUrl(src) : 'image/*',
      name,
      ...(src ? { src } : {}),
      ...(registryId ? { assetId: registryId } : {}),
      ...(src.startsWith('data:') ? { bytes: dataUrlBytes(src) } : {}),
    }
    this.bySource.set(key, id)
    return id
  }
}

function variantOf(el: TextElement): TextVariant {
  if (el.styleRef === 'title' || el.styleRef === 'heading' || el.role === 'title') return 'heading'
  if (el.styleRef === 'caption') return 'caption'
  return 'body'
}

function convertElement(
  el: PresentElement,
  tokens: ThemeTokens,
  deck: PresentationBody,
  deckText: string,
  assets: AssetTable,
): PitchComponent | null {
  const base = {
    id: el.id,
    x: scale(el.x),
    y: scale(el.y),
    w: scale(el.w),
    h: scale(el.h),
    z: el.z,
    ...(el.rotation ? { rotation: el.rotation } : {}),
    ...(el.opacity !== undefined && el.opacity !== 1 ? { opacity: el.opacity } : {}),
    ...(el.hidden ? { hidden: true } : {}),
    ...(el.locked ? { locked: true } : {}),
    ...(el.linkRef ? { linkRef: el.linkRef } : {}),
    ...(el.id.startsWith('master:') ? { origin: 'furniture' as const, locked: true } : { origin: 'migration' as const }),
  }
  switch (el.kind) {
    case 'text': {
      const r = resolveTextRender(el, tokens, deck.textStyles)
      return {
        ...base,
        type: 'text',
        variant: variantOf(el),
        doc: docOf(el),
        text: el.text,
        style: {
          fontFamily: r.fontFamily,
          weight: r.weight,
          size: scale(r.size),
          lineHeight: r.lineHeight,
          letterSpacing: r.letterSpacing,
          ...(!el.doc && el.italic ? { italic: true } : {}),
          // the deck's own text colour stays a reference to the theme, so a
          // theme change still reaches it; anything else is pinned
          color: r.color === deckText ? null : r.color,
          align: r.align,
          valign: r.valign,
          padding: scale(r.padding),
        },
      }
    }
    case 'image': {
      if (!el.src && !el.assetId) return null
      const assetId = assets.picture(el.src, el.assetId, el.alt || 'Picture')
      const crop = el.crop && (el.crop.x !== 0 || el.crop.y !== 0 || el.crop.w !== 1 || el.crop.h !== 1) ? el.crop : undefined
      const filter = adjustmentFilter(el.adjustments)
      return {
        ...base,
        type: 'image',
        assetId,
        alt: el.alt ?? '',
        fit: el.fit ?? 'cover',
        ...(el.focalPoint ? { focal: normalizeFocal(el.focalPoint) } : {}),
        ...(crop ? { crop } : {}),
        ...(el.radius ? { radius: scale(el.radius) } : {}),
        ...(filter ? { filter } : {}),
      }
    }
    case 'shape':
      return {
        ...base,
        type: 'shape',
        shape: el.shape,
        fill: el.fill,
        stroke: el.stroke,
        strokeWidth: scale(el.strokeWidth),
      }
    case 'table':
      return {
        ...base,
        type: 'table',
        cells: el.cells.map((row) => [...row]),
        headerRow: el.headerRow === true,
        fontSize: scale(tokens.bodySize * 0.8),
      }
    case 'chart':
      return {
        ...base,
        type: 'chart',
        chart: el.chart,
        data: el.data,
        ...(el.title ? { title: el.title } : {}),
        ...(el.showLegend ? { showLegend: true } : {}),
        ...(el.showValues ? { showValues: true } : {}),
      }
    default:
      return null
  }
}

/** A scene's title: the slide's title placeholder, else its first line of text. */
function titleOf(elements: PresentElement[], index: number): string {
  const texts = elements.filter((e): e is TextElement => e.kind === 'text' && !e.id.startsWith('master:') && !!e.text.trim())
  const pick = texts.find((t) => t.role === 'title') ?? texts.find((t) => t.styleRef === 'title' || t.styleRef === 'heading') ?? texts[0]
  return pick ? pick.text.trim().split('\n')[0].slice(0, 120) : `Scene ${index + 1}`
}

export function pitchFromSlides(raw: unknown): PitchBody {
  const deck = normalizePresentBody(raw)
  const base = deckTokens(deck)
  const assets = new AssetTable()
  let presentedNumber = 0
  const scenes: PitchScene[] = deck.slides.map((slide, index) => {
    const tokens = masterTokensFor(deck, slide)
    if (!slide.hidden) presentedNumber++
    const furniture = furnitureElements(deck, slide, slide.hidden ? index + 1 : presentedNumber, tokens)
    const elements = [...slide.elements, ...furniture]
    const components = elements
      .map((el) => convertElement(el, tokens, deck, base.text, assets))
      .filter((c): c is PitchComponent => !!c)
    // a master that recolours the background must keep doing so on the scene
    const background = slide.background ?? (tokens.bg !== base.bg ? tokens.bg : null)
    const scene: PitchScene = {
      id: slide.id,
      title: titleOf(slide.elements, index),
      background,
      components,
      steps: [createStep({ label: 'Entry' })],
      script: slide.notes,
      ...(slide.sectionId ? { sectionId: slide.sectionId } : {}),
      ...(slide.hidden ? { hidden: true } : {}),
      ...(slide.reviewStatus ? { reviewStatus: slide.reviewStatus } : {}),
      ...(slide.transition && slide.transition !== 'none'
        ? { transition: slide.transition, ...(slide.transitionMs ? { transitionMs: slide.transitionMs } : {}) }
        : {}),
    }
    return scene
  })
  return {
    app: PITCH_APP,
    version: PITCH_BODY_VERSION,
    stage: { w: STAGE_W, h: STAGE_H },
    theme: themeFrom(base),
    scenes,
    ...(deck.sections ? { sections: deck.sections.map((s) => ({ id: s.id, title: s.title, ...(s.collapsed ? { collapsed: true } : {}) })) } : {}),
    assets: assets.assets,
    settings: { motion: 'full', network: 'off' },
    provenance: { kind: 'slides', fromVersion: typeof (raw as { version?: unknown })?.version === 'number' ? ((raw as { version: number }).version) : deck.version },
  }
}
