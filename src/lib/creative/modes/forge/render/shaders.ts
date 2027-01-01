import { BLEND_MODE_GLSL } from '../../../services/blendModes'

/**
 * Forge's shaders (28.1). The compositing passes mirror the reference
 * compositor (`raster/composite.ts`) step for step; the blend formulas are
 * the shared service's GLSL spelling of the same functions.
 */

const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp usampler2D;
`

/** A full-target quad: the tile passes draw every pixel of a 256 × 256 target. */
export const TILE_VS = `#version 300 es
in vec2 a_quad;
void main() { gl_Position = vec4(a_quad * 2.0 - 1.0, 0.0, 1.0); }
`

const COMMON = `
${BLEND_MODE_GLSL}
float forgeToLinear(float c) { return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4); }
float forgeToGamma(float c) { return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055; }
vec4 forgeOver(int m, vec4 d, vec3 cs, float as) {
  if (as <= 0.0) return d;
  float ab = d.a;
  if (ab <= 0.0) return vec4(cs * as, as);
  vec3 c = cs;
  if (m != 0 && m != 1) {
    vec3 cb = d.rgb / ab;
    vec3 mixed = clamp(forgeBlend(m, cb, cs), 0.0, 1.0);
    c = (1.0 - ab) * cs + ab * mixed;
  }
  float keep = 1.0 - as;
  return vec4(c * as + d.rgb * keep, as + ab * keep);
}
`

/** The mask a pass reads — only in the passes that bind one, so no sampler is ever left on a shared unit. */
const MASK = `
uniform int u_maskKind;
uniform float u_maskValue;
uniform float u_density;
uniform sampler2D u_mask8;
uniform usampler2D u_mask16;
float forgeMask(ivec2 p) {
  if (u_maskKind == 1) return 1.0 - u_density * (1.0 - texelFetch(u_mask8, p, 0).r);
  if (u_maskKind == 2) return 1.0 - u_density * (1.0 - float(texelFetch(u_mask16, p, 0).r) / 65535.0);
  return u_maskValue;
}
`

/** One pixel layer over what is below (`compositePixel` in the reference). */
export const LAYER_FS = `${HEADER}${COMMON}${MASK}
uniform sampler2D u_dst;
uniform int u_srcKind;
uniform vec4 u_srcColor;
uniform sampler2D u_src8;
uniform usampler2D u_src16;
uniform sampler2D u_float;
uniform mat3 u_floatInv;
uniform float u_k;
uniform int u_mode;
uniform int u_linear;
uniform vec2 u_origin;
uniform float u_span;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 d = texelFetch(u_dst, p, 0);
  vec4 s;
  if (u_srcKind == 0) s = u_srcColor;
  else if (u_srcKind == 1) s = texelFetch(u_src8, p, 0);
  else if (u_srcKind == 2) s = vec4(texelFetch(u_src16, p, 0)) / 65535.0;
  else {
    // a floating layer: this pixel's document position, back through the gesture's matrix
    vec2 doc = u_origin + (vec2(p) + 0.5) * u_span;
    vec3 h = u_floatInv * vec3(doc, 1.0);
    vec2 uv = h.xy / h.z;
    if (h.z <= 0.0 || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) s = vec4(0.0);
    else {
      vec4 c = texture(u_float, uv);
      s = c.a > 0.0 ? vec4(c.rgb / c.a, c.a) : vec4(0.0);
    }
  }
  if (u_linear == 1) s.rgb = vec3(forgeToLinear(s.r), forgeToLinear(s.g), forgeToLinear(s.b));
  float a = s.a * u_k * forgeMask(p);
  if (u_mode == 1) a = forgeDissolveNoise(u_origin + vec2(p) * u_span) < a ? 1.0 : 0.0;
  o = forgeOver(u_mode, d, s.rgb, a);
}
`

/** A premultiplied buffer — an isolated group, a clipping group — over what is below. */
export const BUFFER_FS = `${HEADER}${COMMON}${MASK}
uniform sampler2D u_dst;
uniform sampler2D u_buf;
uniform float u_k;
uniform int u_mode;
uniform vec2 u_origin;
uniform float u_span;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 d = texelFetch(u_dst, p, 0);
  vec4 s = texelFetch(u_buf, p, 0);
  if (s.a <= 0.0) { o = d; return; }
  float a = s.a * u_k * forgeMask(p);
  if (u_mode == 1) a = forgeDissolveNoise(u_origin + vec2(p) * u_span) < a ? 1.0 : 0.0;
  o = forgeOver(u_mode, d, s.rgb / s.a, a);
}
`

/** A pass-through group's opacity: what is below, faded towards what the group made of it. */
export const FADE_FS = `${HEADER}${COMMON}${MASK}
uniform sampler2D u_dst;
uniform sampler2D u_after;
uniform float u_k;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 d = texelFetch(u_dst, p, 0);
  o = mix(d, texelFetch(u_after, p, 0), clamp(u_k * forgeMask(p), 0.0, 1.0));
}
`

/** A clipped layer atop its base: blended where the base has pixels, its alpha unchanged. */
export const ATOP_FS = `${HEADER}${COMMON}
uniform sampler2D u_dst;
uniform sampler2D u_buf;
uniform int u_mode;
out vec4 o;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 d = texelFetch(u_dst, p, 0);
  vec4 s = texelFetch(u_buf, p, 0);
  if (d.a <= 0.0 || s.a <= 0.0) { o = d; return; }
  vec3 cb = d.rgb / d.a;
  vec3 cs = s.rgb / s.a;
  vec3 mixed = (u_mode == 0 || u_mode == 1) ? cs : forgeBlend(u_mode, cb, cs);
  float a = u_mode == 1 ? (s.a >= 0.5 ? 1.0 : 0.0) : s.a;
  o = vec4((cb + (mixed - cb) * a) * d.a, d.a);
}
`

export const COPY_FS = `${HEADER}
uniform sampler2D u_src;
out vec4 o;
void main() { o = texelFetch(u_src, ivec2(gl_FragCoord.xy), 0); }
`

/** A projection tile on screen, through the view. */
export const DISPLAY_VS = `#version 300 es
in vec2 a_quad;
uniform mat3 u_toClip;
uniform vec4 u_docRect;
uniform vec4 u_uvRect;
out vec2 v_uv;
out vec2 v_doc;
void main() {
  vec2 doc = u_docRect.xy + a_quad * u_docRect.zw;
  vec3 c = u_toClip * vec3(doc, 1.0);
  gl_Position = vec4(c.xy, 0.0, 1.0);
  v_uv = mix(u_uvRect.xy, u_uvRect.zw, a_quad);
  v_doc = doc;
}
`

export const DISPLAY_FS = `${HEADER}
precision highp sampler3D;
uniform sampler2D u_tex;
uniform int u_linear;
uniform int u_clipWarn;
// colour on the screen (28.10): the document's numbers to sRGB, or the soft proof from a table
uniform int u_xform;
uniform int u_trc;
uniform mat3 u_toSrgb;
uniform int u_proof;
uniform sampler3D u_lut;
uniform float u_lutN;
in vec2 v_uv;
in vec2 v_doc;
out vec4 o;
float g(float c) { return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055; }
float dS(float c) { return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4); }
float dA(float c) { return pow(c, 2.19921875); }
float dP(float c) { return c < 0.03125 ? c / 16.0 : pow(c, 1.8); }
float dec(float c) { return u_trc == 1 ? dA(c) : u_trc == 2 ? dP(c) : dS(c); }
void main() {
  vec4 c = texture(u_tex, v_uv);
  if (u_linear == 1 && c.a > 0.0) {
    vec3 s = c.rgb / c.a;
    c = vec4(vec3(g(s.r), g(s.g), g(s.b)) * c.a, c.a);
  }
  if ((u_proof != 0 || u_xform == 1) && c.a > 0.0) {
    vec3 s = clamp(c.rgb / c.a, 0.0, 1.0);
    vec3 shown = s;
    if (u_xform == 1) {
      // the document's space to the screen's sRGB: its curve, one matrix in linear light, sRGB's curve
      vec3 l = clamp(u_toSrgb * vec3(dec(s.r), dec(s.g), dec(s.b)), 0.0, 1.0);
      shown = vec3(g(l.r), g(l.g), g(l.b));
    }
    if (u_proof != 0) {
      // the soft proof, from a table over the document's own values: 1 proof, 2 proof with the gamut warning, 3 the warning alone
      vec4 t = texture(u_lut, s * ((u_lutN - 1.0) / u_lutN) + 0.5 / u_lutN);
      if (u_proof != 3) shown = t.rgb;
      if (u_proof >= 2 && t.a > 0.5) {
        // outside the output's gamut: a hatch, so that it reads without colour
        vec2 q = gl_FragCoord.xy;
        shown = mod(q.x + q.y, 6.0) < 3.0 ? vec3(0.62) : mix(shown, vec3(0.62), 0.45);
      }
    }
    c = vec4(shown * c.a, c.a);
  }
  if (u_clipWarn == 1 && c.a > 0.0) {
    // clipping warnings (28.8): stripes one way where a channel is at white, the other way at black,
    // so they read without colour; red for highlights and blue for shadows as well
    vec3 s = c.rgb / c.a;
    float hi = max(s.r, max(s.g, s.b));
    float lo = min(s.r, min(s.g, s.b));
    vec2 q = gl_FragCoord.xy;
    if (hi >= 254.5 / 255.0) c = mod(q.x + q.y, 8.0) < 4.0 ? vec4(1.0, 0.15, 0.15, 1.0) : vec4(1.0);
    else if (lo <= 0.5 / 255.0) c = mod(q.x - q.y, 8.0) < 4.0 ? vec4(0.15, 0.35, 1.0, 1.0) : vec4(0.0, 0.0, 0.0, 1.0);
  }
  o = c;
}
`

/** Transparency, drawn under the canvas as a checkerboard fixed to the screen. */
export const CHECKER_FS = `${HEADER}
uniform vec3 u_light;
uniform vec3 u_dark;
uniform float u_cell;
in vec2 v_uv;
in vec2 v_doc;
out vec4 o;
void main() {
  vec2 cell = floor(gl_FragCoord.xy / u_cell);
  float k = mod(cell.x + cell.y, 2.0);
  o = vec4(mix(u_light, u_dark, k), 1.0);
}
`

/** The pixel grid at high zoom: a hairline at every document pixel edge. */
export const GRID_FS = `${HEADER}
uniform float u_pxPerDoc;
uniform vec4 u_color;
in vec2 v_uv;
in vec2 v_doc;
out vec4 o;
void main() {
  vec2 f = fract(v_doc);
  vec2 d = min(f, 1.0 - f) * u_pxPerDoc;
  float line = 1.0 - smoothstep(0.0, 1.0, min(d.x, d.y));
  if (line <= 0.0) discard;
  o = u_color * line;
}
`

/**
 * An adjustment layer (28.8): what is below, changed in place — the same
 * arithmetic as `adjust/compile.ts`, mode by mode, blended back with the
 * layer's mode at its opacity × mask, its transparency untouched
 * (`adjust/apply.ts` in the reference). Per-channel and luma kinds read a
 * 4,096-entry table, interpolated as the CPU would between its entries.
 */
export const ADJUST_FS = `${HEADER}${COMMON}${MASK}
precision highp sampler3D;
uniform sampler2D u_dst;
uniform int u_amode;
uniform sampler2D u_table;
uniform sampler3D u_lut;
uniform mat4 u_matrix;
uniform vec4 u_p[16];
uniform float u_k;
uniform int u_mode;
uniform int u_linear;
out vec4 o;
float P(int i) { return u_p[i >> 2][i & 3]; }
float l709(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
vec4 tableAt(float x) {
  float f = clamp(x, 0.0, 1.0) * 4095.0;
  float i = min(floor(f), 4094.0);
  return mix(texelFetch(u_table, ivec2(int(i), 0), 0), texelFetch(u_table, ivec2(int(i) + 1, 0), 0), f - i);
}
vec3 rgb2hsl(vec3 c) {
  float mx = max(c.r, max(c.g, c.b));
  float mn = min(c.r, min(c.g, c.b));
  float l = (mx + mn) * 0.5;
  float d = mx - mn;
  if (d <= 1e-9) return vec3(0.0, 0.0, l);
  float s = l > 0.5 ? d / (2.0 - mx - mn) : d / (mx + mn);
  float h;
  if (mx == c.r) h = (c.g - c.b) / d + (c.g < c.b ? 6.0 : 0.0);
  else if (mx == c.g) h = (c.b - c.r) / d + 2.0;
  else h = (c.r - c.g) / d + 4.0;
  return vec3(h * 60.0, s, l);
}
float hue2rgb(float p, float q, float t) {
  if (t < 0.0) t += 1.0;
  if (t > 1.0) t -= 1.0;
  if (t < 1.0 / 6.0) return p + (q - p) * 6.0 * t;
  if (t < 0.5) return q;
  if (t < 2.0 / 3.0) return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
  return p;
}
vec3 hsl2rgb(float h, float s, float l) {
  if (s <= 0.0) return vec3(l);
  float hh = mod(h, 360.0) / 360.0;
  float q = l < 0.5 ? l * (1.0 + s) : l + s - l * s;
  float p = 2.0 * l - q;
  return vec3(hue2rgb(p, q, hh + 1.0 / 3.0), hue2rgb(p, q, hh), hue2rgb(p, q, hh - 1.0 / 3.0));
}
float hueWeight(float h, float centre) {
  float d = abs(mod(h - centre + 540.0, 360.0) - 180.0);
  if (d <= 15.0) return 1.0;
  if (d >= 45.0) return 0.0;
  return (45.0 - d) / 30.0;
}
// a colour as grey + secondary + primary; ranges 0 reds 1 yellows 2 greens 3 cyans 4 blues 5 magentas
void parts(vec3 c, out float mn, out float sec, out float pri, out float mx, out int pr, out int sr) {
  float mid;
  if (c.r >= c.g && c.r >= c.b) {
    mx = c.r; pr = 0;
    if (c.g >= c.b) { mid = c.g; mn = c.b; sr = 1; } else { mid = c.b; mn = c.g; sr = 5; }
  } else if (c.g >= c.r && c.g >= c.b) {
    mx = c.g; pr = 2;
    if (c.r >= c.b) { mid = c.r; mn = c.b; sr = 1; } else { mid = c.b; mn = c.r; sr = 3; }
  } else {
    mx = c.b; pr = 4;
    if (c.r >= c.g) { mid = c.r; mn = c.g; sr = 5; } else { mid = c.g; mn = c.r; sr = 3; }
  }
  sec = mid - mn;
  pri = mx - mid;
}
float smoothS(float x) { return x * x * (3.0 - 2.0 * x); }
vec3 vibrance(vec3 c) {
  float l = l709(c);
  float sat = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
  float v = P(0) / 100.0;
  float k = (1.0 + (v >= 0.0 ? v * (1.0 - sat) : v)) * (1.0 + P(1) / 100.0);
  return clamp(vec3(l) + (c - vec3(l)) * k, 0.0, 1.0);
}
vec3 adjust(vec3 c) {
  if (u_amode == 0) return vec3(tableAt(c.r).r, tableAt(c.g).g, tableAt(c.b).b);
  if (u_amode == 1) return tableAt(l709(c)).rgb;
  if (u_amode == 2) return clamp((vec4(c, 1.0) * u_matrix).rgb, 0.0, 1.0);
  if (u_amode == 3) {
    vec3 f = vec3(P(0), P(1), P(2));
    vec3 n = c + (c * f - c) * P(3);
    if (P(4) > 0.5) {
      float l1 = l709(n);
      n *= l1 > 1e-6 ? l709(c) / l1 : 1.0;
    }
    return clamp(n, 0.0, 1.0);
  }
  if (u_amode == 4) return vibrance(c);
  if (u_amode == 13) return vibrance(vec3(tableAt(c.r).r, tableAt(c.g).g, tableAt(c.b).b));
  if (u_amode == 5) {
    if (P(21) > 0.5) {
      float l = l709(c);
      float light = P(24) / 100.0;
      l = light >= 0.0 ? l + (1.0 - l) * light : l * (1.0 + light);
      return clamp(hsl2rgb(P(22), P(23) / 100.0, clamp(l, 0.0, 1.0)), 0.0, 1.0);
    }
    vec3 hsl = rgb2hsl(c);
    float dh = P(0);
    float ds = P(1);
    float dl = P(2);
    for (int i = 0; i < 6; i++) {
      float w = hueWeight(hsl.x, float(i) * 60.0);
      dh += w * P(3 + i * 3);
      ds += w * P(4 + i * 3);
      dl += w * P(5 + i * 3);
    }
    float s2 = clamp(hsl.y * (1.0 + ds / 100.0), 0.0, 1.0);
    float l2 = clamp(dl >= 0.0 ? hsl.z + (1.0 - hsl.z) * (dl / 100.0) : hsl.z * (1.0 + dl / 100.0), 0.0, 1.0);
    return clamp(hsl2rgb(hsl.x + dh, s2, l2), 0.0, 1.0);
  }
  if (u_amode == 6) {
    float l0 = l709(c);
    float ws = 1.0 - smoothS(clamp(l0 / 0.5, 0.0, 1.0));
    float wh = smoothS(clamp((l0 - 0.5) / 0.5, 0.0, 1.0));
    float wm = clamp(1.0 - abs(l0 - 0.5) * 2.0, 0.0, 1.0);
    float k = 0.3 / 100.0;
    vec3 n = c + (ws * vec3(P(0), P(1), P(2)) + wm * vec3(P(3), P(4), P(5)) + wh * vec3(P(6), P(7), P(8))) * k;
    if (P(9) > 0.5) n += vec3(l0 - l709(n));
    return clamp(n, 0.0, 1.0);
  }
  if (u_amode == 7) {
    float mn; float sec; float pri; float mx; int pr; int sr;
    parts(c, mn, sec, pri, mx, pr, sr);
    float grey = clamp(mn + sec * (P(sr) / 100.0) + pri * (P(pr) / 100.0), 0.0, 1.0);
    if (P(6) > 0.5) return clamp(hsl2rgb(P(7), P(8) / 100.0, grey), 0.0, 1.0);
    return vec3(grey);
  }
  if (u_amode == 8) {
    float mn; float sec; float pri; float mx; int pr; int sr;
    parts(c, mn, sec, pri, mx, pr, sr);
    float w[9];
    for (int i = 0; i < 9; i++) w[i] = 0.0;
    w[pr] += pri;
    w[sr] += sec;
    w[6] = mn > 0.5 ? (mn - 0.5) * 2.0 : 0.0;
    w[8] = mx < 0.5 ? (0.5 - mx) * 2.0 : 0.0;
    w[7] = clamp(1.0 - (abs(mx - 0.5) + abs(mn - 0.5)), 0.0, 1.0);
    bool relative = P(36) > 0.5;
    vec3 n = c;
    for (int r = 0; r < 9; r++) {
      if (w[r] <= 0.0) continue;
      float k = P(r * 4 + 3) / 100.0;
      vec3 ink = vec3(P(r * 4), P(r * 4 + 1), P(r * 4 + 2)) / 100.0 + vec3(k);
      n -= w[r] * ink * (relative ? vec3(1.0) - c : vec3(1.0));
    }
    return clamp(n, 0.0, 1.0);
  }
  if (u_amode == 9) {
    vec3 cc = clamp(c, 0.0, 1.0);
    vec3 enc = u_linear == 1 ? vec3(forgeToGamma(cc.r), forgeToGamma(cc.g), forgeToGamma(cc.b)) : c;
    vec3 lo = vec3(P(0), P(1), P(2));
    vec3 span = vec3(P(3), P(4), P(5)) - lo;
    vec3 u = (enc - lo) / max(span, vec3(1e-9));
    float n = P(6) - 1.0;
    vec3 f = clamp(u, 0.0, 1.0) * n;
    vec3 i0 = min(floor(f), vec3(n - 1.0));
    vec3 t = f - i0;
    ivec3 a = ivec3(i0);
    vec3 c000 = texelFetch(u_lut, a, 0).rgb;
    vec3 c100 = texelFetch(u_lut, a + ivec3(1, 0, 0), 0).rgb;
    vec3 c010 = texelFetch(u_lut, a + ivec3(0, 1, 0), 0).rgb;
    vec3 c110 = texelFetch(u_lut, a + ivec3(1, 1, 0), 0).rgb;
    vec3 c001 = texelFetch(u_lut, a + ivec3(0, 0, 1), 0).rgb;
    vec3 c101 = texelFetch(u_lut, a + ivec3(1, 0, 1), 0).rgb;
    vec3 c011 = texelFetch(u_lut, a + ivec3(0, 1, 1), 0).rgb;
    vec3 c111 = texelFetch(u_lut, a + ivec3(1, 1, 1), 0).rgb;
    vec3 x00 = mix(c000, c100, t.x);
    vec3 x10 = mix(c010, c110, t.x);
    vec3 x01 = mix(c001, c101, t.x);
    vec3 x11 = mix(c011, c111, t.x);
    vec3 r = clamp(mix(mix(x00, x10, t.y), mix(x01, x11, t.y), t.z), 0.0, 1.0);
    return u_linear == 1 ? vec3(forgeToLinear(r.r), forgeToLinear(r.g), forgeToLinear(r.b)) : r;
  }
  if (u_amode == 10) return vec3(1.0) - clamp(c, 0.0, 1.0);
  if (u_amode == 11) {
    float n = P(0);
    return min(vec3(n - 1.0), floor(clamp(c, 0.0, 1.0) * n + 0.002)) / (n - 1.0);
  }
  if (u_amode == 12) return vec3(l709(c) >= P(0) - 0.002 / 5.0 ? 1.0 : 0.0);
  return c;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  vec4 d = texelFetch(u_dst, p, 0);
  float t = u_k * forgeMask(p);
  if (d.a <= 0.0 || t <= 0.0) { o = d; return; }
  vec3 cb = d.rgb / d.a;
  vec3 n = adjust(cb);
  if (u_mode != 0 && u_mode != 1) n = clamp(forgeBlend(u_mode, cb, n), 0.0, 1.0);
  o = vec4((cb + (n - cb) * t) * d.a, d.a);
}
`
