/**
 * WebGL2 plumbing for Forge's renderer (28.1): programs, tile textures and
 * render targets, and nothing about what is drawn with them.
 */

export interface Program {
  program: WebGLProgram
  u: Record<string, WebGLUniformLocation | null>
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('could not create a shader')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) {
    const log = gl.getShaderInfoLog(shader)
    gl.deleteShader(shader)
    throw new Error(`shader failed to compile: ${log}`)
  }
  return shader
}

export function program(gl: WebGL2RenderingContext, vs: string, fs: string, uniforms: readonly string[]): Program {
  const p = gl.createProgram()
  if (!p) throw new Error('could not create a program')
  const v = compile(gl, gl.VERTEX_SHADER, vs)
  const f = compile(gl, gl.FRAGMENT_SHADER, fs)
  gl.attachShader(p, v)
  gl.attachShader(p, f)
  gl.bindAttribLocation(p, 0, 'a_quad')
  gl.linkProgram(p)
  gl.deleteShader(v)
  gl.deleteShader(f)
  if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`program failed to link: ${gl.getProgramInfoLog(p)}`)
  }
  const u: Record<string, WebGLUniformLocation | null> = {}
  for (const name of uniforms) u[name] = gl.getUniformLocation(p, name)
  return { program: p, u }
}

/** A texture and the framebuffer that renders into it. */
export interface Target {
  texture: WebGLTexture
  framebuffer: WebGLFramebuffer
  width: number
  height: number
  bytes: number
}

export type TargetFormat = 'rgba16f' | 'rgba8'

export function createTarget(gl: WebGL2RenderingContext, width: number, height: number, format: TargetFormat): Target | null {
  const texture = gl.createTexture()
  const framebuffer = gl.createFramebuffer()
  if (!texture || !framebuffer) return null
  gl.bindTexture(gl.TEXTURE_2D, texture)
  if (format === 'rgba16f') gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null)
  else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
  const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  if (!complete) {
    gl.deleteTexture(texture)
    gl.deleteFramebuffer(framebuffer)
    return null
  }
  return { texture, framebuffer, width, height, bytes: width * height * (format === 'rgba16f' ? 8 : 4) }
}

export function deleteTarget(gl: WebGL2RenderingContext, t: Target): void {
  gl.deleteTexture(t.texture)
  gl.deleteFramebuffer(t.framebuffer)
}

/** The kind of sampler a tile texture is read through. */
export type TexKind = 'unorm' | 'uint'

export interface TileTexture {
  texture: WebGLTexture
  kind: TexKind
  bytes: number
  lastUsed: number
}

/**
 * Upload a tile. 8-bit tiles are normalised textures; 16-bit ones are integer
 * textures read with `texelFetch` and divided by 65535 in the shader, so no
 * precision is lost on the way to the GPU.
 */
export function uploadTile(gl: WebGL2RenderingContext, size: number, px: Uint8ClampedArray | Uint16Array, channels: 1 | 4): TileTexture | null {
  const texture = gl.createTexture()
  if (!texture) return null
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  const sixteen = px instanceof Uint16Array
  if (sixteen) {
    if (channels === 4) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16UI, size, size, 0, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, px)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16UI, size, size, 0, gl.RED_INTEGER, gl.UNSIGNED_SHORT, px)
  } else {
    const bytes = new Uint8Array(px.buffer, px.byteOffset, px.byteLength)
    if (channels === 4) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, bytes)
    else gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, bytes)
  }
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  return { texture, kind: sixteen ? 'uint' : 'unorm', bytes: px.byteLength, lastUsed: 0 }
}

/** A 1 × 1 texture of each kind, bound wherever a shader's sampler is not in use. */
export function dummyTextures(gl: WebGL2RenderingContext): { unorm: WebGLTexture; uint: WebGLTexture; unormR: WebGLTexture; uintR: WebGLTexture } {
  const make = (internal: number, format: number, type: number, data: ArrayBufferView) => {
    const t = gl.createTexture() as WebGLTexture
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, 1, 1, 0, format, type, data)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
    return t
  }
  return {
    unorm: make(gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)),
    uint: make(gl.RGBA16UI, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, new Uint16Array(4)),
    unormR: make(gl.R8, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(1)),
    uintR: make(gl.R16UI, gl.RED_INTEGER, gl.UNSIGNED_SHORT, new Uint16Array(1)),
  }
}
