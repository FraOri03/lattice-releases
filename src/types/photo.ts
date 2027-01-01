/**
 * Photo studio planner (Photo mode) — domain model.
 *
 * A 2D top-down blueprint of a photo/film set: cameras, lights, people and
 * props laid out on a centimeter grid. A project owns one scene made of
 * SHOTS; every shot carries its own element layout, so switching shots
 * swaps the whole set configuration.
 */

export type PhotoElementType =
  | 'camera'
  | 'light'
  | 'person'
  | 'prop'
  | 'environment'
  | 'nature'
  | 'vehicle'
  | 'furniture'

export interface PhotoBaseElement {
  id: string
  type: PhotoElementType
  name: string
  x: number // cm
  y: number // cm
  rotation: number // degrees
  scaleX: number
  scaleY: number
  opacity: number
  zIndex: number
  locked: boolean
  hidden: boolean
  color: string
  label?: string
  notes?: string
  /** preset symbol drawn on the canvas (wall, door, car, tree…) */
  customSvgPath?: string
  /** top-down artwork, by drawing id (see lib/photo/icons.ts); scenes saved before the vector set hold the old file names, which that module still reads */
  iconKey?: string
  category?: string
  width?: number // cm
  height?: number // cm
  /** height above the floor, cm — the frames' "Quota" */
  elevation?: number
  /** an SVG the user imported, as a data URL; drawn instead of a library drawing */
  iconUrl?: string
}

export interface PhotoCameraElement extends PhotoBaseElement {
  type: 'camera'
  sensor: 'Full Frame' | 'APS-C' | 'Super 35' | 'Medium Format'
  focalLength: number // mm
  fov: number // degrees, derived from focalLength (full-frame equivalent)
  aperture: string // e.g. f/2.8
  iso: number
  shutter: string // e.g. 1/50s
  cameraHeight: number // cm
  tilt: number // degrees
  pan: number // degrees
  roll: number // degrees
  cameraNumber: string // "A", "B", …
  shotType: 'Close Up' | 'Medium' | 'Wide' | 'Extreme Wide' | 'Detail'
  targetDistance: number // cm
}

export type PhotoLightType =
  | 'fresnel'
  | 'led_panel'
  | 'par'
  | 'softbox'
  | 'stripbox'
  | 'beauty_dish'
  | 'open_face'
  | 'tube_light'
  | 'practical'
  | 'spot'
  | 'ellipsoidal'
  | 'sun'
  | 'moon'
  | 'bounce'

export interface PhotoLightElement extends PhotoBaseElement {
  type: 'light'
  lightType: PhotoLightType
  intensity: number // power scale 0-100
  colorTemperature: number // Kelvin (1000-10000)
  beamAngle: number // degrees (10-180)
  falloff: number // cm
  lightHeight: number // cm
  gelName?: string
  dmxChannel?: number
  showTargetLine: boolean
  targetX?: number
  targetY?: number
  /** what the light does in the setup, as the frames name it */
  lightRole?: 'key' | 'fill' | 'rim'
  /** flash power in stops below full: 0 = 1/1 … 5 = 1/32 (see lib/photo/room.ts) */
  powerStop?: number
  /** tilt of the head, degrees */
  tilt?: number
  /** the element the light is aimed at */
  targetId?: string
  /** draw the light's cone; undefined = yes */
  showCone?: boolean
}

export interface PhotoPersonElement extends PhotoBaseElement {
  type: 'person'
  role:
    | 'Actor'
    | 'Extra'
    | 'Model'
    | 'Crew'
    | 'Photographer'
    | 'Assistant'
    | 'Client'
    | 'Makeup'
    | 'Hair'
  lookAngle: number // gaze direction, degrees
  personHeight: number // cm
  pose: 'standing' | 'sitting' | 'kneeling' | 'action'
  /** the element the subject looks at */
  lookTargetId?: string
  /** draw the footprint under the subject */
  showFootprint?: boolean
}

export interface PhotoPropElement extends PhotoBaseElement {
  type: 'prop' | 'environment' | 'nature' | 'vehicle' | 'furniture'
  propType: string // table, chair, cyclorama, green_screen, wall, tree…
}

export type PhotoElement =
  | PhotoCameraElement
  | PhotoLightElement
  | PhotoPersonElement
  | PhotoPropElement

export interface PhotoShot {
  id: string
  number: number
  name: string
  description: string
  storyboardText?: string
  duration?: string // e.g. "5s", "30s"
  priority: 'High' | 'Medium' | 'Low'
  status: 'Draft' | 'Planned' | 'Approved' | 'Shot' | 'Omitted'
  colorTag?: string
  checklist: { id: string; text: string; done: boolean }[]
  /** every shot owns its full element layout */
  elements: PhotoElement[]
}

export type PhotoUnit = 'm' | 'cm' | 'ft'

/** The set the shoot happens in: the frames' "Studio A · 8 × 6 m". */
export interface PhotoRoom {
  name: string
  width: number // cm
  depth: number // cm
  height: number // cm
  unit: PhotoUnit
  /** the snapping grid, cm */
  gridStep: number
}

/** A drawing the user imported, offered in the library beside the built-in ones. */
export interface PhotoCustomAsset {
  id: string
  name: string
  /** one of the library's category names */
  category: string
  width: number // cm
  height: number // cm
  /** the SVG, as a data URL */
  url: string
}

/** What gets persisted per project (everything else is editor session state). */
export interface PhotoSceneSnapshot {
  shots: PhotoShot[]
  activeShotId: string
  room?: PhotoRoom
  customAssets?: PhotoCustomAsset[]
}

export type PhotoTool = 'select' | 'pan' | 'measure'

/** Serialized .json scene file — same shape the standalone tool exports. */
export interface PhotoSceneExport {
  version: string
  shots: PhotoShot[]
  room?: PhotoRoom
}
