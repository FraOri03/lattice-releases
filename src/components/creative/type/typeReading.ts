import { useEffect, useState } from 'react'
import { creativeFonts, faceKey, fontBytes, type FontFaceRecord } from '@/lib/creative/services/fonts'
import { commonAttributes, paragraphsAt, richLength, richParagraphs, type RichParagraph, type RichText, type SpanAttributes } from '@/lib/creative/services/richText'
import type { TextCaret } from '@/lib/creative/services/textEdit'
import { PARAGRAPH_KEYS, resolveCharacter, resolveParagraph, type CharacterAttributes, type ParagraphAttributes, type TypeStyles } from '@/lib/creative/services/typeStyles'
import type { FontChoice } from './TypePanels'

/**
 * What the suite's type panels show (26.8), read from what is being set: the
 * selection or the caret of a text being edited, the texts selected, or the
 * next text made. Trace's panel and Forge's (28.11) read it the same way.
 */

export interface TypeReading {
  /** What the values describe, for a sentence under the panel. */
  scope: 'selection' | 'caret' | 'objects' | 'defaults'
  character: CharacterAttributes
  characterMixed: Set<string>
  paragraph: ParagraphAttributes
  paragraphMixed: Set<string>
  cs: string | null | undefined
  ps: string | null | undefined
}

export interface TypeSource {
  styles: TypeStyles
  /** The text being edited, and what is typed next when that was set apart. */
  edited: { content: RichText; caret: TextCaret & { typing?: SpanAttributes | null } } | null
  /** The texts selected, whole. */
  texts: readonly RichText[]
  /** The next text made. */
  defaults: SpanAttributes
}

const local = (a: SpanAttributes) => {
  const { cs: _cs, p: _p, ps: _ps, ...rest } = a
  return rest
}

/** A text's paragraphs, and what all of it has in common: read once for each text as it stands, since a panel asks at every turn. */
const READ = new WeakMap<RichText, { paragraphs: RichParagraph[]; common?: ReturnType<typeof commonAttributes> }>()
function reading(content: RichText) {
  let r = READ.get(content)
  if (!r) READ.set(content, (r = { paragraphs: richParagraphs(content) }))
  return r
}
const commonOf = (content: RichText) => (reading(content).common ??= commonAttributes(content, 0, richLength(content)))

/** The paragraph attributes these do not agree on. */
function mixedIn(paras: readonly RichParagraph[]): Set<string> {
  // the ones written alike share their attributes, or say the same
  const ways = [...new Set(paras.map((p) => p.p))]
  return new Set(ways.length < 2 ? [] : PARAGRAPH_KEYS.filter((k) => ways.some((p) => JSON.stringify(p?.[k]) !== JSON.stringify(ways[0]?.[k]))))
}

export function readType({ styles, edited, texts, defaults }: TypeSource): TypeReading {
  if (edited) {
    const { content, caret: te } = edited
    const a = Math.min(te.anchor, te.focus)
    const b = Math.max(te.anchor, te.focus)
    const common = commonAttributes(content, a, b)
    const attrs = { ...common.attributes, ...(a === b && te.typing ? te.typing : {}) }
    const paras = paragraphsAt(content, a, Math.max(a, b - 1)).filter((p) => p.end >= a && p.start <= Math.max(a, b - 1))
    const para0 = paras[0]
    const pMixed = mixedIn(paras)
    const ps = paras.every((p) => p.ps === para0?.ps) ? (para0?.ps ?? null) : undefined
    return {
      scope: a === b ? 'caret' : 'selection',
      character: resolveCharacter(styles, para0?.ps, attrs.cs, local(attrs)),
      characterMixed: common.mixed,
      paragraph: resolveParagraph(styles, para0?.ps, para0?.p ?? {}),
      paragraphMixed: pMixed,
      cs: common.mixed.has('cs') ? undefined : (attrs.cs ?? null),
      ps,
    }
  }
  if (texts.length) {
    // every character of every selected text
    const commons = texts.map(commonOf)
    const first = commons[0]
    const mixed = new Set<string>(commons.flatMap((c) => [...c.mixed]))
    for (const c of commons.slice(1)) {
      for (const k of new Set([...Object.keys(c.attributes), ...Object.keys(first.attributes)])) {
        if (JSON.stringify((c.attributes as Record<string, unknown>)[k]) !== JSON.stringify((first.attributes as Record<string, unknown>)[k])) mixed.add(k)
      }
    }
    const paras = texts.flatMap((c) => reading(c).paragraphs)
    const p0 = paras[0]
    const pMixed = mixedIn(paras)
    return {
      scope: 'objects',
      character: resolveCharacter(styles, p0?.ps, first.attributes.cs, local(first.attributes)),
      characterMixed: mixed,
      paragraph: resolveParagraph(styles, p0?.ps, p0?.p ?? {}),
      paragraphMixed: pMixed,
      cs: mixed.has('cs') ? undefined : (first.attributes.cs ?? null),
      ps: paras.every((p) => p.ps === p0?.ps) ? (p0?.ps ?? null) : undefined,
    }
  }
  const d = defaults
  return {
    scope: 'defaults',
    character: resolveCharacter(styles, d.ps, d.cs, local(d)),
    characterMixed: new Set(),
    paragraph: resolveParagraph(styles, d.ps, d.p ?? {}),
    paragraphMixed: new Set(),
    cs: d.cs ?? null,
    ps: d.ps ?? null,
  }
}

/** The families to offer: every registered face, grouped. */
export function fontChoices(): FontChoice[] {
  const by = new Map<string, FontChoice>()
  for (const f of creativeFonts.available()) {
    if (f.source === 'system') continue
    const range = f.weightRange ?? [f.weight, f.weight]
    const have = by.get(f.family)
    if (!have) by.set(f.family, { family: f.family, weights: [range[0], range[1]], hasItalic: f.italic })
    else by.set(f.family, { ...have, weights: [Math.min(have.weights[0], range[0]), Math.max(have.weights[1], range[1])], hasItalic: have.hasItalic || f.italic })
  }
  return [...by.values()].sort((a, b) => a.family.localeCompare(b.family))
}

/** A face registered with the page, so the Glyphs panel draws the font's own glyphs. */
const CSS_FACES = new Map<string, string>()
export function useCssFamily(face: FontFaceRecord | null): string | null {
  const [family, setFamily] = useState<string | null>(null)
  useEffect(() => {
    if (!face || typeof FontFace === 'undefined' || typeof document === 'undefined') return
    const key = faceKey(face)
    const have = CSS_FACES.get(key)
    if (have) {
      setFamily(have)
      return
    }
    const bytes = fontBytes.get(face)
    if (!bytes) return
    const name = `lattice-type-${CSS_FACES.size}`
    const ff = new FontFace(name, bytes)
    void ff.load().then(
      () => {
        document.fonts.add(ff)
        CSS_FACES.set(key, name)
        setFamily(name)
      },
      () => {},
    )
  }, [face])
  return family
}
