import type { EFFECTS, EffectKind, TimeEffect } from '../model/look'
import { blurred, BRIGHT, graded, LUMA, SHARED, softened, type Pass } from './glsl'
import { GRADES } from './shadersGrade'
import { MORE } from './shadersMore'

/**
 * What each effect does to a pixel (30.8), as GLSL: a body that returns the
 * colour at `p`, in pixels from the top left. `S(p)` is what the pass before
 * made, `T(p)` what the effect was given. Colours are multiplied by their
 * alpha; `U` takes that out and `M` puts it back. Lengths come already in
 * pixels of the surface. `size` is the surface, `pad` the room round the picture.
 */
export { SHARED, type Pass }

export type VideoEffect = Exclude<{ [K in EffectKind]: (typeof EFFECTS)[K]['for'] extends 'video' ? K : never }[EffectKind], TimeEffect>

/** An effect done in part: what it made over what it was given. */
export const IN_PART: Pass = { body: 'return mix(T(p), S(p), u_strength * 0.01);' }

export const PASSES: Readonly<Record<VideoEffect, readonly Pass[]>> = {
  colour: graded(`c.rgb = exposed(c.rgb, u_exposure);
    float l = ${LUMA};
    c.rgb += c.rgb * (1.0 - smoothstep(0.0, 0.6, l)) * u_shadows * 0.012;
    c.rgb += (u_highlights < 0.0 ? c.rgb : 1.0 - c.rgb) * smoothstep(0.4, 1.0, l) * u_highlights * (u_highlights < 0.0 ? 0.004 : 0.008);
    c.rgb = (c.rgb - 0.5) * (u_contrast < 0.0 ? 1.0 + u_contrast * 0.01 : 1.0 + u_contrast * 0.02) + 0.5;
    c.rgb *= vec3(1.0 + u_temperature * 0.0025, 1.0 - u_tint * 0.002, 1.0 - u_temperature * 0.0025);
    l = ${LUMA};
    float most = max(c.r, max(c.g, c.b)), least = min(c.r, min(c.g, c.b));
    c.rgb = mix(vec3(l), c.rgb, max(0.0, 1.0 + u_saturation * 0.01 + u_vibrance * 0.01 * (1.0 - clamp(most - least, 0.0, 1.0))));
    if (u_hue != 0.0) { float a = radians(u_hue); vec3 k = vec3(0.57735); c.rgb = c.rgb * cos(a) + cross(k, c.rgb) * sin(a) + k * dot(k, c.rgb) * (1.0 - cos(a)); }`),
  wheels: graded(`vec3 was = c.rgb; float m = u_amount * 0.01;
    c.rgb = c.rgb * (u_gain / 0.50196) + (u_lift - 0.50196) * (1.0 - c.rgb);
    c.rgb = pow(max(c.rgb, 0.0), 1.0 / max(u_gamma / 0.50196, 0.05));
    c.rgb = mix(was, c.rgb, m);`),
  levels: graded(`c.rgb = pow(clamp((c.rgb * 255.0 - u_black) / max(1.0, u_white - u_black), 0.0, 1.0), vec3(1.0 / u_gamma)); c.rgb = mix(vec3(u_outBlack), vec3(u_outWhite), c.rgb) / 255.0;`),
  tint: graded(`c.rgb = mix(c.rgb, mix(u_dark, u_light, ${LUMA}), u_amount * 0.01);`),
  fill: graded('c.rgb = mix(c.rgb, u_color, u_amount * 0.01);'),
  invert: graded('c.rgb = mix(c.rgb, 1.0 - c.rgb, u_amount * 0.01);'),
  blur: softened('u_radius'),
  directionalBlur: [{ body: 'vec2 d = vec2(cos(radians(u_angle)), sin(radians(u_angle))) * u_length; vec4 s = vec4(0); for (float i = 0.0; i < 48.0; i++) s += S(p + d * (i / 47.0 - 0.5)); return s / 48.0;' }],
  zoomBlur: [{ body: 'vec2 d = (p - size * 0.5) * u_amount * 0.005; vec4 s = vec4(0); for (float i = 0.0; i < 48.0; i++) s += S(p - d * (i / 47.0)); return s / 48.0;' }],
  sharpen: [{ body: 'vec4 t = S(p); vec4 near = (S(p + vec2(1, 0)) + S(p - vec2(1, 0)) + S(p + vec2(0, 1)) + S(p - vec2(0, 1))) * 0.25; vec3 o = t.rgb + (t.rgb - near.rgb) * u_amount * 0.02; return vec4(clamp(o, 0.0, t.a), t.a);' }],
  glow: [
    BRIGHT,
    ...blurred('u_radius'),
    { body: 'vec4 o = T(p); vec4 g = S(p) * u_intensity * 0.01; return vec4(min(o.rgb + g.rgb * (1.0 - o.rgb * 0.5), 1.0), min(1.0, o.a + g.a * (1.0 - o.a))); ' },
  ],
  shadow: [
    { body: 'vec2 d = vec2(cos(radians(u_angle)), sin(radians(u_angle))) * u_distance; return vec4(u_color, 1.0) * S(p - d).a * u_opacity * 0.01;' },
    ...softened('u_blur'),
    { body: 'vec4 o = T(p); return o + S(p) * (1.0 - o.a);' },
  ],
  vignette: [{ body: 'vec4 t = S(p); vec2 q = (p - size * 0.5) / (size * 0.5 - pad); float d = length(q) * 0.7071; float k = smoothstep(u_size * 0.01, u_size * 0.01 + u_softness * 0.01, d) * u_amount * 0.01; return k >= 0.0 ? vec4(t.rgb * (1.0 - k), t.a) : vec4(min(t.rgb - t.a * k, t.a), t.a);' }],
  grain: [{ body: 'vec4 t = S(p); float n = noise(p / max(u_size, 0.5) + fract(time * 7.13) * 517.0) - 0.5; return vec4(clamp(t.rgb + n * u_amount * 0.01 * t.a, 0.0, t.a), t.a);' }],
  pixelate: [{ body: 'float s = max(1.0, u_size); return S(pad + (floor((p - pad) / s) + 0.5) * s);' }],
  split: [{ body: 'vec2 d = vec2(cos(radians(u_angle)), sin(radians(u_angle))) * u_amount; vec4 a = S(p + d), b = S(p), c = S(p - d); return vec4(a.r, b.g, c.b, max(b.a, max(a.a, c.a)));' }],
  chromaKey: graded(`vec3 k = u_color; vec2 kc = vec2(dot(k, vec3(-0.169, -0.331, 0.5)), dot(k, vec3(0.5, -0.419, -0.081))); vec2 cc = vec2(dot(c.rgb, vec3(-0.169, -0.331, 0.5)), dot(c.rgb, vec3(0.5, -0.419, -0.081)));
    float d = distance(kc, cc); float a = smoothstep(u_tolerance * 0.006, u_tolerance * 0.006 + u_softness * 0.006 + 0.002, d);
    float most = max(k.g, max(k.r, k.b)); float over = most == k.g ? c.g - max(c.r, c.b) : most == k.b ? c.b - max(c.r, c.g) : c.r - max(c.g, c.b);
    vec3 less = vec3(most == k.r && most != k.g ? 1.0 : 0.0, most == k.g ? 1.0 : 0.0, most == k.b && most != k.g ? 1.0 : 0.0);
    c.rgb -= less * max(0.0, over) * u_spill * 0.01; c.a *= a;`),
  lumaKey: graded(`float l = ${LUMA}; float s = u_softness * 0.01 + 0.001; c.a *= smoothstep(u_low * 0.01 - s, u_low * 0.01 + s, l + (u_low <= 0.0 ? 1.0 : 0.0)) * (1.0 - smoothstep(u_high * 0.01 - s, u_high * 0.01 + s, l - (u_high >= 100.0 ? 1.0 : 0.0)));`),
  wave: [{ body: 'vec2 d = vec2(cos(radians(u_angle)), sin(radians(u_angle))); vec2 n = vec2(-d.y, d.x); return S(p + n * sin((dot(p, d) / u_length + time * u_speed) * 6.28318) * u_height);' }],
  turbulence: [{ body: 'vec2 q = p / u_size; float z = u_evolution; vec2 o = vec2(noise(q + z), noise(q + 91.7 - z)) - 0.5 + (vec2(noise(q * 2.1 + z * 1.7), noise(q * 2.1 + 37.1 - z)) - 0.5) * 0.5; return S(p + o * u_amount);' }],
  bulge: [{ body: 'vec2 c = size * 0.5; vec2 v = p - c; float r = max(1.0, u_radius * 0.01 * min(size.x, size.y)); float d = length(v) / r; if (d < 1.0) { float k = u_amount * 0.01; v *= mix(1.0, pow(d, max(-0.95, k)), smoothstep(1.0, 0.0, d) * 0.999 + 0.001); } return S(c + v);' }],
  mirror: [{ body: 'vec2 d = vec2(cos(radians(u_angle)), sin(radians(u_angle))); vec2 at = pad + (size - pad * 2.0) * u_position * 0.01; float s = dot(p - at, d); return S(s > 0.0 ? p - d * s * 2.0 : p);' }],
  corners: [{ body: 'vec2 half_ = size * 0.5 - pad; float r = min(u_radius, min(half_.x, half_.y)); vec2 q = abs(p - size * 0.5) - half_ + r; float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; return S(p) * clamp(0.5 - d, 0.0, 1.0);' }],
  ...GRADES,
  ...MORE,
}
