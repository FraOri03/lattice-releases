import { BackSide, BufferAttribute, Mesh, MeshBasicMaterial, Scene, SphereGeometry } from 'three'

/**
 * What a foil and a varnish have to reflect (28.18): a photographer's studio.
 * A mirror is what is round it, and the room the rest of the product is lit by
 * is too dark for one. In front of the product there is a soft light, wide and
 * not even, so that a foil is bright seen straight on; round it, narrow strong
 * ones, which run along an edge as the product or the light is turned.
 */

/** Where, how wide, how soft at the edge (degrees), and how strong. */
const LAMPS: readonly (readonly [azimuth: number, height: number, width: number, tall: number, soft: number, power: number])[] = [
  [54, 12, 3, 60, 5, 4.5],
  [-42, 8, 2.5, 55, 4, 4],
  [-16, 30, 4, 34, 6, 2.6],
  [84, 10, 4, 50, 7, 4],
  [-92, 4, 4, 50, 6, 4],
  [160, 14, 12, 45, 9, 5],
  [10, 66, 60, 12, 10, 7],
  [150, 62, 40, 10, 10, 4],
  [-8, -46, 34, 5, 7, 2.4],
]

const step = (from: number, to: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - from) / (to - from)))
  return t * t * (3 - 2 * t)
}

/** How bright it is in a direction, in degrees round the product and above it. */
export function brightness(azimuth: number, height: number): number {
  const off = (a: number) => Math.abs(((azimuth - a + 540) % 360) - 180)
  let light = 0.2 + 0.32 * step(-40, 80, height)
  light += 0.75 * (1 - 0.6 * step(6, 34, off(0))) * (1 - step(70, 110, off(0))) * (1 - step(14, 46, Math.abs(height - 4))) * (0.62 + 0.38 * Math.sin((azimuth * 0.9 + height * 0.8) * 0.2))
  for (const [a, h, width, tall, soft, power] of LAMPS) light += power * (1 - step(width, width + soft, off(a))) * (1 - step(tall / 2, tall / 2 + soft, Math.abs(height - h)))
  return light
}

export function mirrorRoom(): Scene {
  const dome = new SphereGeometry(10, 180, 90)
  const at = dome.getAttribute('position')
  const colors = new Float32Array(at.count * 3)
  for (let i = 0; i < at.count; i++) {
    const [x, y, z] = [at.getX(i), at.getY(i), at.getZ(i)]
    const b = brightness((Math.atan2(x, z) * 180) / Math.PI, (Math.asin(Math.max(-1, Math.min(1, y / 10))) * 180) / Math.PI)
    colors.set([b, b * 0.985, b * 0.96], i * 3)
  }
  dome.setAttribute('color', new BufferAttribute(colors, 3))
  return new Scene().add(new Mesh(dome, new MeshBasicMaterial({ vertexColors: true, side: BackSide, toneMapped: false })))
}
