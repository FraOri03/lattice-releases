import { blurred, BRIGHT, graded, type Pass } from './glsl'

/** Light, pictures drawn over, ways of bending one and of letting it in (30.8). */

const CENTRE = 'vec2 at = pad + (size - pad * 2.0) * vec2(u_centreX, u_centreY) * 0.01;'
/** Light laid on what there is, and nowhere else. */
const LIT = 'return vec4(clamp(o.rgb + g * (1.0 - o.rgb * 0.6) * o.a, 0.0, o.a), o.a);'
/** How far a clip is let in, `d` going from where it begins to where it ends. */
const SHOWN = 'float s = max(0.002, u_softness * 0.01); return S(p) * clamp((u_shown * 0.01 * (1.0 + s) - d) / s, 0.0, 1.0);'

export const MORE = {
  /* blur */
  radialBlur: [{ body: 'vec2 m = size * 0.5, v = p - m; vec4 s = vec4(0); for (float i = 0.0; i < 48.0; i++) { vec2 k = to(u_amount * (i / 47.0 - 0.5)); s += S(m + vec2(v.x * k.x - v.y * k.y, v.x * k.y + v.y * k.x)); } return s / 48.0;' }],
  tiltShift: blurred('u_radius * smoothstep(u_size * 0.005, (u_size * 0.5 + u_softness) * 0.01 + 0.001, abs(dot(p - size * vec2(0.5, u_position * 0.01), vec2(-to(u_angle).y, to(u_angle).x))) / size.y)'),
  lensBlur: [{ body: 'vec4 s = vec4(0); float all = 0.0; for (float i = 0.0; i < 96.0; i++) { float a = i * 2.39996; vec4 c = S(p + vec2(cos(a), sin(a)) * sqrt(i / 95.0) * u_radius); float l = dot(c.rgb, W); float w = 1.0 + l * l * l * l * u_highlights * 0.16; s += c * w; all += w; } return s / all;' }],
  smooth: [{ body: 'vec4 o = S(p), s = o; float all = 1.0, k = 2.0 * pow(u_threshold * 0.005 + 0.004, 2.0); for (float i = 1.0; i < 56.0; i++) { float a = i * 2.39996; vec4 c = S(p + vec2(cos(a), sin(a)) * sqrt(i / 55.0) * u_radius); vec4 d = c - o; float w = exp(-dot(d, d) / k); s += c * w; all += w; } return s / all;' }],

  /* light */
  halation: [BRIGHT, ...blurred('u_radius'), { body: `vec4 o = T(p); vec3 g = u_color * dot(S(p).rgb, W) * u_intensity * 0.01; ${LIT}` }],
  streaks: [
    BRIGHT,
    { body: 'vec4 s = vec4(0); float all = 0.0; for (float i = -8.0; i <= 8.0; i++) { float w = 1.0 - abs(i) / 9.0; s += S(p + vec2(i * u_length / 256.0, 0.0)) * w; all += w; } return s / all;' },
    { body: `vec4 o = T(p); float l = 0.0; for (float i = -32.0; i <= 32.0; i++) l += dot(S(p + vec2(i * u_length / 32.0, 0.0)).rgb, W) * exp(-abs(i) / 9.0); vec3 g = u_color * l * u_intensity * 0.0012; ${LIT}` },
  ],
  rays: [BRIGHT, { body: `vec4 o = T(p); ${CENTRE} vec2 d = (p - at) * u_length * 0.01 / 64.0; float l = 0.0, w = 1.0; for (float i = 0.0; i < 64.0; i++) { l += dot(S(p - d * (i + hash(p) * 0.8)).rgb, W) * w; w *= 0.965; } vec3 g = u_color * l * u_intensity * 0.00022; ${LIT}` }],
  flare: [
    {
      body: `vec4 o = S(p); ${CENTRE} float k = size.y * max(0.01, u_size * 0.01); vec2 v = (p - at) / k; float d = length(v);
      float l = exp(-d * 7.0) * 1.6 + exp(-abs(v.y) * 60.0) * exp(-abs(v.x) * 1.4) * 0.7 + smoothstep(0.03, 0.0, abs(d - 0.62)) * 0.12; vec3 g = mix(u_color, vec3(1), exp(-d * 9.0)) * l;
      vec2 axis = size * 0.5 - at; for (float i = 0.0; i < 5.0; i++) { float r = k * (0.06 + 0.07 * hash(vec2(i, 3.0))); float e = length(p - at - axis * (0.55 + i * 0.38)) / r; g += mix(u_color, vec3(hash(vec2(i, 1.0)), hash(vec2(i, 5.0)), hash(vec2(i, 9.0))), 0.5) * smoothstep(1.0, 0.8, e) * (0.05 + 0.09 * smoothstep(0.5, 1.0, e)); }
      g *= u_intensity * 0.01; ${LIT}`,
    },
  ],
  leak: [
    {
      body: `vec4 o = S(p); vec2 q = (p - size * 0.5) / size.y; float t = time * u_speed; vec3 g = vec3(0);
      for (float i = 0.0; i < 3.0; i++) { vec2 at = vec2(sin(t * (0.7 + i * 0.23) + i * 2.4 + 0.9), cos(t * (0.5 + i * 0.31) + i * 1.7)) * vec2(0.85, 0.5); vec2 v = (q - at) * vec2(1.0, 0.55 + 0.3 * i); float r = u_size * 0.01 * (0.7 + 0.25 * i); g += mix(u_color, u_second, i * 0.5) * exp(-dot(v, v) / (r * r)); }
      g *= u_intensity * 0.01 * (0.85 + 0.3 * noise(vec2(t * 3.0, 1.0))); ${LIT}`,
    },
  ],

  /* style */
  stroke: [{ body: 'vec4 o = S(p); float a = 0.0; for (float i = 0.0; i < 32.0; i++) { vec2 d = to(i * 11.25) * u_width; a = max(a, max(S(p + d).a, max(S(p + d * 0.66).a, S(p + d * 0.33).a))); } return o + vec4(u_color, 1.0) * a * u_opacity * 0.01 * (1.0 - o.a);' }],
  longShadow: [{ body: 'vec4 o = S(p); vec2 d = to(u_angle) * u_length / 96.0; float a = 0.0; for (float i = 1.0; i <= 96.0; i++) a = max(a, S(p - d * i).a * (1.0 - u_fade * 0.01 * i / 96.0)); return o + vec4(u_color, 1.0) * a * u_opacity * 0.01 * (1.0 - o.a);' }],
  emboss: [{ body: 'vec4 o = S(p); vec2 d = to(u_angle) * u_size; float k = dot(S(p - d).rgb - S(p + d).rgb, W) * u_amount * 0.01; return vec4(clamp(o.rgb - k * o.a, 0.0, o.a), o.a);' }],
  edges: [{ body: 'vec4 o = S(p); float d = max(0.5, u_size); float a = dot(S(p + vec2(-d, -d)).rgb, W), b = dot(S(p + vec2(0, -d)).rgb, W), c = dot(S(p + vec2(d, -d)).rgb, W), e = dot(S(p + vec2(-d, 0)).rgb, W), f = dot(S(p + vec2(d, 0)).rgb, W), g = dot(S(p + vec2(-d, d)).rgb, W), h = dot(S(p + vec2(0, d)).rgb, W), i = dot(S(p + d).rgb, W); float k = clamp(length(vec2(c + 2.0 * f + i - a - 2.0 * e - g, g + 2.0 * h + i - a - 2.0 * b - c)) * u_amount * 0.01, 0.0, 1.0); return vec4(mix(u_dark, u_light, k) * o.a, o.a);' }],
  paint: [{ body: 'vec4 o = S(p); vec3 best = o.rgb; float least = 1e9, k = u_radius * 0.25; for (int q = 0; q < 4; q++) { vec2 w = vec2(q < 2 ? -1.0 : 1.0, q % 2 == 0 ? -1.0 : 1.0); vec3 m = vec3(0), n = vec3(0); for (float y = 0.0; y < 5.0; y++) for (float x = 0.0; x < 5.0; x++) { vec3 c = S(p + w * vec2(x, y) * k).rgb; m += c; n += c * c; } m /= 25.0; n = abs(n / 25.0 - m * m); float v = n.r + n.g + n.b; if (v < least) { least = v; best = m; } } return vec4(min(best, o.a), o.a);' }],
  halftone: [{ body: 'float s = max(2.0, u_size); vec2 k = to(u_angle); mat2 r = mat2(k.x, -k.y, k.y, k.x); vec2 q = r * p / s; vec4 c = S((floor(q) + 0.5) * s * r), o = S(p); vec3 tone = U(c).rgb; float d = length(fract(q) - 0.5), k_ = 1.0 - clamp(dot(tone, W), 0.0, 1.0), e = sqrt(k_) * 0.58 + 0.15 * k_ * k_ * k_ * k_, f = 0.8 / s; float ink = 1.0 - smoothstep(e - f, e + f, d); return vec4(mix(u_light, mix(u_dark, tone, u_colour * 0.01), ink) * o.a, o.a);' }],
  scanlines: [{ body: 'vec2 q = (p - size * 0.5) / (size * 0.5 - pad); vec2 b = q * (1.0 + u_curve * 0.0016 * (q.yx * q.yx)); if (max(abs(b.x), abs(b.y)) > 1.0 && u_curve > 0.0) return vec4(0, 0, 0, 1) * S(p).a; vec2 a = size * 0.5 + b * (size * 0.5 - pad); vec4 t = S(a); float l = 0.5 + 0.5 * cos(a.y / max(1.0, u_size) * 6.28318) * smoothstep(1.5, 3.0, u_size); vec3 m = 1.0 - (u_size < 3.0 ? 0.12 : 0.35) * (u_size < 3.0 ? vec3(1) : vec3(greaterThan(abs(mod(vec3(floor(p.x / max(1.0, u_size * 0.34))) - vec3(0, 1, 2), 3.0)), vec3(0.5)))); return vec4(t.rgb * mix(vec3(1), (0.45 + 0.75 * l) * m * 1.25, u_amount * 0.01), t.a); ' }],
  glitch: [{ body: 'float t = floor(time * u_speed); float h = max(1.0, u_size) * (0.4 + 1.6 * hash(vec2(t, 7.0))); vec2 row = vec2(floor(p.y / h), t); float on = step(1.0 - u_chance * 0.01, hash(row)); float d = (hash(row + 13.7) - 0.5) * 2.0 * u_amount * on; vec2 k = vec2(u_split * (0.3 + on), 0.0), q = p + vec2(d, 0.0); vec4 a = S(q + k), b = S(q), c = S(q - k); float n = 1.0 + on * 0.25 * (hash(floor(p / 3.0) + t) - 0.5); return vec4(vec3(a.r, b.g, c.b) * n, max(b.a, max(a.a, c.a)));' }],
  dust: [
    {
      body: `vec4 o = S(p); float t = floor(time * 18.0); float k = 0.0;
      for (float i = 0.0; i < 3.0; i++) { float cell = u_size * (26.0 + 30.0 * i); vec2 q = p / cell + vec2(hash(vec2(t, i)), hash(vec2(i, t))) * 91.0; vec2 id = floor(q); if (hash(id + i) < u_amount * 0.0012) { vec2 v = fract(q) - 0.2 - 0.6 * vec2(hash(id + 3.1), hash(id + 7.7)); v.x += sin(v.y * 40.0 + hash(id) * 6.0) * 0.012; float r = 0.015 + 0.05 * hash(id + 1.3); k += smoothstep(r, r * 0.4, length(v * vec2(1.0, 0.4 + hash(id + 5.0)))) * (hash(id + 9.0) > 0.35 ? 1.0 : -1.0); } }
      for (float i = 0.0; i < 4.0; i++) { if (hash(vec2(i, floor(t / 3.0))) < u_scratches * 0.01) { float x = size.x * hash(vec2(floor(t / 3.0), i + 20.0)) + (noise(vec2(p.y / size.y * 4.0, t)) - 0.5) * 6.0 * u_size; k += smoothstep(u_size * 0.45, 0.0, abs(p.x - x)) * 0.5 * noise(vec2(p.y / size.y * 14.0, i + t)); } }
      return vec4(clamp(o.rgb + k * 0.75 * o.a, 0.0, o.a), o.a);`,
    },
  ],
  flicker: graded('c.rgb *= 1.0 + (noise(vec2(time * u_speed, 3.7)) - 0.5) * u_amount * 0.02;'),
  graduated: graded('vec2 v = to(u_angle); float d = dot((p - size * 0.5) / (size - pad * 2.0), v) / (abs(v.x) + abs(v.y)) + 0.5; float s = u_softness * 0.005 + 0.002, at = u_position * 0.01; float k = 1.0 - smoothstep(at - s, at + s, d); c.rgb = exposed(c.rgb * mix(vec3(1), u_color / max(0.2, dot(u_color, W)) , k * u_amount * 0.01), u_exposure * k);'),
  letterbox: [{ body: 'vec4 o = S(p); vec2 half_ = size * 0.5 - pad; vec2 k = half_.x / half_.y < u_ratio ? vec2(half_.x, half_.x / u_ratio) : vec2(half_.y * u_ratio, half_.y); vec2 d = abs(p - size * 0.5); float b = clamp(max(d.x - k.x, d.y - k.y) + 0.5, 0.0, 1.0); if (max(d.x - half_.x, d.y - half_.y) > 0.0) return o; return mix(o, vec4(u_color, 1.0), b);' }],

  /* distort */
  swirl: [{ body: 'vec2 m = size * 0.5, v = p - m; float d = length(v) / max(1.0, u_radius * 0.01 * min(size.x, size.y)); float k = max(0.0, 1.0 - d); vec2 a = to(u_amount * k * k); return S(m + vec2(v.x * a.x - v.y * a.y, v.x * a.y + v.y * a.x));' }],
  ripple: [{ body: 'vec2 v = p - size * 0.5; float d = max(1.0, length(v)); return S(p + v / d * sin((d / max(1.0, u_length) - time * u_speed) * 6.28318) * u_height);' }],
  lens: [{ body: 'vec2 h = size * 0.5 - pad; vec2 q = (p - size * 0.5) / h.y; float r = dot(q, q), k = u_amount * 0.0035, f = u_fringe * 0.0006; float z = 1.0 + min(0.0, k) * dot(h / h.y, h / h.y); vec4 o; vec2 a = q * (1.0 + k * r) / (1.0 + max(0.0, k) * dot(h / h.y, h / h.y)); vec4 x = S(size * 0.5 + a * (1.0 - f * r) * h.y), y = S(size * 0.5 + a * h.y), w = S(size * 0.5 + a * (1.0 + f * r) * h.y); return vec4(x.r, y.g, w.b, y.a);' }],
  polar: [{ body: 'vec2 v = (p - size * 0.5) / size.y; vec2 q = vec2(atan(v.x, -v.y) / 6.28318 + 0.5, clamp(1.0 - length(v) * 1.414, 0.0, 1.0)); return S(mix(p, q * size, u_amount * 0.01));' }],
  kaleidoscope: [{ body: 'vec2 v = p - size * 0.5; float n = max(2.0, floor(u_sides + 0.5)), w = 6.28318 / n; float a = atan(v.y, v.x) - radians(u_angle); a = abs(mod(a + w * 0.5, w) - w * 0.5) + radians(u_angle); vec2 q = (vec2(cos(a), sin(a)) * length(v) / max(0.1, u_zoom * 0.01)) / size + 0.5; q = abs(mod(q + 1.0, 2.0) - 1.0); return S(q * size);' }],
  tile: [{ body: 'vec2 in_ = size - pad * 2.0; vec2 q = ((p - pad) / in_ - 0.5) * u_count + 0.5 + vec2(u_shiftX, u_shiftY) * 0.01; vec2 f = fract(q); if (u_mirrored > 0.5) f = mix(f, 1.0 - f, mod(floor(q), 2.0)); return S(pad + clamp(f * in_, vec2(0.5), in_ - 0.5));' }],
  tilt: [{ body: 'vec2 q = p - size * 0.5; float z = size.y * (5.0 - 4.2 * u_depth * 0.01); vec2 a = to(u_tiltX), b = to(u_tiltY); vec3 x = vec3(b.x, 0.0, -b.y), y = vec3(a.y * b.y, a.x, a.y * b.x), n = cross(x, y); vec3 way_ = vec3(q, z); float d = dot(way_, n); if (abs(d) < 1e-3) return vec4(0); vec3 hit = way_ * (n.z * z / d) - vec3(0, 0, z); vec2 f = vec2(dot(hit, x), dot(hit, y)); vec2 e = size * 0.5 - pad - abs(f); return d <= 0.0 ? vec4(0) : S(size * 0.5 + f) * (pad > 0.0 ? 1.0 : clamp(min(e.x, e.y) + 0.5, 0.0, 1.0));' }],
  wiggle: [{ body: 'float t = time * u_speed; vec2 d = (vec2(noise(vec2(t, 1.5)), noise(vec2(t, 8.5))) - 0.5) * 2.0 * u_amount; vec2 k = to((noise(vec2(t, 21.5)) - 0.5) * 2.0 * u_turn); vec2 v = (p - size * 0.5 - d) / (1.0 + u_zoom * 0.01); return S(size * 0.5 + vec2(v.x * k.x - v.y * k.y, v.x * k.y + v.y * k.x));' }],
  // the four corners are where a square's go; each pixel asks where in the square it is
  cornerPin: [
    {
      body: `vec2 lo = vec2(pad), hi = size - pad; vec2 a = lo + vec2(u_pinTopLeftX, u_pinTopLeftY), b = vec2(hi.x, lo.y) + vec2(u_pinTopRightX, u_pinTopRightY), c = hi + vec2(u_pinBottomRightX, u_pinBottomRightY), e = vec2(lo.x, hi.y) + vec2(u_pinBottomLeftX, u_pinBottomLeftY);
      vec2 r = b - c, s = e - c, t = a - b + c - e; float k = r.x * s.y - s.x * r.y; if (abs(k) < 1e-4) return vec4(0); float g = (t.x * s.y - s.x * t.y) / k, h = (r.x * t.y - t.x * r.y) / k;
      mat3 m = mat3(vec3(b - a + g * b, g), vec3(e - a + h * e, h), vec3(a, 1.0)); if (abs(determinant(m)) < 1e-4) return vec4(0); vec3 v = inverse(m) * vec3(p, 1.0); vec2 q = v.xy / v.z;
      vec2 w = max(fwidth(q), vec2(1e-6)); vec2 d = min(q, 1.0 - q) / w; if (v.z <= 0.0) return vec4(0); return S(lo + clamp(q, 0.0, 1.0) * (hi - lo)) * clamp(min(d.x, d.y) + 0.5, 0.0, 1.0);`,
    },
  ],
  crop: [{ body: 'vec2 in_ = size - pad * 2.0, lo = pad + in_ * vec2(u_cropLeft, u_cropTop) * 0.01, hi = size - pad - in_ * vec2(u_cropRight, u_cropBottom) * 0.01; vec2 d = min(p - lo, hi - p); float k = u_softness > 0.5 ? clamp(min(d.x, d.y) / u_softness, 0.0, 1.0) : clamp(min(d.x, d.y) + 0.5, 0.0, 1.0); return S(p) * k;' }],

  /* letting a clip in */
  linearWipe: [{ body: `vec2 v = to(u_angle); float d = dot((p - size * 0.5) / (size - pad * 2.0), v) / (abs(v.x) + abs(v.y)) + 0.5; ${SHOWN}` }],
  radialWipe: [{ body: `vec2 v = p - size * 0.5; float d = fract(atan(v.x, -v.y) / 6.28318 - u_angle / 360.0); ${SHOWN}` }],
  blinds: [{ body: `float d = fract(dot(p - size * 0.5, to(u_angle)) / max(2.0, u_size)); ${SHOWN}` }],
  burn: [
    {
      body: `vec2 q = p / max(2.0, u_size); float d = clamp((noise(q) * 0.55 + noise(q * 2.3 + 17.0) * 0.3 + noise(q * 5.1 + 41.0) * 0.15 - 0.2) / 0.6, 0.0, 1.0); float s = max(0.004, u_softness * 0.01), w = u_width * 0.01; float at = u_shown * 0.01 * (1.0 + s + w); vec4 o = S(p);
      float a = clamp((at - d) / s, 0.0, 1.0), e = 1.0 - clamp((at - w - d) / max(s, w), 0.0, 1.0); return vec4(mix(o.rgb, u_color * o.a, e), o.a) * a;`,
    },
  ],
} satisfies Record<string, readonly Pass[]>
