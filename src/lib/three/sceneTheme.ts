import * as THREE from 'three'
import type { Theme } from '@/types/model'
import { sceneTheme } from '@/lib/theme/sceneTheme'

/**
 * Applying `SceneTheme` to a live three.js scene (33.17).
 *
 * The card's own colour was already reactive — `ThreeScene` has an effect
 * keyed on `[color]` that writes into the material it kept a ref to. The grid,
 * the lights and the fallback material were not: they were arguments to
 * constructors called inside an effect with `[]` deps, so the correction only
 * ever arrived on a full reload. This module is that same pattern applied to
 * the rest of the scene.
 *
 * It updates rather than rebuilds, because tearing the scene down would drop
 * the camera position the user has orbited to. The grid is the one exception —
 * `GridHelper` bakes its colours into a vertex attribute, so it is replaced,
 * which is invisible to the camera.
 *
 * Imported only from the lazily-loaded three.js components, so it stays in
 * that chunk (PERF-1).
 */

/** Marks the grid this module owns, and records the height it was added at. */
const GRID_Y = 'latticeGridY'
/** Marks a material this module is allowed to recolour on a theme change. */
const FALLBACK = 'latticeFallback'
/** The intensity a light was authored with, before any theme scaling. */
const BASE_INTENSITY = 'latticeBaseIntensity'

function buildGrid(theme: Theme, y: number): THREE.GridHelper {
  const t = sceneTheme(theme)
  const grid = new THREE.GridHelper(10, 20, t.gridMajor, t.gridMinor)
  grid.position.y = y
  grid.userData[GRID_Y] = y
  return grid
}

function disposeGrid(grid: THREE.GridHelper): void {
  grid.geometry.dispose()
  for (const m of Array.isArray(grid.material) ? grid.material : [grid.material]) m.dispose()
}

/** Add the themed floor grid. Dispose it with `removeThemedGrid`. */
export function addThemedGrid(scene: THREE.Scene, theme: Theme, y = 0): THREE.GridHelper {
  const grid = buildGrid(theme, y)
  scene.add(grid)
  return grid
}

/**
 * Move the grid to sit under the model. Recorded rather than just applied,
 * because a theme change replaces the grid object and the replacement has to
 * land at the same height.
 */
export function setThemedGridHeight(scene: THREE.Scene, y: number): void {
  for (const grid of scene.children.filter(isThemedGrid)) {
    grid.position.y = y
    grid.userData[GRID_Y] = y
  }
}

export function removeThemedGrid(scene: THREE.Scene): void {
  for (const grid of scene.children.filter(isThemedGrid)) {
    scene.remove(grid)
    disposeGrid(grid)
  }
}

function isThemedGrid(obj: THREE.Object3D): obj is THREE.GridHelper {
  return obj.userData[GRID_Y] !== undefined
}

/**
 * Tag a material as the neutral stand-in for a model that carries none, so a
 * theme change may recolour it. A material that came *with* the model is the
 * author's and is never touched.
 */
export function asFallbackMaterial(
  material: THREE.MeshStandardMaterial,
): THREE.MeshStandardMaterial {
  material.userData[FALLBACK] = true
  return material
}

/**
 * Re-read the theme across a scene that is already built: grid colours, light
 * intensities, and any material tagged by `asFallbackMaterial`. Safe to call
 * repeatedly; the camera and the controls are not touched.
 */
export function applySceneTheme(scene: THREE.Scene, theme: Theme): void {
  const t = sceneTheme(theme)

  for (const child of [...scene.children]) {
    if (!isThemedGrid(child)) continue
    const y = child.userData[GRID_Y] as number
    scene.remove(child)
    disposeGrid(child)
    scene.add(buildGrid(theme, y))
  }

  scene.traverse((obj) => {
    const light = obj as THREE.Light
    if (light.isLight) {
      // The authored intensity is the baseline; scaling a scaled value would
      // compound every time the theme flipped.
      light.userData[BASE_INTENSITY] ??= light.intensity
      light.intensity = (light.userData[BASE_INTENSITY] as number) * t.light
      return
    }
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh) return
    for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
      if (m?.userData[FALLBACK]) (m as THREE.MeshStandardMaterial).color.setHex(t.fallback)
    }
  })
}
