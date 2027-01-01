import { BLEND_GLSL } from '../blend'
import { MASK_GLSL } from '../mask'

/**
 * The WebGL2 programs of the Trace renderer (26.1).
 *
 * ## Precision: positions relative to the eye, in two floats
 *
 * A GPU vertex is a 32-bit float, which has about seven significant digits. A
 * point at x = 12,000 in a document is therefore stored to within a
 * thousandth of a unit — and at 6400% a thousandth of a unit is six hundredths
 * of a pixel, enough for thin lines to crawl as the view pans. So every vertex
 * carries its position twice: the float nearest to it (`hi`) and the
 * remainder (`lo`). The shader subtracts the view origin, split the same way,
 * from each half *before* adding them — the large magnitudes cancel exactly,
 * and what is left is small enough for one float to hold precisely. It is the
 * standard "relative to eye" technique from planetary-scale renderers, and it
 * costs two floats a vertex.
 *
 * ## Premultiplied alpha throughout
 *
 * Every colour a shader writes is premultiplied, and blending is
 * `ONE, ONE_MINUS_SRC_ALPHA`. That is the only form in which compositing a
 * layer onto its parent is associative, and it is what the software rasteriser
 * does too, so the two agree.
 */

const HEADER = '#version 300 es\nprecision highp float;\n'

const POSITION = `
in vec4 a_pos;            // hi.xy, lo.xy
uniform vec4 u_origin;    // view origin, hi.xy, lo.xy
uniform mat2 u_linear;    // document units -> device pixels (scale and rotation)
uniform vec2 u_offset;    // device pixels
uniform vec2 u_size;      // target size in device pixels
vec4 place() {
  vec2 rel = (a_pos.xy - u_origin.xy) + (a_pos.zw - u_origin.zw);
  vec2 device = u_linear * rel + u_offset;
  vec2 clip = device / u_size * 2.0 - 1.0;
  return vec4(clip.x, -clip.y, 0.0, 1.0);
}
`

export const STENCIL_VS = `${HEADER}${POSITION}
void main() { gl_Position = place(); }
`

export const STENCIL_FS = `${HEADER}
out vec4 o_color;
void main() { o_color = vec4(0.0); }
`

export const COVER_VS = `${HEADER}${POSITION}
in vec4 a_color;          // premultiplied
out vec4 v_color;
void main() { v_color = a_color; gl_Position = place(); }
`

export const COVER_FS = `${HEADER}
in vec4 v_color;
out vec4 o_color;
void main() { o_color = v_color; }
`

/** A textured quad in device space: layer composites, the cached view, pixel preview. */
export const TEXTURE_VS = `${HEADER}
in vec2 a_quad;           // 0..1
uniform vec4 u_rect;      // x, y, w, h in device pixels of the target
uniform vec2 u_size;      // target size
uniform vec4 u_uv;        // u0, v0, u1, v1
out vec2 v_uv;
void main() {
  vec2 device = u_rect.xy + a_quad * u_rect.zw;
  vec2 clip = device / u_size * 2.0 - 1.0;
  v_uv = mix(u_uv.xy, u_uv.zw, a_quad);
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}
`

export const TEXTURE_FS = `${HEADER}
in vec2 v_uv;
uniform sampler2D u_tex;
uniform float u_opacity;
out vec4 o_color;
void main() { o_color = texture(u_tex, v_uv) * u_opacity; }
`

/**
 * Soft proofing (26.11), as the cached view is presented: each pixel looked
 * up in the proof's grid — `u_lutSize` slices of blue side by side, red
 * across, green down — trilinearly, by the hardware within a slice and here
 * across two. Where the grid says the colour will not print as it looks, and
 * the gamut warning is on, a diagonal hatch of grey: a pattern, so it does
 * not depend on telling one colour from another.
 */
export const PROOF_FS = `${HEADER}
in vec2 v_uv;
uniform sampler2D u_tex;
uniform sampler2D u_lut;
uniform float u_lutSize;
uniform int u_gamut;
out vec4 o_color;
vec4 lookup(vec3 c) {
  float n = u_lutSize;
  float bz = c.b * (n - 1.0);
  float b0 = min(floor(bz), n - 2.0);
  float f = bz - b0;
  vec2 rg = c.rg * (n - 1.0) + 0.5;
  vec2 uv0 = vec2((b0 * n + rg.x) / (n * n), rg.y / n);
  vec2 uv1 = vec2(((b0 + 1.0) * n + rg.x) / (n * n), rg.y / n);
  return mix(texture(u_lut, uv0), texture(u_lut, uv1), f);
}
void main() {
  vec4 p = texture(u_tex, v_uv);
  if (p.a <= 0.0) { o_color = p; return; }
  vec4 q = lookup(clamp(p.rgb / p.a, 0.0, 1.0));
  vec3 rgb = q.rgb;
  if (u_gamut == 1 && q.a > 0.5 && mod(gl_FragCoord.x - gl_FragCoord.y, 6.0) < 2.0) rgb = vec3(0.5);
  o_color = vec4(rgb * p.a, p.a);
}
`

/** A textured quad under an arbitrary 2-D affine map: the cached view under a pan or zoom. */
export const WARP_VS = `${HEADER}
in vec2 a_quad;
uniform mat3 u_map;       // unit texture square -> device pixels of the target
uniform vec2 u_size;
out vec2 v_uv;
void main() {
  vec3 device = u_map * vec3(a_quad, 1.0);
  vec2 clip = device.xy / u_size * 2.0 - 1.0;
  // the map starts in texture space, so the quad corner is its own coordinate
  v_uv = a_quad;
  gl_Position = vec4(clip.x, -clip.y, 0.0, 1.0);
}
`

/**
 * Paint that varies with position (26.5): the vertex shader hands the fragment
 * its position relative to the eye — the same subtraction `place()` does, so
 * it is exact at any distance from the origin — and the fragment maps it into
 * the paint's own space with a 3×3 matrix whose translation already includes
 * the eye.
 */
export const PAINT_VS = `${HEADER}${POSITION}
out vec2 v_rel;
void main() {
  v_rel = (a_pos.xy - u_origin.xy) + (a_pos.zw - u_origin.zw);
  gl_Position = place();
}
`

/**
 * Gradients: linear, radial and conic read a position along the ramp from the
 * frame and sample the ramp texture at it; freeform reads the unit square and
 * samples its baked grid. The arithmetic is `render/paint.ts`'s, line for line:
 * texel centres at (i + ½) / N, the ramp's sample i at t = i / (N − 1), straight
 * colour interpolated and premultiplied afterwards.
 */
export const GRADIENT_FS = `${HEADER}
in vec2 v_rel;
uniform mat3 u_toPaint;
uniform int u_shape;      // 0 linear, 1 radial, 2 conic, 3 freeform, 4 image
uniform sampler2D u_ramp;
uniform float u_rampSize;
uniform float u_opacity;
out vec4 o_color;
void main() {
  vec2 f = (u_toPaint * vec3(v_rel, 1.0)).xy;
  if (u_shape == 4) {
    // an image's texture is premultiplied already
    o_color = texture(u_ramp, f) * u_opacity;
    return;
  }
  vec4 c;
  if (u_shape == 3) {
    c = texture(u_ramp, f);
  } else {
    float t = u_shape == 0 ? f.x : (u_shape == 1 ? length(f) : fract(atan(f.y, f.x) / 6.283185307179586 + 1.0));
    t = clamp(t, 0.0, 1.0);
    c = texture(u_ramp, vec2((t * (u_rampSize - 1.0) + 0.5) / u_rampSize, 0.5));
  }
  float a = c.a * u_opacity;
  o_color = vec4(c.rgb * a, a);
}
`

/**
 * A pattern drawn from its tile texture — the path taken when so many tiles
 * are on screen that drawing each one's artwork would cost more than the
 * texture loses. Brick tilings shift every other row or column by half a
 * tile before the texture repeats.
 */
export const PATTERN_FS = `${HEADER}
in vec2 v_rel;
uniform mat3 u_toPaint;   // eye-relative document -> pattern space
uniform vec2 u_tile;
uniform int u_tiling;     // 0 grid, 1 brick rows, 2 brick columns
uniform sampler2D u_tex;
uniform float u_opacity;
out vec4 o_color;
void main() {
  vec2 p = (u_toPaint * vec3(v_rel, 1.0)).xy;
  if (u_tiling == 1) p.x -= mod(floor(p.y / u_tile.y), 2.0) * 0.5 * u_tile.x;
  if (u_tiling == 2) p.y -= mod(floor(p.x / u_tile.x), 2.0) * 0.5 * u_tile.y;
  vec2 uv = p / u_tile;
  // the tile was rendered through a framebuffer, so its rows are bottom-up
  o_color = texture(u_tex, vec2(uv.x, -uv.y)) * u_opacity;
}
`

/** A layer composited onto a copy of its backdrop with a blend mode (26.5). */
export const BLEND_FS = `${HEADER}
in vec2 v_uv;
uniform sampler2D u_tex;
uniform sampler2D u_dst;
uniform float u_opacity;
uniform int u_mode;
out vec4 o_color;
${BLEND_GLSL}
void main() {
  o_color = composite(u_mode, texture(u_dst, v_uv), texture(u_tex, v_uv) * u_opacity);
}
`

/**
 * Raster effects (26.6), three small programs over same-sized textures:
 *
 * - **blur**: one direction of a separable Gaussian. A large standard
 *   deviation is sampled with a stride — linear filtering fills between the
 *   taps — so the loop never runs past 64 taps a side.
 * - **alpha**: an effect's source, the layer's alpha shifted (a shadow's
 *   offset) or its complement (what is outside the shape).
 * - **tint**: a blurred alpha plane coloured, and for inner effects masked by
 *   the layer's own alpha, exactly as `render/filters.ts` does it.
 */
export const BLUR_FS = `${HEADER}
in vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_step;
uniform float u_sigma;
uniform int u_taps;
out vec4 o_color;
void main() {
  float s2 = 2.0 * u_sigma * u_sigma;
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int i = -64; i <= 64; i++) {
    if (i < -u_taps || i > u_taps) continue;
    float w = exp(-float(i * i) / s2);
    acc += texture(u_tex, v_uv + u_step * float(i)) * w;
    wsum += w;
  }
  o_color = acc / wsum;
}
`

export const ALPHA_FS = `${HEADER}
in vec2 v_uv;
uniform sampler2D u_tex;
uniform vec2 u_shift;
uniform int u_complement;
out vec4 o_color;
void main() {
  vec2 uv = v_uv - u_shift;
  float a = (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) ? 0.0 : texture(u_tex, uv).a;
  if (u_complement == 1) a = 1.0 - a;
  o_color = vec4(0.0, 0.0, 0.0, a);
}
`

export const TINT_FS = `${HEADER}
in vec2 v_uv;
uniform sampler2D u_tex;
uniform sampler2D u_mask;
uniform int u_inner;      // 0 outside, 1 inner shadow, 2 inner glow
uniform vec4 u_color;     // straight rgb; a = colour alpha × opacity
out vec4 o_color;
void main() {
  float a = texture(u_tex, v_uv).a;
  float m = texture(u_mask, v_uv).a;
  if (u_inner == 1) a *= m;
  else if (u_inner == 2) a = (1.0 - a) * m;
  a = clamp(a, 0.0, 1.0) * u_color.a;
  o_color = vec4(u_color.rgb * a, a);
}
`

/**
 * An opacity mask (26.7): the layer times the mask's opacity — or, for a layer
 * that began as the backdrop, the backdrop where the mask hides it.
 */
export const MASK_FS = `${HEADER}
in vec2 v_uv;
uniform sampler2D u_tex;
uniform sampler2D u_mask;
uniform sampler2D u_dst;
uniform int u_invert;
uniform int u_clip;
uniform int u_backdrop;
out vec4 o_color;
${MASK_GLSL}
void main() {
  float k = maskOpacity(texture(u_mask, v_uv), u_invert == 1, u_clip == 1);
  vec4 c = texture(u_tex, v_uv) * k;
  if (u_backdrop == 1) c += texture(u_dst, v_uv) * (1.0 - k);
  o_color = c;
}
`

export interface ProgramInfo {
  program: WebGLProgram
  attribs: Record<string, number>
  uniforms: Record<string, WebGLUniformLocation | null>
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

export function createProgram(
  gl: WebGL2RenderingContext,
  vs: string,
  fs: string,
  attribs: readonly string[],
  uniforms: readonly string[],
): ProgramInfo {
  const program = gl.createProgram()
  if (!program) throw new Error('could not create a program')
  const v = compile(gl, gl.VERTEX_SHADER, vs)
  const f = compile(gl, gl.FRAGMENT_SHADER, fs)
  gl.attachShader(program, v)
  gl.attachShader(program, f)
  gl.linkProgram(program)
  gl.deleteShader(v)
  gl.deleteShader(f)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS) && !gl.isContextLost()) {
    throw new Error(`program failed to link: ${gl.getProgramInfoLog(program)}`)
  }
  const a: Record<string, number> = {}
  for (const name of attribs) a[name] = gl.getAttribLocation(program, name)
  const u: Record<string, WebGLUniformLocation | null> = {}
  for (const name of uniforms) u[name] = gl.getUniformLocation(program, name)
  return { program, attribs: a, uniforms: u }
}
