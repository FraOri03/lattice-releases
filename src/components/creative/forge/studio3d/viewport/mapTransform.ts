import type { Texture, Wrapping } from 'three'
import type { TextureMap } from '@/lib/studio3d/material/maps'

/** three's RepeatWrapping, by value: this module imports no three code, so the viewport's WebGPU build and the exporters' classic one can both use it. */
const REPEAT = 1000 as Wrapping

/**
 * A texture map's own offset, rotation and scale on its texture, about the
 * UV origin — as the graph's Mapping node (point type) has them (28.16.7).
 * The viewport and glTF export set them the same way, so what is exported is
 * what was shown.
 */
export function applyMapTransform(texture: Texture, map: TextureMap): void {
  texture.wrapS = texture.wrapT = REPEAT
  texture.center.set(0, 0)
  texture.offset.set(map.offset[0], map.offset[1])
  texture.repeat.set(map.scale[0], map.scale[1])
  texture.rotation = (map.rotation * Math.PI) / 180
}
