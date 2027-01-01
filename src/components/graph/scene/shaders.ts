/**
 * The shaders of the graph's 3D forms.
 *
 * Lit like an object on a studio sweep: one soft key from above left, a cool
 * sky and a warm floor, no hard highlights. Beads are sphere impostors — one
 * point each, shaded as a ball in the fragment shader — so fifty thousand of
 * them cost what fifty thousand vertices do. On the organism each bead also
 * takes the light of the place it has on the body (`uBody`), which is what
 * gives the whole its volume. Threads are ribbons turned to the camera, soft at
 * the edges. Colours go in and out in sRGB as authored.
 *
 * `aLit` is 0 receded, 1 as it is, 2 singled out; `aWas` is where it came from
 * and `uLit` how far along the change is.
 */

const LIT = /* glsl */ `
attribute float aLit;
attribute float aWas;
uniform float uLit;
uniform float uReveal;
varying float vDim;
varying float vHot;
void passLit() {
  float lit = mix(aWas, aLit, uLit);
  vDim = clamp(1.0 - lit, 0.0, 1.0);
  vHot = clamp(lit - 1.0, 0.0, 1.0);
}
`

export const BEAD_VERTEX = /* glsl */ `
${LIT}
attribute vec3 aColor;
attribute float aSize;
attribute float aShade;
attribute float aRing;
attribute float aPhase;
uniform float uTime;
uniform float uScale;
uniform float uBreath;
uniform float uBody;
uniform float uShade;
uniform vec2 uFog;
uniform vec3 uKey;
varying vec3 vColor;
varying float vShade;
varying float vRing;
varying float vFog;
varying float vForm;
varying float vSoft;
void main() {
  passLit();
  vec3 out_ = normalize(position + vec3(0.0001));
  // the form grows from its top down, each bead rising to its place
  float grown = clamp(uReveal * 1.7 - (0.5 - 0.5 * out_.y) * 0.7, 0.0, 1.0);
  grown = 1.0 - pow(1.0 - grown, 3.0);
  vec3 p = position * mix(0.8, 1.0, grown);
  p += out_ * sin(uTime * 0.8 + aPhase) * uBreath;
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float px = aSize * grown * 2.0 * uScale / -mv.z;
  gl_PointSize = grown < 0.01 ? 0.0 : max(1.5, px);
  vSoft = 2.0 / max(2.0, px);
  vColor = aColor;
  vShade = aShade;
  vRing = aRing;
  vec3 bodyNormal = normalize((modelViewMatrix * vec4(out_, 0.0)).xyz);
  float wrap = dot(bodyNormal, uKey) * 0.5 + 0.5;
  vForm = mix(1.0, mix(uShade, 1.16, smoothstep(0.08, 0.95, wrap)), uBody);
  vFog = smoothstep(uFog.x, uFog.y, -mv.z);
}
`

export const BEAD_FRAGMENT = /* glsl */ `
uniform vec3 uBg;
uniform vec3 uAccent;
uniform vec3 uMatch;
uniform vec3 uKey;
uniform vec3 uSky;
uniform vec3 uFloor;
uniform vec3 uWarm;
uniform float uFogMax;
varying vec3 vColor;
varying float vShade;
varying float vRing;
varying float vFog;
varying float vForm;
varying float vSoft;
varying float vDim;
varying float vHot;
void main() {
  vec2 c = gl_PointCoord * 2.0 - 1.0;
  float r = length(c);
  float cover = 1.0 - smoothstep(1.0 - vSoft, 1.0, r);
  if (cover <= 0.01) discard;
  float r2 = min(1.0, r * r);
  vec3 n = vec3(c.x, -c.y, sqrt(1.0 - r2));
  float wrap = dot(n, uKey) * 0.5 + 0.5;
  vec3 light = mix(uFloor, uSky, n.y * 0.5 + 0.5) * 0.5 + vec3(0.74) * wrap * wrap;
  vec3 col = vColor * light * vForm * mix(0.5, 1.0, vShade);
  // the core's warmth, caught by what sits deep in a fold
  col += uWarm * (1.0 - vShade) * (0.35 + 0.65 * (0.5 - 0.5 * n.z)) * 0.55;
  // a satin sheen, and a breath of sky on the edge that turns away
  col += pow(max(0.0, dot(n, normalize(uKey + vec3(0.0, 0.0, 1.0)))), 26.0) * 0.16 * vShade * vForm;
  col += uSky * pow(1.0 - n.z, 3.0) * 0.1 * vForm;
  if (vRing > 0.5) col = mix(col, vRing > 1.5 ? uMatch : uAccent, smoothstep(0.66, 0.72, r));
  col = mix(col, uBg, vFog * uFogMax);
  col = mix(col, uBg, vDim * 0.82);
  col = mix(col, vec3(1.0), vHot * 0.12);
  gl_FragColor = vec4(col, cover);
}
`

/** The light a star throws around itself: soft, and nothing the pointer can hit. */
export const HALO_VERTEX = /* glsl */ `
${LIT}
attribute vec3 aColor;
attribute float aSize;
uniform float uScale;
uniform vec2 uFog;
varying vec3 vColor;
varying float vFog;
void main() {
  passLit();
  vec4 mv = modelViewMatrix * vec4(position * mix(0.8, 1.0, uReveal), 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize * 2.0 * uScale / -mv.z;
  vColor = aColor;
  vFog = smoothstep(uFog.x, uFog.y, -mv.z);
}
`

export const HALO_FRAGMENT = /* glsl */ `
uniform float uAlpha;
uniform float uReveal;
varying vec3 vColor;
varying float vFog;
varying float vDim;
varying float vHot;
void main() {
  float r = length(gl_PointCoord * 2.0 - 1.0);
  float glow = pow(max(0.0, 1.0 - r), 2.2);
  gl_FragColor = vec4(vColor, glow * uAlpha * (1.0 + vHot * 1.2) * (1.0 - vDim * 0.95) * (1.0 - vFog * 0.7) * uReveal);
}
`

export const THREAD_VERTEX = /* glsl */ `
${LIT}
attribute vec3 aColor;
attribute vec3 aTangent;
attribute float aSide;
attribute float aAlong;
attribute float aPhase;
uniform float uWidth;
uniform float uMinWidth;
uniform float uScale;
uniform vec2 uFog;
varying vec3 vColor;
varying float vSide;
varying float vAlong;
varying float vPhase;
varying float vFog;
void main() {
  passLit();
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 tangent = normalize((modelViewMatrix * vec4(aTangent, 0.0)).xyz);
  vec3 side = cross(tangent, normalize(mv.xyz));
  side = length(side) < 0.001 ? vec3(1.0, 0.0, 0.0) : normalize(side);
  float w = uWidth * (1.0 + vHot * 0.9) * (0.35 + 0.65 * sin(3.14159 * aAlong));
  // never thinner than a device pixel, or a far thread turns to dashes
  w = max(w, uMinWidth * -mv.z / uScale);
  mv.xyz += side * aSide * w;
  gl_Position = projectionMatrix * mv;
  vColor = aColor;
  vSide = aSide;
  vAlong = aAlong;
  vPhase = aPhase;
  vFog = smoothstep(uFog.x, uFog.y, -mv.z);
}
`

export const THREAD_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform vec3 uGlint;
uniform float uAlpha;
uniform float uTime;
uniform float uFlow;
uniform float uReveal;
varying vec3 vColor;
varying float vSide;
varying float vAlong;
varying float vPhase;
varying float vFog;
varying float vDim;
varying float vHot;
void main() {
  // spun from the source to the target once the form stands
  if (vAlong > smoothstep(0.35, 1.0, uReveal) * 1.001) discard;
  float round = sqrt(max(0.0, 1.0 - vSide * vSide));
  vec3 col = mix(uColor, vColor, vHot) * (0.72 + 0.36 * round);
  float at = fract(uTime * 0.07 + vPhase) * 1.3 - 0.15;
  float glint = exp(-pow((vAlong - at) * 11.0, 2.0)) * uFlow;
  col = mix(col, uGlint, glint * 0.8);
  float ends = smoothstep(0.0, 0.07, vAlong) * smoothstep(1.0, 0.93, vAlong);
  float alpha = mix(uAlpha, 0.96, max(vHot, glint * 0.6)) * round * mix(0.35, 1.0, ends);
  alpha *= (1.0 - vDim * 0.93) * (1.0 - vFog * 0.75);
  gl_FragColor = vec4(col, alpha);
}
`

/** The core: an ember seen through the folds, brighter the more changed lately (`uGlow`). */
export const CORE_VERTEX = /* glsl */ `
uniform float uReveal;
varying vec3 vNormal;
varying vec3 vView;
varying vec3 vAt;
void main() {
  vec4 mv = modelViewMatrix * vec4(position * mix(0.7, 1.0, uReveal), 1.0);
  vNormal = normalize(normalMatrix * normal);
  vView = normalize(-mv.xyz);
  vAt = position;
  gl_Position = projectionMatrix * mv;
}
`

export const CORE_FRAGMENT = /* glsl */ `
uniform vec3 uDeep;
uniform vec3 uHot;
uniform vec3 uBg;
uniform float uGlow;
uniform float uTime;
uniform float uDimAll;
uniform vec3 uKey;
varying vec3 vNormal;
varying vec3 vView;
varying vec3 vAt;
void main() {
  float facing = max(0.0, dot(vNormal, vView));
  float swell = 0.5 + 0.5 * sin(vAt.x * 0.05 + uTime * 0.35) * sin(vAt.y * 0.06 - uTime * 0.28) * sin(vAt.z * 0.055 + 1.0);
  float heat = (0.15 + 0.85 * uGlow) * (0.6 + 0.4 * swell) * pow(facing, 1.4);
  float side = 0.68 + 0.4 * (dot(vNormal, uKey) * 0.5 + 0.5);
  gl_FragColor = vec4(mix(mix(uDeep, uHot, heat) * side, uBg, uDimAll * 0.8), 1.0);
}
`

/** The sweep behind everything: a pool of light that falls off to the page's own colour. */
export const SWEEP_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy;
  gl_Position = vec4(position.xy, 1.0, 1.0);
}
`

export const SWEEP_FRAGMENT = /* glsl */ `
uniform vec3 uBg;
uniform vec3 uPool;
uniform float uAspect;
varying vec2 vUv;
void main() {
  vec2 p = (vUv - vec2(-0.08, 0.12)) * vec2(min(uAspect, 1.7), 1.0);
  float fall = smoothstep(1.55, 0.0, length(p));
  // a grain under one step of colour, or so slow a gradient shows its bands
  float grain = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  gl_FragColor = vec4(mix(uBg, uPool, fall * fall) + grain / 170.0, 1.0);
}
`

/** The shadow the body lays on the sweep. */
export const SHADOW_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv * 2.0 - 1.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

export const SHADOW_FRAGMENT = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uReveal;
varying vec2 vUv;
void main() {
  float d = max(0.0, 1.0 - length(vUv));
  gl_FragColor = vec4(uColor, d * d * uAlpha * uReveal);
}
`
