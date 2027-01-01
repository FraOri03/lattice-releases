import type { PhotoElement, PhotoLightType } from '@/types/photo'

/**
 * The set artwork: the Photoplanner's 80 vector assets, drawn from above, one
 * SVG per library preset in ./assets (named "<category>.<name>", the preset's
 * id). Vite emits each as a hashed, immutable file — `no-inline` keeps the
 * small ones from being folded into the script as data URIs — so the
 * drawings ship as ordinary bundled assets and a scene only ever downloads
 * the ones it shows.
 */
const FILES = import.meta.glob('./assets/*.svg', {
  eager: true,
  query: '?url&no-inline',
  import: 'default',
}) as Record<string, string>

/** "./assets/lighting.octa.svg" → "lighting.octa" */
const keyOf = (path: string) => path.split('/').pop()!.replace(/\.svg$/i, '')

// a Map, not an object: an `iconKey` read from an imported scene file may be
// any string, "constructor" included
const URLS = new Map(Object.entries(FILES).map(([path, url]) => [keyOf(path), url]))

/** Every drawing's id, for the library test and for anything that lists them. */
export const PHOTO_ICON_IDS: readonly string[] = [...URLS.keys()].sort()

/**
 * Turn each drawing needs so its front lands where the element's does (0 = up,
 * the canvas convention: a camera looks up, a beam leaves upward, a person's
 * gaze is `lookAngle` 90).
 *
 * The frames draw lens-up cameras, so they need nothing. They draw every
 * light with its emission axis pointing DOWN — their own note under the
 * library sheet — and every subject facing the bottom of the frame, towards a
 * camera placed there; both are turned half a circle. The two subjects drawn
 * the other way round, from behind and the dog, stay as they are.
 */
function correctionOf(id: string): number {
  if (id.startsWith('lighting.')) return 180
  if (id.startsWith('subjects.')) return id === 'subjects.back' || id === 'subjects.dog' ? 0 : 180
  return 0
}

export interface PhotoIcon {
  /** the drawing's id, "lighting.octa" */
  id: string
  url: string
  /** degrees to spin the artwork so its front matches the element's */
  correction: number
}

/**
 * The names the first artwork set was filed under (the PNGs in /Photoicons),
 * still stored in saved scenes as `iconKey`, mapped onto the nearest drawing
 * of the new set. Only those whose proportions still suit the footprint they
 * were saved with are mapped: an elongated old prop (a 400 × 60 dolly, a
 * 500 × 150 cyclorama, a backdrop line) would be redrawn out of shape by a
 * new drawing with another aspect, so those keep their schematic symbol, as
 * they do when an element has no artwork at all.
 */
const LEGACY: Record<string, string> = {
  'dslr camera': 'cameras.dslr',
  'mirrorless camera': 'cameras.mirrorless',
  'cinema camera': 'cameras.cinema',
  'drone camera': 'cameras.drone',
  'action camera': 'cameras.action',
  '360 camera': 'cameras.360',
  'fresnel light': 'lighting.fresnel',
  'led panel 1x1': 'lighting.led',
  softbox: 'lighting.softbox',
  stripbox: 'lighting.strip',
  'beauty dish': 'lighting.beauty',
  'tube light rgb': 'lighting.tube',
  'spotlight-profile': 'lighting.cob',
  actor: 'subjects.standing',
  model: 'subjects.standing',
  extra: 'subjects.standing',
  photographer: 'subjects.standing',
  'director-assistant': 'subjects.standing',
  tripod: 'grip.tripod',
  'car sedan': 'vehicles.sedan',
  'tree large': 'environment.tree',
  rock: 'environment.rock',
}

/** Artwork by id ("lighting.octa") or by a saved scene's old name ("beauty dish"). */
export function photoIcon(key: string | undefined): PhotoIcon | undefined {
  if (!key) return undefined
  const id = URLS.has(key) ? key : LEGACY[key.toLowerCase()]
  const url = typeof id === 'string' ? URLS.get(id) : undefined
  return url ? { id, url, correction: correctionOf(id) } : undefined
}

/* Fallbacks, so elements that never came from a preset — AI layouts, the
   toolbar's quick-add, imported scenes — still get their artwork. A light
   type with no drawing of its own (the sun and the moon) keeps its schematic
   symbol. */

const LIGHT_ICON: Partial<Record<PhotoLightType, string>> = {
  softbox: 'lighting.softbox',
  stripbox: 'lighting.strip',
  fresnel: 'lighting.fresnel',
  par: 'lighting.fresnel',
  led_panel: 'lighting.led',
  open_face: 'lighting.flash',
  practical: 'lighting.lantern',
  tube_light: 'lighting.tube',
  spot: 'lighting.cob',
  ellipsoidal: 'lighting.cob',
  beauty_dish: 'lighting.beauty',
}

const PROP_ICON: Record<string, string> = {
  car: 'vehicles.sedan',
  tree: 'environment.tree',
  rock: 'environment.rock',
  tripod: 'grip.tripod',
}

/**
 * The artwork to draw for an element, or undefined when it keeps its vector
 * symbol: an explicit `iconKey` first, then what its type says it is.
 */
export function resolvePhotoIcon(el: PhotoElement): PhotoIcon | undefined {
  // a drawing the user imported: only ever an SVG data URL, whatever a scene file says
  if (el.iconUrl?.startsWith('data:image/svg+xml')) return { id: 'custom', url: el.iconUrl, correction: 0 }
  const explicit = photoIcon(el.iconKey)
  if (explicit) return explicit
  if (el.type === 'light') return photoIcon(LIGHT_ICON[el.lightType])
  if (el.type === 'person') return photoIcon('subjects.standing')
  if (el.type === 'camera') return photoIcon('cameras.dslr')
  return photoIcon(PROP_ICON[el.customSvgPath ?? ''])
}

/** The smallest side, in centimeters, a drawing is shown at: gear is drawn larger than its body so it stays readable. */
const FLOOR: Partial<Record<PhotoElement['type'], number>> = { camera: 56, light: 48, person: 48 }

/**
 * Drawings that are stretched to the footprint instead of scaled: a wall and
 * a window are strips whose footprint is their real thickness, which is what
 * blocks the light and what their schematic symbol always drew. Scaled by
 * their length they would be drawn four to six times thicker than they act.
 * The drawings are plain bars, so the stretch costs them nothing.
 */
const STRETCHED = new Set(['environment.wall', 'environment.window'])

export interface PhotoIconBox {
  w: number
  h: number
  /** fill the box exactly, instead of fitting the drawing inside it */
  stretch: boolean
}

/**
 * The box, in centimeters, the artwork is drawn in. Normally a square the
 * drawing is fitted inside (preserving its aspect, so its longest side is the
 * square's side): the drawings are schematic — a camera is drawn longer than
 * its body, a car stubbier than its footprint — and are never distorted, so
 * the footprint sets the scale the way the frames place them. Gear never
 * shrinks below a readable floor, and nothing below a quarter of a meter.
 * `STRETCHED` drawings fill the footprint itself.
 */
export function photoIconBox(el: PhotoElement, icon?: PhotoIcon): PhotoIconBox {
  if (icon && STRETCHED.has(icon.id)) {
    return { w: Math.max(el.width ?? 0, 24), h: Math.max(el.height ?? 0, 6), stretch: true }
  }
  const longest = Math.max(el.width ?? 0, el.height ?? 0)
  const floor = FLOOR[el.type] ?? 24
  const side = Math.max(longest || (el.type in FLOOR ? 0 : 100), floor)
  return { w: side, h: side, stretch: false }
}
