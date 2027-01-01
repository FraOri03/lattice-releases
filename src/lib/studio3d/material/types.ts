/**
 * A material as a node graph (28.16.11, #739).
 *
 * The graph is plain, engine-neutral data in the scene document: typed nodes,
 * links from an output socket to an input socket, and values. No three.js
 * object and no shader code live in it. The viewport compiles it to TSL
 * (28.16.12), the render engine the owner provides reads the same graph, and
 * glTF export reduces it to standard PBR parameters (`reduceToPbr`).
 *
 * Conventions every reader of the graph shares:
 *
 * - colours are stored as sRGB hex (`#rrggbb`), the way the rest of the scene
 *   stores them; arithmetic on colours happens in linear space;
 * - angles are radians;
 * - an input with a link ignores its stored value (the value is kept, so
 *   unlinking gives it back);
 * - a vector input whose socket says `implicit` takes that coordinate when it
 *   is not linked (until #731 brings real UVs, `uv` is the box projection).
 */

export type Vec2 = [number, number]
export type Vec3 = [number, number, number]

/** What flows along a link. */
export type SocketType = 'float' | 'color' | 'vector' | 'shader'

/** One stop of a colour ramp: where (0…1), which colour, how opaque. */
export interface RampStop {
  position: number
  color: string
  alpha: number
}

/** Control points (x, y in 0…1) of the RGB curves node: combined, red, green, blue. */
export interface CurveSet {
  c: Vec2[]
  r: Vec2[]
  g: Vec2[]
  b: Vec2[]
}

export type NodeValue = number | string | boolean | Vec3 | RampStop[] | CurveSet | null

export interface GraphNode {
  id: string
  /** A node type of the catalogue (`NODE_TYPES`). */
  type: string
  /** Where the node sits in the editor, in editor units. */
  position: Vec2
  /** Input sockets' unlinked values and the node's own settings, by id. */
  values: Record<string, NodeValue>
  /** The frame this node sits in, when it sits in one. */
  parent?: string
  /** The name shown instead of the node type's, when someone gave it one. */
  label?: string
  /** Left out of the material: what flows into it flows past it (`activeGraph`). */
  muted?: true
  /** Drawn as its title only. */
  collapsed?: true
}

export interface SocketRef {
  node: string
  socket: string
}

/** From an output socket to an input socket. An input takes at most one link. */
export interface GraphLink {
  id: string
  from: SocketRef
  to: SocketRef
}

export interface MaterialGraph {
  version: 1
  nodes: Record<string, GraphNode>
  links: GraphLink[]
}
