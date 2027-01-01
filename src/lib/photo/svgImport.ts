/**
 * Importing a drawing into the library. The file is user content, so it is
 * never trusted: it is parsed as XML, everything that can run or fetch is cut
 * out, and only what remains is kept — as a data URL, which a browser draws as
 * an image (no script runs there, nothing outside is loaded).
 */

/** Largest file taken, bytes. A plan symbol is a few kilobytes; this is a generous ceiling. */
export const MAX_SVG_BYTES = 512 * 1024

const FORBIDDEN = ['script', 'foreignObject', 'iframe', 'object', 'embed', 'audio', 'video', 'canvas', 'style', 'animate', 'set', 'animateTransform', 'animateMotion']

export interface ParsedSvg {
  /** the cleaned SVG, serialised */
  markup: string
  /** the drawing's proportions, width over height */
  aspect: number
}

/** A number out of an attribute like "120", "120px" or "50%"; undefined when it is not a plain length. */
function plainLength(value: string | null): number | undefined {
  if (!value) return undefined
  const m = /^\s*([\d.]+)\s*(px)?\s*$/.exec(value)
  return m ? Number(m[1]) : undefined
}

/** The cleaned drawing, or null when the text is not a usable SVG. */
export function sanitizeSvg(text: string): ParsedSvg | null {
  if (text.length > MAX_SVG_BYTES || !/<svg[\s>]/i.test(text)) return null
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml')
  const root = doc.documentElement
  if (!root || root.localName !== 'svg' || doc.querySelector('parsererror')) return null

  for (const name of FORBIDDEN) for (const el of Array.from(doc.getElementsByTagName(name))) el.remove()
  for (const el of Array.from(doc.getElementsByTagName('*'))) {
    for (const attr of Array.from(el.attributes)) {
      const n = attr.name.toLowerCase()
      const v = attr.value.trim().toLowerCase()
      if (n.startsWith('on')) el.removeAttribute(attr.name)
      // a reference may point inside the drawing or at an inline image, never out of it
      else if ((n === 'href' || n === 'xlink:href') && !v.startsWith('#') && !v.startsWith('data:image/')) el.removeAttribute(attr.name)
      else if (v.includes('javascript:') || /url\(\s*['"]?\s*(https?:|\/\/)/.test(v)) el.removeAttribute(attr.name)
    }
  }

  const box = root.getAttribute('viewBox')?.trim().split(/[\s,]+/).map(Number)
  const vw = box && box.length === 4 && box[2] > 0 ? box[2] : undefined
  const vh = box && box.length === 4 && box[3] > 0 ? box[3] : undefined
  const w = vw ?? plainLength(root.getAttribute('width'))
  const h = vh ?? plainLength(root.getAttribute('height'))
  // an SVG with no size at all has nothing to draw into
  if (!w || !h) return null
  if (!root.getAttribute('viewBox')) root.setAttribute('viewBox', `0 0 ${w} ${h}`)
  root.setAttribute('width', String(w))
  root.setAttribute('height', String(h))
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg')

  return { markup: new XMLSerializer().serializeToString(root), aspect: w / h }
}

/** The drawing as a data URL an `<image>` takes. */
export const svgDataUrl = (markup: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`
