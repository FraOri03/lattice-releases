import type { Theme } from '@/types/model'

/**
 * The viewport's own colours, per theme. A 3D viewport wants a mid-tone
 * ground — a white model has to read against it, and so does a black wire —
 * so it does not take the page's near-black or near-white background; the
 * selection, though, is Lattice's accent, as everywhere else in the suite.
 */
export interface ViewportPalette {
  background: string
  grid: string
  gridMajor: string
  /** Lines for lights, cameras and empties; and Edit mode's unselected wire. */
  helper: string
  selected: string
  active: string
  vertex: string
  edge: string
  face: string
  wire: string
  /** Wires in the wireframe look, where there is no surface to draw them against. */
  wireframe: string
  /** The solid look's colour for a mesh with no material. */
  surface: string
}

export const PALETTES: Record<Theme, ViewportPalette> = {
  dark: {
    background: '#2d2d32',
    grid: '#4b4b53',
    gridMajor: '#5e5e68',
    helper: '#101012',
    selected: '#0d99ff',
    active: '#9bd6ff',
    vertex: '#0c0c0e',
    edge: '#0c0c0e',
    face: '#0d99ff',
    wire: '#101012',
    wireframe: '#9c9ca6',
    surface: '#b9b4ad',
  },
  light: {
    background: '#c7c7ce',
    grid: '#a9a9b2',
    gridMajor: '#90909a',
    helper: '#17171a',
    selected: '#0072ea',
    active: '#0d99ff',
    vertex: '#121214',
    edge: '#1d1d21',
    face: '#0072ea',
    wire: '#26262b',
    wireframe: '#26262b',
    surface: '#c4bfb8',
  },
}
