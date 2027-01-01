import type { CurveSet, NodeValue, RampStop, SocketType, Vec2, Vec3 } from './types'

/**
 * The node catalogue, as data: every node a material graph may hold, its
 * typed input and output sockets, the values its inputs take when nothing is
 * linked, and its own settings (an operation, a blend mode, an image).
 *
 * The viewport's compiler, the render engine and the node editor all read
 * this one table; nothing about a node lives anywhere else. Names are not
 * here: they are words, EN and IT, beside the studio's (`materialWords.ts`).
 *
 * No node groups in this first version (#739).
 *
 * The node editor's library (28.16.13, the Figma "Forge — Materiali" frames)
 * added the nodes its families name that #739 did not: Attribute, Triplanar,
 * Transform vector, Compare, and the shaders a person reaches for before a
 * full PBR surface — Glass, Diffuse, Metal, Transparent, Add shader — plus a
 * Volume shader and the material output's Volume input.
 */

export type NodeCategory = 'output' | 'shader' | 'input' | 'texture' | 'color' | 'vector' | 'converter' | 'layout'

export const NODE_CATEGORIES: readonly NodeCategory[] = ['output', 'shader', 'input', 'texture', 'color', 'vector', 'converter', 'layout']

/** The coordinate an unlinked vector input takes from the surface. */
export type Implicit = 'uv' | 'generated' | 'object' | 'normal'

/** How the node editor should show a float: a hint, never a rule. */
export type FloatSubtype = 'factor' | 'angle' | 'distance'

export interface SocketDef {
  id: string
  type: SocketType
  /** An input's value while nothing is linked to it. Absent for shaders and implicit vectors. */
  default?: number | string | Vec3
  /** Hard limits of a float input: a stored value outside them is clamped. */
  min?: number
  max?: number
  /** A vector input that, unlinked, takes this coordinate of the surface. */
  implicit?: Implicit
  subtype?: FloatSubtype
}

export type PropDef =
  | { id: string; kind: 'enum'; options: readonly string[]; default: string }
  | { id: string; kind: 'bool'; default: boolean }
  | { id: string; kind: 'number'; default: number; min?: number; max?: number }
  | { id: string; kind: 'color'; default: string }
  | { id: string; kind: 'string'; default: string }
  /** An image asset of the project, or none. */
  | { id: string; kind: 'asset'; default: null }
  | { id: string; kind: 'ramp'; default: RampStop[] }
  | { id: string; kind: 'curves'; default: CurveSet }

export interface NodeDef {
  type: NodeType
  category: NodeCategory
  inputs: readonly SocketDef[]
  outputs: readonly SocketDef[]
  props: readonly PropDef[]
  /** At most one per graph. */
  unique?: boolean
  /** Its sockets take the type of what is linked into it (the reroute). */
  passThrough?: boolean
}

export const NODE_TYPES = [
  // output
  'materialOutput',
  // shaders
  'pbr',
  'glass',
  'diffuse',
  'metal',
  'emission',
  'transparent',
  'mixShader',
  'addShader',
  'volume',
  // inputs
  'textureCoordinate',
  'uvMap',
  'geometry',
  'objectInfo',
  'cameraData',
  'fresnel',
  'layerWeight',
  'value',
  'rgb',
  'attribute',
  // textures
  'imageTexture',
  'noiseTexture',
  'voronoiTexture',
  'gradientTexture',
  'checkerTexture',
  'brickTexture',
  'waveTexture',
  'whiteNoiseTexture',
  'triplanarTexture',
  // colour
  'mixColor',
  'hueSaturation',
  'brightContrast',
  'gamma',
  'invert',
  'rgbCurves',
  'colorRamp',
  // vector
  'mapping',
  'normalMap',
  'bump',
  'displacement',
  'vectorMath',
  'vectorRotate',
  'vectorTransform',
  'mixVector',
  // converters
  'math',
  'mapRange',
  'clamp',
  'compare',
  'mixFloat',
  'separateXyz',
  'combineXyz',
  'separateRgb',
  'combineRgb',
  'separateHsv',
  'combineHsv',
  'rgbToBw',
  'blackbody',
  // layout
  'frame',
  'reroute',
] as const

export type NodeType = (typeof NODE_TYPES)[number]

/* ---------------- options ---------------- */

export const MATH_OPERATIONS = [
  'add', 'subtract', 'multiply', 'divide', 'multiplyAdd', 'power', 'logarithm', 'sqrt', 'inverseSqrt', 'absolute', 'exponent',
  'minimum', 'maximum', 'lessThan', 'greaterThan', 'sign', 'compare', 'smoothMin', 'smoothMax',
  'round', 'floor', 'ceil', 'truncate', 'fraction', 'truncatedModulo', 'flooredModulo', 'wrap', 'snap', 'pingPong',
  'sine', 'cosine', 'tangent', 'arcsine', 'arccosine', 'arctangent', 'arctan2', 'sinh', 'cosh', 'tanh', 'radians', 'degrees',
] as const

export const VECTOR_OPERATIONS = [
  'add', 'subtract', 'multiply', 'divide', 'multiplyAdd', 'cross', 'project', 'reflect', 'refract', 'faceforward',
  'dot', 'distance', 'length', 'scale', 'normalize', 'absolute', 'power', 'sign', 'minimum', 'maximum',
  'floor', 'ceil', 'fraction', 'modulo', 'wrap', 'snap', 'sine', 'cosine', 'tangent',
] as const

export const BLEND_MODES = [
  'mix', 'darken', 'multiply', 'burn', 'lighten', 'screen', 'dodge', 'add', 'overlay', 'softLight', 'linearLight',
  'difference', 'exclusion', 'subtract', 'divide', 'hue', 'saturation', 'color', 'value',
] as const

/** Compare's operators: 1 when the comparison holds, 0 when it does not. */
export const COMPARE_OPERATIONS = ['greaterThan', 'greaterEqual', 'lessThan', 'lessEqual', 'equal', 'notEqual'] as const

/** The spaces Transform vector converts between. */
const SPACES = ['object', 'world', 'camera'] as const

const DIMENSIONS = ['1d', '2d', '3d', '4d'] as const

/* ---------------- builders ---------------- */

const float = (id: string, value: number, min?: number, max?: number, subtype?: FloatSubtype): SocketDef => {
  const def: SocketDef = { id, type: 'float', default: value }
  if (min !== undefined) def.min = min
  if (max !== undefined) def.max = max
  if (subtype) def.subtype = subtype
  return def
}
const factor = (id: string, value: number): SocketDef => float(id, value, 0, 1, 'factor')
const angle = (id: string, value = 0): SocketDef => float(id, value, undefined, undefined, 'angle')
const color = (id: string, value: string): SocketDef => ({ id, type: 'color', default: value })
const vector = (id: string, value: Vec3 = [0, 0, 0]): SocketDef => ({ id, type: 'vector', default: value })
const coordinate = (id: string, implicit: Implicit): SocketDef => ({ id, type: 'vector', implicit })
const shader = (id: string): SocketDef => ({ id, type: 'shader' })
const out = (id: string, type: SocketType): SocketDef => ({ id, type })

const choice = (id: string, options: readonly string[], value = options[0]): PropDef => ({ id, kind: 'enum', options, default: value })
const flag = (id: string, value: boolean): PropDef => ({ id, kind: 'bool', default: value })
const number = (id: string, value: number, min?: number, max?: number): PropDef => {
  const def: PropDef = { id, kind: 'number', default: value }
  if (min !== undefined) def.min = min
  if (max !== undefined) def.max = max
  return def
}

const IDENTITY: Vec2[] = [[0, 0], [1, 1]]

export const DEFAULT_RAMP: RampStop[] = [
  { position: 0, color: '#000000', alpha: 1 },
  { position: 1, color: '#ffffff', alpha: 1 },
]

export const DEFAULT_CURVES: CurveSet = { c: IDENTITY, r: IDENTITY, g: IDENTITY, b: IDENTITY }

const node = (type: NodeType, category: NodeCategory, inputs: SocketDef[], outputs: SocketDef[], props: PropDef[] = [], extra: Partial<NodeDef> = {}): NodeDef => ({
  type,
  category,
  inputs,
  outputs,
  props,
  ...extra,
})

/* ---------------- the catalogue ---------------- */

export const CATALOGUE: Record<NodeType, NodeDef> = {
  /** Volume takes a Volume shader: what fills the inside of the surface. */
  materialOutput: node('materialOutput', 'output', [shader('surface'), shader('volume'), vector('displacement')], [], [], { unique: true }),

  /** Every parameter of a physical material (three.js's MeshPhysicalMaterial, glTF's PBR and its extensions). */
  pbr: node('pbr', 'shader', [
    color('baseColor', '#cccccc'),
    factor('metallic', 0),
    factor('roughness', 0.5),
    float('ior', 1.45, 1, 3),
    factor('alpha', 1),
    coordinate('normal', 'normal'),
    /** Ambient occlusion: 1 lets the environment's light in, 0 keeps it out (28.16.7; glTF's occlusion texture). */
    factor('occlusion', 1),
    factor('specularIntensity', 1),
    color('specularColor', '#ffffff'),
    factor('anisotropy', 0),
    angle('anisotropyRotation'),
    factor('sheen', 0),
    color('sheenColor', '#ffffff'),
    factor('sheenRoughness', 1),
    factor('clearcoat', 0),
    factor('clearcoatRoughness', 0),
    coordinate('clearcoatNormal', 'normal'),
    factor('transmission', 0),
    float('thickness', 0, 0, undefined, 'distance'),
    color('attenuationColor', '#ffffff'),
    /** 0 = light is not absorbed however far it travels (three.js's Infinity). */
    float('attenuationDistance', 0, 0, undefined, 'distance'),
    factor('iridescence', 0),
    float('iridescenceIor', 1.3, 1, 2.333),
    /** Nanometres. */
    float('iridescenceThicknessMin', 100, 0),
    float('iridescenceThicknessMax', 400, 0),
    color('emissionColor', '#ffffff'),
    float('emissionStrength', 0, 0, 1000),
  ], [out('bsdf', 'shader')]),
  /** A clear dielectric: the PBR surface with full transmission, tinted. */
  glass: node('glass', 'shader', [color('tint', '#f0c27c'), factor('roughness', 0.08), float('ior', 1.45, 1, 3), coordinate('normal', 'normal')], [out('shader', 'shader')]),
  /** A matte surface: no metal, no transmission. */
  diffuse: node('diffuse', 'shader', [color('baseColor', '#d0ccd0'), factor('roughness', 0.5), coordinate('normal', 'normal')], [out('shader', 'shader')]),
  /** A conductor: the PBR surface fully metallic, its tint the reflection's colour. */
  metal: node('metal', 'shader', [color('tint', '#c7cad3'), factor('roughness', 0.2), factor('anisotropy', 0), coordinate('normal', 'normal')], [out('shader', 'shader')]),
  emission: node('emission', 'shader', [color('color', '#ffffff'), float('strength', 1, 0, 1000)], [out('emission', 'shader')]),
  /** Lets what is behind through, tinted: alpha 0 under a coloured filter. */
  transparent: node('transparent', 'shader', [color('tint', '#ffffff')], [out('shader', 'shader')]),
  /** Mixes the parameters of two shaders, weighted by the factor. */
  mixShader: node('mixShader', 'shader', [factor('fac', 0.5), shader('a'), shader('b')], [out('shader', 'shader')]),
  /** Two shaders' light added: reduced to flat parameters, their even mix with the emission summed. */
  addShader: node('addShader', 'shader', [shader('a'), shader('b')], [out('shader', 'shader')]),
  /** What fills a closed surface; it goes into the material output's Volume. */
  volume: node('volume', 'shader', [color('color', '#ffffff'), float('density', 1, 0, 1000), float('anisotropy', 0, -1, 1)], [out('volume', 'shader')]),

  textureCoordinate: node('textureCoordinate', 'input', [], [
    out('generated', 'vector'),
    out('normal', 'vector'),
    out('uv', 'vector'),
    out('object', 'vector'),
    /** The surface's position in the world. */
    out('world', 'vector'),
    out('camera', 'vector'),
    out('window', 'vector'),
    out('reflection', 'vector'),
  ]),
  uvMap: node('uvMap', 'input', [], [out('uv', 'vector')], [{ id: 'map', kind: 'string', default: '' }]),
  geometry: node('geometry', 'input', [], [
    out('position', 'vector'),
    out('normal', 'vector'),
    out('tangent', 'vector'),
    out('trueNormal', 'vector'),
    out('incoming', 'vector'),
    out('backfacing', 'float'),
  ]),
  objectInfo: node('objectInfo', 'input', [], [
    out('location', 'vector'),
    out('color', 'color'),
    out('alpha', 'float'),
    out('objectIndex', 'float'),
    out('materialIndex', 'float'),
    out('random', 'float'),
  ]),
  cameraData: node('cameraData', 'input', [], [out('viewVector', 'vector'), out('viewZDepth', 'float'), out('viewDistance', 'float')]),
  fresnel: node('fresnel', 'input', [float('ior', 1.45, 0, 1000), coordinate('normal', 'normal')], [out('fac', 'float')]),
  layerWeight: node('layerWeight', 'input', [factor('blend', 0.5), coordinate('normal', 'normal')], [out('fresnel', 'float'), out('facing', 'float')]),
  value: node('value', 'input', [], [out('value', 'float')], [number('value', 0.5)]),
  rgb: node('rgb', 'input', [], [out('color', 'color')], [{ id: 'color', kind: 'color', default: '#cccccc' }]),
  /** A named attribute of the mesh (vertex colours, a second UV set…); empty reads the first colour attribute. */
  attribute: node('attribute', 'input', [], [out('color', 'color'), out('vector', 'vector'), out('value', 'float'), out('alpha', 'float')], [
    { id: 'attributeName', kind: 'string', default: '' },
  ]),

  /** An image of the project, laid flat on the UVs or projected from the three axes (box). */
  imageTexture: node('imageTexture', 'texture', [coordinate('vector', 'uv')], [out('color', 'color'), out('alpha', 'float')], [
    { id: 'image', kind: 'asset', default: null },
    choice('projection', ['flat', 'box']),
    number('blend', 0, 0, 1),
    choice('interpolation', ['linear', 'closest', 'cubic']),
    choice('extension', ['repeat', 'extend', 'clip', 'mirror']),
    choice('colorSpace', ['srgb', 'nonColor']),
  ]),
  noiseTexture: node('noiseTexture', 'texture', [
    coordinate('vector', 'generated'),
    float('w', 0),
    float('scale', 5),
    float('detail', 2, 0, 15),
    factor('roughness', 0.5),
    float('lacunarity', 2, 0, 1000),
    float('distortion', 0),
  ], [out('fac', 'float'), out('color', 'color')], [choice('dimensions', DIMENSIONS, '3d'), flag('normalize', true)]),
  voronoiTexture: node('voronoiTexture', 'texture', [
    coordinate('vector', 'generated'),
    float('w', 0),
    float('scale', 5),
    float('detail', 0, 0, 15),
    factor('roughness', 0.5),
    float('lacunarity', 2, 0, 1000),
    factor('randomness', 1),
    float('exponent', 0.5, 0, 32),
  ], [out('distance', 'float'), out('color', 'color'), out('position', 'vector')], [
    choice('dimensions', DIMENSIONS, '3d'),
    choice('feature', ['f1', 'f2', 'smoothF1', 'distanceToEdge', 'nSphereRadius']),
    choice('metric', ['euclidean', 'manhattan', 'chebychev', 'minkowski']),
    flag('normalize', false),
  ]),
  gradientTexture: node('gradientTexture', 'texture', [coordinate('vector', 'generated')], [out('color', 'color'), out('fac', 'float')], [
    choice('gradient', ['linear', 'quadratic', 'easing', 'diagonal', 'spherical', 'quadraticSphere', 'radial']),
  ]),
  checkerTexture: node('checkerTexture', 'texture', [
    coordinate('vector', 'generated'),
    color('color1', '#cccccc'),
    color('color2', '#333333'),
    float('scale', 5),
  ], [out('color', 'color'), out('fac', 'float')]),
  brickTexture: node('brickTexture', 'texture', [
    coordinate('vector', 'generated'),
    color('color1', '#cccccc'),
    color('color2', '#333333'),
    color('mortar', '#000000'),
    float('scale', 5),
    float('mortarSize', 0.02, 0, 0.125),
    factor('mortarSmooth', 0.1),
    float('bias', 0, -1, 1),
    float('brickWidth', 0.5, 0.01, 100),
    float('rowHeight', 0.25, 0.01, 100),
  ], [out('color', 'color'), out('fac', 'float')], [
    number('offset', 0.5, 0, 1),
    number('offsetFrequency', 2, 1, 99),
    number('squash', 1, 0, 99),
    number('squashFrequency', 2, 1, 99),
  ]),
  waveTexture: node('waveTexture', 'texture', [
    coordinate('vector', 'generated'),
    float('scale', 5),
    float('distortion', 0),
    float('detail', 2, 0, 15),
    float('detailScale', 1),
    factor('detailRoughness', 0.5),
    angle('phaseOffset'),
  ], [out('color', 'color'), out('fac', 'float')], [
    choice('waveType', ['bands', 'rings']),
    choice('direction', ['x', 'y', 'z', 'diagonal', 'spherical']),
    choice('profile', ['sine', 'saw', 'triangle']),
  ]),
  whiteNoiseTexture: node('whiteNoiseTexture', 'texture', [coordinate('vector', 'generated'), float('w', 0)], [out('value', 'float'), out('color', 'color')], [
    choice('dimensions', DIMENSIONS, '3d'),
  ]),
  /** An image projected from the three axes and blended where they meet: no UVs needed. */
  triplanarTexture: node('triplanarTexture', 'texture', [coordinate('vector', 'object'), coordinate('normal', 'normal'), factor('blend', 0.2)], [out('color', 'color')], [
    { id: 'image', kind: 'asset', default: null },
    choice('space', ['object', 'world']),
  ]),

  mixColor: node('mixColor', 'color', [factor('fac', 0.5), color('a', '#808080'), color('b', '#808080')], [out('result', 'color')], [
    choice('blend', BLEND_MODES),
    flag('clampFactor', true),
    flag('clampResult', false),
  ]),
  hueSaturation: node('hueSaturation', 'color', [
    factor('hue', 0.5),
    float('saturation', 1, 0, 2),
    float('value', 1, 0, 2),
    factor('fac', 1),
    color('color', '#cccccc'),
  ], [out('color', 'color')]),
  brightContrast: node('brightContrast', 'color', [color('color', '#ffffff'), float('bright', 0), float('contrast', 0)], [out('color', 'color')]),
  gamma: node('gamma', 'color', [color('color', '#ffffff'), float('gamma', 1, 0.001, 10)], [out('color', 'color')]),
  invert: node('invert', 'color', [factor('fac', 1), color('color', '#000000')], [out('color', 'color')]),
  rgbCurves: node('rgbCurves', 'color', [factor('fac', 1), color('color', '#ffffff')], [out('color', 'color')], [{ id: 'curves', kind: 'curves', default: DEFAULT_CURVES }]),
  colorRamp: node('colorRamp', 'color', [factor('fac', 0.5)], [out('color', 'color'), out('alpha', 'float')], [
    { id: 'ramp', kind: 'ramp', default: DEFAULT_RAMP },
    choice('interpolation', ['linear', 'constant', 'ease', 'bSpline', 'cardinal']),
  ]),

  mapping: node('mapping', 'vector', [vector('vector'), vector('location'), vector('rotation'), vector('scale', [1, 1, 1])], [out('vector', 'vector')], [
    choice('mappingType', ['point', 'texture', 'vector', 'normal']),
  ]),
  normalMap: node('normalMap', 'vector', [float('strength', 1, 0, 10), color('color', '#8080ff')], [out('normal', 'vector')], [
    choice('space', ['tangent', 'object', 'world']),
    { id: 'map', kind: 'string', default: '' },
  ]),
  bump: node('bump', 'vector', [factor('strength', 1), float('distance', 1, 0, 1000, 'distance'), float('height', 1), coordinate('normal', 'normal')], [out('normal', 'vector')], [
    flag('invert', false),
  ]),
  displacement: node('displacement', 'vector', [float('height', 0), float('midlevel', 0.5), float('scale', 1), coordinate('normal', 'normal')], [out('displacement', 'vector')], [
    choice('space', ['object', 'world']),
  ]),
  vectorMath: node('vectorMath', 'vector', [vector('a'), vector('b'), vector('c'), float('scale', 1)], [out('vector', 'vector'), out('value', 'float')], [
    choice('operation', VECTOR_OPERATIONS),
  ]),
  vectorRotate: node('vectorRotate', 'vector', [vector('vector'), vector('center'), vector('axis', [0, 0, 1]), angle('angle'), vector('rotation')], [out('vector', 'vector')], [
    choice('rotationType', ['axisAngle', 'x', 'y', 'z', 'euler']),
    flag('invert', false),
  ]),
  /** A point, direction or normal carried from one space to another. */
  vectorTransform: node('vectorTransform', 'vector', [vector('vector')], [out('vector', 'vector')], [
    choice('transformType', ['point', 'vector', 'normal']),
    choice('from', SPACES, 'object'),
    choice('to', SPACES, 'world'),
  ]),
  mixVector: node('mixVector', 'vector', [factor('fac', 0.5), vector('a'), vector('b')], [out('result', 'vector')], [flag('clampFactor', true)]),

  math: node('math', 'converter', [float('a', 0.5), float('b', 0.5), float('c', 0)], [out('value', 'float')], [choice('operation', MATH_OPERATIONS), flag('clamp', false)]),
  mapRange: node('mapRange', 'converter', [
    float('value', 1),
    float('fromMin', 0),
    float('fromMax', 1),
    float('toMin', 0),
    float('toMax', 1),
    float('steps', 4),
  ], [out('result', 'float')], [choice('interpolation', ['linear', 'stepped', 'smoothstep', 'smootherstep']), flag('clamp', true)]),
  clamp: node('clamp', 'converter', [float('value', 1), float('min', 0), float('max', 1)], [out('result', 'float')], [choice('clampType', ['minMax', 'range'])]),
  /** 1 where the comparison holds, else 0: a yes or no as a value. `epsilon` is how near counts as equal. */
  compare: node('compare', 'converter', [float('a', 0), float('b', 0.5), float('epsilon', 0.001, 0)], [out('result', 'float')], [choice('operation', COMPARE_OPERATIONS)]),
  mixFloat: node('mixFloat', 'converter', [factor('fac', 0.5), float('a', 0), float('b', 1)], [out('result', 'float')], [flag('clampFactor', true)]),
  separateXyz: node('separateXyz', 'converter', [vector('vector')], [out('x', 'float'), out('y', 'float'), out('z', 'float')]),
  combineXyz: node('combineXyz', 'converter', [float('x', 0), float('y', 0), float('z', 0)], [out('vector', 'vector')]),
  separateRgb: node('separateRgb', 'converter', [color('color', '#cccccc')], [out('r', 'float'), out('g', 'float'), out('b', 'float')]),
  combineRgb: node('combineRgb', 'converter', [float('r', 0), float('g', 0), float('b', 0)], [out('color', 'color')]),
  separateHsv: node('separateHsv', 'converter', [color('color', '#cccccc')], [out('h', 'float'), out('s', 'float'), out('v', 'float')]),
  combineHsv: node('combineHsv', 'converter', [float('h', 0), float('s', 0), float('v', 0)], [out('color', 'color')]),
  rgbToBw: node('rgbToBw', 'converter', [color('color', '#808080')], [out('value', 'float')]),
  /** Kelvin. */
  blackbody: node('blackbody', 'converter', [float('temperature', 1500, 800, 12000)], [out('color', 'color')]),

  frame: node('frame', 'layout', [], [], [number('width', 400, 40, 10000), number('height', 300, 40, 10000), { id: 'color', kind: 'color', default: '#948cc0' }]),
  /** Typed by what is linked into it: colour while nothing is. */
  reroute: node('reroute', 'layout', [out('input', 'color')], [out('output', 'color')], [], { passThrough: true }),
}

export function isNodeType(type: unknown): type is NodeType {
  return typeof type === 'string' && Object.prototype.hasOwnProperty.call(CATALOGUE, type)
}

export function nodeDef(type: string): NodeDef | undefined {
  return isNodeType(type) ? CATALOGUE[type] : undefined
}

export function inputDef(type: string, socket: string): SocketDef | undefined {
  return nodeDef(type)?.inputs.find((s) => s.id === socket)
}

export function outputDef(type: string, socket: string): SocketDef | undefined {
  return nodeDef(type)?.outputs.find((s) => s.id === socket)
}

export function propDef(type: string, id: string): PropDef | undefined {
  return nodeDef(type)?.props.find((p) => p.id === id)
}

/** The value a fresh node of a type holds for each of its inputs and settings. */
export function defaultValues(type: NodeType): Record<string, NodeValue> {
  const def = CATALOGUE[type]
  const values: Record<string, NodeValue> = {}
  for (const input of def.inputs) if (input.default !== undefined) values[input.id] = copy(input.default)
  for (const prop of def.props) values[prop.id] = copy(prop.default)
  return values
}

function copy(value: NodeValue): NodeValue {
  if (Array.isArray(value)) return value.map((v) => (typeof v === 'object' && v !== null ? { ...v } : v)) as NodeValue
  if (value && typeof value === 'object') {
    const curves = value as CurveSet
    return { c: curves.c.map((p) => [...p] as Vec2), r: curves.r.map((p) => [...p] as Vec2), g: curves.g.map((p) => [...p] as Vec2), b: curves.b.map((p) => [...p] as Vec2) }
  }
  return value
}
