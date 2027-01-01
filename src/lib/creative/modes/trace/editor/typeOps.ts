import { ancestorsOf, effectiveFlags } from '../../../object/tree'
import { compose, translation, type Matrix } from '../../../object/transform'
import { plainText, formatRich } from '../../../services/richText'
import { solid } from '../model/appearance'
import { groupObject, pathObject } from '../model/document'
import { batch, subtree, type TracePatch } from '../model/patch'
import { objectSelection, type TraceSelection } from '../model/selection'
import { textShapeIn, typeStylesOf } from '../model/text'
import type { TextDomain, TraceObject, TracePayload } from '../model/types'
import type { Edit } from './pathOps'
import { textSnippet } from './textEdit'

/**
 * What is done to whole text objects (26.8): Create Outlines, converting
 * between point and area type, and replacing a font everywhere.
 */

/** The text objects a selection means: those selected, and those inside selected groups. */
export function selectedTextObjects(payload: TracePayload, selection: TraceSelection): TraceObject[] {
  const tree = payload.tree
  const out = new Map<string, TraceObject>()
  for (const id of selection.objects) {
    for (const o of subtree(tree, id)) {
      if (o.domain.type === 'trace.text' && !effectiveFlags(tree, o.id).locked) out.set(o.id, o)
    }
  }
  return [...out.values()]
}

/**
 * Create Outlines: each text becomes the paths it was drawn as — the same
 * geometry, so nothing moves by a pixel (tested). One path for the text's
 * appearance, and one per colour a run has of its own; several make a group.
 * One step; the text cannot be edited as text afterwards, which is why it is
 * a command of its own and never a side effect.
 */
export function createOutlines(payload: TracePayload, selection: TraceSelection, names: { group: string }): Edit {
  const tree = payload.tree
  const texts = selectedTextObjects(payload, selection)
  if (!texts.length) return { patch: null }
  const steps: TracePatch[] = []
  const made: string[] = []
  for (const o of texts) {
    const d = o.domain as TextDomain
    const shape = textShapeIn(tree, d)
    if (shape.layout.pending || !o.parentId) continue
    const name = textSnippet(d.content) || names.group
    const pieces = [
      ...(shape.geometry.subpaths.length ? [{ geometry: shape.geometry, appearance: structuredClone(d.appearance) }] : []),
      ...shape.colored.map((c) => ({
        geometry: c.geometry,
        appearance: { ...structuredClone(d.appearance), items: d.appearance.items.map((i) => (i.kind === 'fill' ? { ...structuredClone(i), paint: solid(c.color) } : structuredClone(i))) },
      })),
    ]
    steps.push({ op: 'remove', ids: [o.id] })
    if (!pieces.length) continue
    if (pieces.length === 1) {
      const path = pathObject({ parentId: o.parentId, order: o.order, geometry: pieces[0].geometry, fillRule: 'nonzero', appearance: pieces[0].appearance, transform: o.transform, name })
      steps.push({ op: 'insert', objects: [path] })
      made.push(path.id)
      continue
    }
    const group = groupObject(name, o.parentId, o.order, o.transform)
    let order = 'V'
    const children = pieces.map((p) => {
      order = `${order}V`
      return pathObject({ parentId: group.id, order, geometry: p.geometry, fillRule: 'nonzero', appearance: p.appearance, name })
    })
    steps.push({ op: 'insert', objects: [group, ...children] })
    made.push(group.id)
  }
  if (!made.length) return { patch: null }
  return { patch: batch(steps), selection: objectSelection(made, selection.scope) }
}

/**
 * Point type to area type and back. The text stays where it is on the page:
 * point to area takes a frame around its lines; area to point keeps the first
 * baseline where it was, and each paragraph becomes one line.
 */
export function convertText(payload: TracePayload, selection: TraceSelection, to: 'area' | 'point'): Edit {
  const tree = payload.tree
  const entries: { id: string; domain: TextDomain }[] = []
  const transforms: { id: string; transform: Matrix }[] = []
  for (const o of selectedTextObjects(payload, selection)) {
    const d = o.domain as TextDomain
    if (d.kind === to || d.kind === 'path') continue
    const shape = textShapeIn(tree, d)
    const first = shape.layout.lines[0]
    if (to === 'area') {
      const box = shape.box
      // a little room, so the lines it had do not wrap at their own width
      entries.push({ id: o.id, domain: { type: 'trace.text', kind: 'area', content: d.content, appearance: d.appearance, frame: { width: Math.max(4, box.width + 2), height: Math.max(4, box.height + 2) } } })
      transforms.push({ id: o.id, transform: compose(o.transform, translation(box.x, box.y)) as Matrix })
    } else {
      entries.push({ id: o.id, domain: { type: 'trace.text', kind: 'point', content: d.content, appearance: d.appearance } })
      transforms.push({ id: o.id, transform: compose(o.transform, translation(first ? first.left : 0, first ? first.baseline : 0)) as Matrix })
    }
  }
  if (!entries.length) return { patch: null }
  return { patch: batch([{ op: 'setDomain', entries }, { op: 'setTransform', entries: transforms }]), selection }
}

/** The fonts a document's text asks for and cannot have — for the resolution list. */
export function missingFonts(payload: TracePayload): { family: string; count: number }[] {
  const counts = new Map<string, number>()
  for (const o of Object.values(payload.tree.objects)) {
    if (o.domain.type !== 'trace.text') continue
    for (const f of textShapeIn(payload.tree, o.domain).layout.missing) counts.set(f.family, (counts.get(f.family) ?? 0) + 1)
  }
  return [...counts.entries()].map(([family, count]) => ({ family, count })).sort((a, b) => a.family.localeCompare(b.family))
}

/**
 * Replace one family with another everywhere: in every text's characters and
 * in the document's styles. One step — a resolution, never a silent swap.
 */
export function replaceFont(payload: TracePayload, from: string, to: string): Edit {
  const entries: { id: string; domain: TextDomain }[] = []
  for (const o of Object.values(payload.tree.objects)) {
    if (o.domain.type !== 'trace.text' || effectiveFlags(payload.tree, o.id).locked) continue
    const d = o.domain
    let content = d.content
    let offset = 0
    let changed = false
    for (const span of d.content) {
      if (span.attributes?.family === from) {
        content = formatRich(content, offset, offset + span.insert.length, { family: to })
        changed = true
      }
      offset += span.insert.length
    }
    if (changed) entries.push({ id: o.id, domain: { ...d, content } })
  }
  const styles = typeStylesOf(payload.tree)
  const styleChanged =
    styles.character.some((s) => s.attributes.family === from) || styles.paragraph.some((s) => s.character.family === from)
  const steps: TracePatch[] = []
  if (entries.length) steps.push({ op: 'setDomain', entries })
  if (styleChanged) {
    steps.push({
      op: 'setTypeStyles',
      typeStyles: {
        character: styles.character.map((s) => (s.attributes.family === from ? { ...s, attributes: { ...s.attributes, family: to } } : s)),
        paragraph: styles.paragraph.map((s) => (s.character.family === from ? { ...s, character: { ...s.character, family: to } } : s)),
      },
    })
  }
  return { patch: batch(steps) }
}

/** Is `id` inside a text object (for the Layers panel's search, and naming). */
export function isInsideText(payload: TracePayload, id: string): boolean {
  return ancestorsOf(payload.tree, id).some((a) => a.domain.type === 'trace.text')
}

/** A text's plain words, for search. */
export function textWords(domain: TextDomain): string {
  return plainText(domain.content).replace(/\s+/g, ' ').trim()
}
