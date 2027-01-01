import { blurred, graded, HSV, LUMA, type Pass } from './glsl'

/** Grading (30.8): the tools a colourist has after the first correction. */

/** The same curve as `model/curve.ts` draws: through five points a quarter apart, never past them. */
const CURVE = `float bend(float x, float a, float b, float c, float d, float e) {
  float y[5] = float[5](a, b, c, d, e); float s[4]; for (int k = 0; k < 4; k++) s[k] = y[k + 1] - y[k];
  x = clamp(x, 0.0, 1.0) * 4.0; int i = min(int(x), 3); float t = x - float(i);
  float m = i == 0 ? s[0] : s[i - 1] * s[i] <= 0.0 ? 0.0 : 2.0 * s[i - 1] * s[i] / (s[i - 1] + s[i]);
  float n = i == 3 ? s[3] : s[i] * s[i + 1] <= 0.0 ? 0.0 : 2.0 * s[i] * s[i + 1] / (s[i] + s[i + 1]);
  float t2 = t * t, t3 = t2 * t;
  return ((2.0 * t3 - 3.0 * t2 + 1.0) * y[i] + (t3 - 2.0 * t2 + t) * m + (3.0 * t2 - 2.0 * t3) * y[i + 1] + (t3 - t2) * n) * 0.01;
}`
const channel = (k: string, of: string) => `${of} = bend(${of}, u_${k}0, u_${k}1, u_${k}2, u_${k}3, u_${k}4);`

const HUES = ['red', 'yellow', 'green', 'cyan', 'blue', 'magenta']

export const GRADES = {
  curves: graded(`${['r', 'g', 'b'].map((k) => channel('m', `c.${k}`) + channel(k, `c.${k}`)).join(' ')}`, CURVE),
  logWheels: graded(`float l = ${LUMA}; float lo = u_lowRange * 0.01, hi = max(lo, u_highRange * 0.01);
    float s = 1.0 - smoothstep(lo - 0.18, lo + 0.18, l), h = smoothstep(hi - 0.18, hi + 0.18, l);
    c.rgb += ((u_shadow - 0.50196) * s + (u_midtone - 0.50196) * max(0.0, 1.0 - s - h) + (u_highlight - 0.50196) * h + (u_offset - 0.50196)) * 0.7;`),
  qualifier: graded(
    `vec3 h = hsv(c.rgb), k = hsv(u_color); float l = ${LUMA}; float s = u_softness * 0.01 + 0.004;
    float a = 1.0 - smoothstep(u_tolerance, u_tolerance + s * 60.0, abs(fract(h.x - k.x + 0.5) - 0.5) * 360.0);
    a *= smoothstep(u_satLow * 0.01 - s, u_satLow * 0.01 + s * 0.2, h.y) * (1.0 - smoothstep(u_satHigh * 0.01 - s * 0.2, u_satHigh * 0.01 + s, h.y - (u_satHigh >= 100.0 ? 1.0 : 0.0)));
    a *= smoothstep(u_low * 0.01 - s, u_low * 0.01 + s * 0.2, l + (u_low <= 0.0 ? 1.0 : 0.0)) * (1.0 - smoothstep(u_high * 0.01 - s * 0.2, u_high * 0.01 + s, l - (u_high >= 100.0 ? 1.0 : 0.0)));
    if (u_outside > 0.5) a = 1.0 - a;
    if (u_showMask > 0.5) return M(vec4(vec3(a), c.a));
    vec3 to_ = rgb(vec3(fract(h.x + u_hue / 360.0), h.yz)); to_ = exposed(mix(vec3(dot(to_, W)), to_, 1.0 + u_saturation * 0.01), u_exposure);
    to_ *= vec3(1.0 + u_temperature * 0.0025, 1.0, 1.0 - u_temperature * 0.0025);
    c.rgb = mix(c.rgb, to_, a);`,
    HSV,
  ),
  hueMixer: graded(
    `vec3 h = hsv(c.rgb); float a = h.x * 6.0; vec3 by = vec3(0);
    ${HUES.map((n, i) => `{ float d = abs(a - ${i}.0); by += max(0.0, 1.0 - min(d, 6.0 - d)) * vec3(u_${n}Hue, u_${n}Sat, u_${n}Lum); }`).join(' ')}
    c.rgb = rgb(vec3(fract(h.x + by.x * 0.01 / 9.0), h.yz)); c.rgb = mix(vec3(${LUMA}), c.rgb, 1.0 + by.y * 0.01) * exp2(by.z * 0.015 * h.y);`,
    HSV,
  ),
  splitTone: graded(`float l = ${LUMA}; float at = 0.5 - u_balance * 0.004; vec3 k = mix(u_dark, u_light, smoothstep(at - 0.35, at + 0.35, l)); c.rgb += (k - dot(k, W)) * u_amount * 0.008 * (0.35 + 2.6 * l * (1.0 - l));`),
  channels: graded('c.rgb = vec3(dot(c.rgb, vec3(u_rr, u_rg, u_rb)), dot(c.rgb, vec3(u_gr, u_gg, u_gb)), dot(c.rgb, vec3(u_br, u_bg, u_bb))) * 0.01;'),
  blackWhite: graded('c.rgb = vec3(dot(c.rgb, vec3(u_red, u_green, u_blue)) * 0.01);'),
  tritone: graded(`float l = ${LUMA}; vec3 k = l < 0.5 ? mix(u_dark, u_midtone, l * 2.0) : mix(u_midtone, u_light, l * 2.0 - 1.0); c.rgb = mix(c.rgb, k, u_amount * 0.01);`),
  film: graded(`float k = u_crosstalk * 0.0015; c.rgb = c.rgb * (1.0 - 2.0 * k) + (c.gbr + c.brg) * k;
    c.rgb = mix(c.rgb, c.rgb * c.rgb * (3.0 - 2.0 * c.rgb), u_density * 0.01);
    float l = ${LUMA}; float s = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
    c.rgb = mix(vec3(l), c.rgb, 1.0 + u_richness * 0.006 * (1.0 - s)) * (1.0 - s * u_richness * 0.003);
    c.rgb += vec3(0.1, 0.02, -0.1) * u_warmth * 0.01 * (l - 0.25);
    c.rgb = c.rgb * (1.0 - u_fade * 0.0028) + vec3(0.13, 0.135, 0.15) * u_fade * 0.01;`),
  bleach: graded(`vec3 l = vec3(${LUMA}); vec3 o = mix(2.0 * c.rgb * l, 1.0 - 2.0 * (1.0 - c.rgb) * (1.0 - l), step(0.5, l)); o = mix(o, vec3(dot(o, W)), 0.45); c.rgb = mix(c.rgb, o, u_amount * 0.01);`),
  clarity: [...blurred('u_radius'), { body: 'vec4 o = T(p); if (o.a <= 0.0) return o; float l = dot(o.rgb, W) / o.a; float d = l - dot(S(p).rgb, W) / max(S(p).a, 0.01); float m = 2.0 * l - 1.0; return vec4(clamp(o.rgb + d * u_amount * 0.012 * (1.0 - m * m) * o.a, 0.0, o.a), o.a);' }],
  posterize: graded('float n = max(2.0, u_steps); c.rgb = min(vec3(n - 1.0), floor(c.rgb * n + 0.002)) / (n - 1.0);'),
  threshold: graded(`float s = u_softness * 0.005 + 0.002; c.rgb = mix(u_dark, u_light, smoothstep(u_threshold * 0.01 - s, u_threshold * 0.01 + s, ${LUMA}));`),
  solarize: graded('float k = u_threshold * 0.01; c.rgb = mix(c.rgb, 1.0 - c.rgb, smoothstep(k - 0.08, k + 0.08, c.rgb));'),
} satisfies Record<string, readonly Pass[]>
