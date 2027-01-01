/** What the bodies of the effects are written with; what they may ask for is said in `shaders.ts`. */
export interface Pass {
  body: string
  /** Functions of its own. */
  more?: string
  /** Of a blur: the way it goes. */
  way?: readonly [number, number]
}

const WEIGHTS = 'vec3(0.2126, 0.7152, 0.0722)'
export const LUMA = `dot(c.rgb, ${WEIGHTS})`

/** How a blur falls off, from its middle to its reach: `exp(-SOFT_FALL d²)`, three times its sigma. */
export const SOFT_FALL = 4.5
/** The reach of a blur whose radius means what it does in Trace and Forge, twice its sigma. */
export const SOFT_REACH = 1.5
/** Half of a Gaussian blur, along `way`; `r` its reach. */
const soft = (r: string, way: readonly [number, number]): Pass => ({
  way,
  body: `float r = ${r}; if (r < 0.5) return S(p);
    float n = min(28.0, ceil(r)); vec4 sum = S(p); float all = 1.0;
    for (float i = 1.0; i <= n; i++) { float d = i / n; float w = exp(-${SOFT_FALL} * d * d); vec2 o = way * d * r; sum += (S(p + o) + S(p - o)) * w; all += 2.0 * w; }
    return sum / all;`,
})
export const blurred = (r: string): Pass[] => [soft(r, [1, 0]), soft(r, [0, 1])]

/** A blur of the suite's: of the same radius here, in Trace and in Forge. */
export const softened = (r: string): Pass[] => blurred(`${r} * ${SOFT_REACH}`)

/** A colour changed by itself, `c`, whatever is round it. */
export const graded = (body: string, more?: string): Pass[] => [{ body: `vec4 t = S(p); if (t.a <= 0.0) return t; vec4 c = U(t); ${body} return M(vec4(clamp(c.rgb, 0.0, 1.0), c.a));`, ...(more ? { more } : {}) }]

/** What is lighter than `u_threshold`, for something made of light. */
export const BRIGHT: Pass = { body: `vec4 t = S(p); vec4 c = U(t); return t * smoothstep(u_threshold * 0.01 - 0.05, u_threshold * 0.01 + 0.15, ${LUMA});` }

export const SHARED = `const vec3 W = ${WEIGHTS};
vec3 light(vec3 c) { return mix(c / 12.92, pow((max(c, 0.0) + 0.055) / 1.055, vec3(2.4)), step(0.04045, c)); }
vec3 exposed(vec3 c, float stops) { if (stops == 0.0) return c; vec3 l = light(clamp(c, 0.0, 1.0)) * exp2(stops); return mix(l * 12.92, 1.055 * pow(max(l, 1e-6), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, l)); }
vec2 to(float a) { return vec2(cos(radians(a)), sin(radians(a))); }
float hash(vec2 q) { vec3 a = fract(vec3(q.xyx) * 0.1031); a += dot(a, a.yzx + 33.33); return fract((a.x + a.y) * a.z); }
float noise(vec2 q) { vec2 i = floor(q), f = fract(q); f = f * f * (3.0 - 2.0 * f); return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }`

export const HSV = `vec3 hsv(vec3 c) { vec4 k = vec4(0.0, -1.0 / 3.0, 2.0 / 3.0, -1.0); vec4 a = mix(vec4(c.bg, k.wz), vec4(c.gb, k.xy), step(c.b, c.g)); vec4 b = mix(vec4(a.xyw, c.r), vec4(c.r, a.yzx), step(a.x, c.r)); float d = b.x - min(b.w, b.y); return vec3(abs(b.z + (b.w - b.y) / (6.0 * d + 1e-5)), d / (b.x + 1e-5), b.x); }
vec3 rgb(vec3 c) { vec3 a = abs(fract(c.xxx + vec3(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0); return c.z * mix(vec3(1), clamp(a - 1.0, 0.0, 1.0), c.y); }`
