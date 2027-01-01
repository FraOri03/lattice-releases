import type { Pitch3d } from '../maps'
import { mountGlobe } from './globe3d'
import { mountTerrain } from './terrain3d'

/**
 * The 3D runtime (43.10), compiled to `virtual:pitch-runtime-3d` and written
 * into a file only when its deck has a globe or a terrain. It registers
 * itself before the player starts; the player's map renderer finds it, checks
 * WebGL, and keeps its flat drawing when either is missing.
 */

let webgl: boolean | null = null

const pitch3d: Pitch3d = {
  supported() {
    if (webgl === null) {
      try {
        const canvas = document.createElement('canvas')
        webgl = !!(canvas.getContext('webgl2') ?? canvas.getContext('webgl'))
      } catch {
        webgl = false
      }
    }
    return webgl
  },
  mount(host, v, env) {
    if (v.kind === 'globe') return mountGlobe(host, v, env)
    if (v.kind === 'terrain') return mountTerrain(host, v, env)
    return null
  },
}

;(window as unknown as { __pitch3d: Pitch3d }).__pitch3d = pitch3d
