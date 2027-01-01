import { paramsOf, valueOf, type Effect } from '../model/look'
import { IN_PART, PASSES, SHARED, type Pass } from './shaders'
import { SOFT_REACH } from './glsl'

/**
 * Effects, done by the graphics card (30.8). One context for the page: an effect
 * takes a surface and gives back a picture to be drawn at once, before the next
 * one is asked for. Where there is no WebGL a clip is shown without its effects,
 * and `effectsWork` says so.
 */

type Canvas = HTMLCanvasElement | OffscreenCanvas

const VERTEX = `#version 300 es
in vec2 at; out vec2 uv; void main() { uv = at * 0.5 + 0.5; gl_Position = vec4(at, 0.0, 1.0); }`

const fragment = (pass: Pass, effect: Effect): string => `#version 300 es
precision highp float;
in vec2 uv; out vec4 result;
uniform sampler2D before; uniform sampler2D given;
uniform vec2 size; uniform vec2 way; uniform float pad; uniform float time;
${paramsOf(effect.kind)
  .map((p) => `uniform ${p.color ? 'vec3' : 'float'} u_${p.id};`)
  .join('\n')}
vec4 S(vec2 p) { return texture(before, vec2(p.x / size.x, 1.0 - p.y / size.y)); }
vec4 T(vec2 p) { return texture(given, vec2(p.x / size.x, 1.0 - p.y / size.y)); }
vec4 U(vec4 c) { return c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : c; }
vec4 M(vec4 c) { return vec4(c.rgb * c.a, c.a); }
${SHARED}
${pass.more ?? ''}
vec4 run(vec2 p) { ${pass.body} }
void main() { result = run(vec2(uv.x, 1.0 - uv.y) * size); }`

interface Program {
  program: WebGLProgram
  at: Map<string, WebGLUniformLocation | null>
}

/** How far outside itself a clip's effects paint, in pixels of the sequence. */
export function reachOf(effects: readonly Effect[]): number {
  let out = 0
  for (const e of effects) {
    if (e.kind === 'blur') out += valueOf(e, 'radius') * SOFT_REACH
    else if (e.kind === 'glow' || e.kind === 'lensBlur') out += valueOf(e, 'radius')
    else if (e.kind === 'shadow') out += valueOf(e, 'distance') + valueOf(e, 'blur') * SOFT_REACH
    else if (e.kind === 'directionalBlur') out += valueOf(e, 'length') / 2
    else if (e.kind === 'split') out += valueOf(e, 'amount')
    else if (e.kind === 'stroke') out += valueOf(e, 'width')
    else if (e.kind === 'longShadow') out += valueOf(e, 'length')
    else if (e.kind === 'wiggle') out += valueOf(e, 'amount') * 1.5
    else if (e.kind === 'tilt') out += 200 * Math.max(...['tiltX', 'tiltY'].map((a) => Math.abs(Math.sin((valueOf(e, a) * Math.PI) / 180))))
    else if (e.kind === 'wave' || e.kind === 'ripple') out += valueOf(e, 'height')
    else if (e.kind === 'turbulence') out += valueOf(e, 'amount')
  }
  // a corner is put where a hand puts it, and what is drawn there has to have room
  const pinned = Math.max(0, ...effects.filter((e) => e.kind === 'cornerPin').map((e) => Math.max(...paramsOf('cornerPin').filter((p) => p.unit === 'px').map((p) => Math.abs(valueOf(e, p.id))))))
  return Math.min(600, Math.ceil(out)) + Math.ceil(Math.min(4000, pinned))
}

type Surfaces = { texture: WebGLTexture; frame: WebGLFramebuffer }[]
/** Sizes a card keeps surfaces for. */
const SIZES = 6

class Card {
  private readonly programs = new Map<string, Program | null>()
  /** Three to a size, the size asked for last at the end: a frame has a few sizes, and has them again at the next. */
  private readonly sets = new Map<string, Surfaces>()
  private width = 0
  private height = 0
  lost = false

  private constructor(
    readonly canvas: Canvas,
    private readonly gl: WebGL2RenderingContext,
  ) {
    const corners = gl.createBuffer()
    gl.bindBuffer(gl.ARRAY_BUFFER, corners)
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
    gl.enableVertexAttribArray(0)
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
  }

  /** The machine took it back: after a driver starts again, or with too many pages asking. */
  gone(): void {
    if (this.lost) return
    this.lost = true
    // not while something is being drawn with it
    setTimeout(() => {
      for (const fn of [...lost]) fn()
    }, 0)
  }

  static open(): Card | null {
    if (typeof document === 'undefined' && typeof OffscreenCanvas === 'undefined') return null
    try {
      const canvas: Canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(16, 16) : document.createElement('canvas')
      const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, premultipliedAlpha: true }) as WebGL2RenderingContext | null
      if (!gl) return null
      const card = new Card(canvas, gl)
      canvas.addEventListener('webglcontextlost', () => card.gone())
      return card
    } catch {
      return null
    }
  }

  private size(width: number, height: number): Surfaces {
    const { gl } = this
    if (width !== this.width || height !== this.height) {
      ;[this.width, this.height] = [width, height]
      this.canvas.width = width
      this.canvas.height = height
    }
    const key = `${width}x${height}`
    const have = this.sets.get(key)
    if (have) {
      this.sets.delete(key)
      this.sets.set(key, have)
      return have
    }
    if (this.sets.size >= SIZES) {
      const [oldest, gone] = [...this.sets][0]
      this.sets.delete(oldest)
      for (const { texture, frame } of gone) gl.deleteTexture(texture), gl.deleteFramebuffer(frame)
    }
    const made = [0, 1, 2].map(() => {
      const [texture, frame] = [gl.createTexture()!, gl.createFramebuffer()!]
      gl.bindTexture(gl.TEXTURE_2D, texture)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
      for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]] as const) gl.texParameteri(gl.TEXTURE_2D, name, value)
      gl.bindFramebuffer(gl.FRAMEBUFFER, frame)
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
      return { texture, frame }
    })
    this.sets.set(key, made)
    return made
  }

  private programOf(effect: Effect, i: number, pass: Pass): Program | null {
    const key = pass === IN_PART ? 'part' : `${effect.kind}.${i}`
    const have = this.programs.get(key)
    if (have !== undefined) return have
    const { gl } = this
    const compiled = (type: number, source: string) => {
      const s = gl.createShader(type)!
      gl.shaderSource(s, source)
      gl.compileShader(s)
      return s
    }
    const program = gl.createProgram()!
    gl.attachShader(program, compiled(gl.VERTEX_SHADER, VERTEX))
    const body = compiled(gl.FRAGMENT_SHADER, fragment(pass, effect))
    gl.attachShader(program, body)
    gl.bindAttribLocation(program, 0, 'at')
    gl.linkProgram(program)
    const made = gl.getProgramParameter(program, gl.LINK_STATUS) ? { program, at: new Map() } : null
    if (!made) console.error(`flux: effect ${key}`, gl.getShaderInfoLog(body))
    this.programs.set(key, made)
    return made
  }

  run(source: CanvasImageSource, width: number, height: number, effects: readonly Effect[], options: { unit: number; pad: number; time: number }): Canvas | null {
    const { gl } = this
    if (this.lost || gl.isContextLost()) return this.gone(), null
    // one that this card cannot do is left out, and the ones after it are done
    const steps = effects.flatMap((effect) => {
      const strength = valueOf(effect, 'strength')
      if (strength <= 0) return []
      const own = PASSES[effect.kind as keyof typeof PASSES] ?? []
      const made = (strength < 100 ? [...own, IN_PART] : own).map((pass, i, all) => ({ effect, pass, made: this.programOf(effect, i, pass), last: i === all.length - 1 }))
      return made.every((s) => s.made) ? made : []
    })
    if (!steps.length) return null
    let [input, spare, other] = this.size(width, height)
    gl.viewport(0, 0, width, height)
    gl.disable(gl.BLEND)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, input.texture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source as TexImageSource)
    let before = input
    steps.forEach(({ effect, pass, made, last }, n) => {
      const { program, at } = made!
      const place = (name: string) => {
        if (!at.has(name)) at.set(name, gl.getUniformLocation(program, name))
        return at.get(name)!
      }
      const into = before === spare ? other : spare
      gl.useProgram(program)
      gl.activeTexture(gl.TEXTURE0)
      gl.bindTexture(gl.TEXTURE_2D, before.texture)
      gl.activeTexture(gl.TEXTURE1)
      gl.bindTexture(gl.TEXTURE_2D, input.texture)
      gl.uniform1i(place('before'), 0)
      gl.uniform1i(place('given'), 1)
      gl.uniform2f(place('size'), width, height)
      gl.uniform1f(place('pad'), options.pad)
      gl.uniform1f(place('time'), options.time)
      if (pass.way) gl.uniform2f(place('way'), ...pass.way)
      for (const p of paramsOf(effect.kind)) {
        const v = valueOf(effect, p.id)
        if (p.color) gl.uniform3f(place(`u_${p.id}`), ((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255)
        else gl.uniform1f(place(`u_${p.id}`), p.unit === 'px' ? v * options.unit : v)
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, n === steps.length - 1 ? null : into.frame)
      gl.drawArrays(gl.TRIANGLES, 0, 3)
      before = into
      // what the next effect is given is what this one made: the three change places
      if (last) [input, spare, other] = into === spare ? [spare, input, other] : [other, spare, input]
    })
    // taken away halfway, what is on it is nothing
    if (gl.isContextLost()) return this.gone(), null
    return this.canvas
  }
}

let card: Card | null | undefined
const lost = new Set<() => void>()
/** Told when the graphics card was taken away: what was drawn with it is asked for again, and is done on another. */
export function onCardLost(fn: () => void): () => void {
  lost.add(fn)
  return () => void lost.delete(fn)
}

/** Times a picture went without its effects because there was no card to do them: a film being written says so. */
let without = 0
export const missedEffects = (): number => without

/** A surface with these effects done to it, to be drawn before anything else is asked for; null when they cannot be. */
export function withEffects(source: CanvasImageSource, width: number, height: number, effects: readonly Effect[], options: { unit: number; pad: number; time: number }): CanvasImageSource | null {
  for (let i = 0; i < 2; i++) {
    if (card === undefined || card?.lost) card = Card.open()
    const done = card?.run(source, width, height, effects, options)
    if (done) return done
    if (card && !card.lost) return null
  }
  if (effects.some((e) => valueOf(e, 'strength') > 0)) without++
  return null
}

export function effectsWork(): boolean {
  if (card === undefined) card = Card.open()
  return !!card
}
