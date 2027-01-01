import { useEffect, useId, useMemo, useState } from 'react'
import { toCss, type CreativeColor } from '@/lib/creative/services/color'
import {
  chromaticityDisplay,
  D65_XY,
  P3_PRIMARIES,
  SPECTRAL_LOCUS,
  spectralResponses,
  SRGB_PRIMARIES,
  type ColorReader,
  type ColorReading,
} from '@/lib/creative/services/colorReading'
import type { PaintCatalog } from '@/lib/creative/services/paintMessages'
import { encodePng } from '@/lib/creative/services/png'

/**
 * The color picker's charts (26.16): the CIE 1931 chromaticity diagram and
 * the spectral responses, drawn as SVG because they are data — a locus, a
 * gamut, curves sampled every few nanometres — and not icons, which every
 * creative module asks the icon registry for (`noInlineSvg.test.ts` names
 * this file among its exemptions, for that reason).
 */

const fixed = (v: number, digits: number) => {
  const s = v.toFixed(digits)
  return s === `-${(0).toFixed(digits)}` ? (0).toFixed(digits) : s
}

/* ------------------------------------------------------------------ */
/* The CIE 1931 diagram                                                */
/* ------------------------------------------------------------------ */

const X_MAX = 0.8
const Y_MAX = 0.9

let chromaticityImage: Promise<string | null> | null = null

/**
 * The diagram's colors, made once per page as a PNG — by the suite's own
 * encoder, so no canvas is asked for one: none where the page has none, and
 * the same image in a test as on a screen. Null if it could not be made; the
 * diagram is then its outlines alone.
 */
function chromaticityFill(): Promise<string | null> {
  chromaticityImage ??= (async () => {
    try {
      const w = 160
      const h = 180
      const rgba = new Uint8Array(w * h * 4)
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          const [r, g, b] = chromaticityDisplay(((px + 0.5) / w) * X_MAX, (1 - (py + 0.5) / h) * Y_MAX)
          const o = (py * w + px) * 4
          rgba[o] = Math.round(r * 255)
          rgba[o + 1] = Math.round(g * 255)
          rgba[o + 2] = Math.round(b * 255)
          rgba[o + 3] = 255
        }
      }
      const bytes = await encodePng(rgba, w, h)
      let binary = ''
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
      return `data:image/png;base64,${btoa(binary)}`
    } catch {
      return null
    }
  })()
  return chromaticityImage
}

export function ChromaticityDiagram({ reading, color, pt }: { reading: ColorReading; color: CreativeColor; pt: PaintCatalog }) {
  const id = useId()
  const W = 200
  const H = 220
  const P = 18
  const map = (x: number, y: number) => [P + (x / X_MAX) * (W - P - 6), H - P - (y / Y_MAX) * (H - P - 6)] as const
  const locus = SPECTRAL_LOCUS.map(([, x, y]) => map(x, y).join(',')).join(' ')
  const triangle = (points: readonly (readonly [number, number])[]) => points.map(([x, y]) => map(x, y).join(',')).join(' ')
  const [fill, setFill] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    void chromaticityFill().then((url) => {
      if (live) setFill(url)
    })
    return () => {
      live = false
    }
  }, [])
  const [mx, my] = reading.xy ? map(reading.xy[0], reading.xy[1]) : [0, 0]
  const [wx, wy] = map(D65_XY[0], D65_XY[1])
  const [ox, oy] = map(0, 0)
  const [ex, ey] = map(X_MAX, Y_MAX)
  return (
    <figure className="flex flex-col gap-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full max-w-[16rem] rounded border border-bord bg-white" role="img" aria-label={reading.xy ? `${pt.picker.diagram}: ${pt.picker.diagramLabel(fixed(reading.xy[0], 4), fixed(reading.xy[1], 4))}` : pt.picker.diagram}>
        <defs>
          <clipPath id={`${id}-locus`}>
            <polygon points={locus} />
          </clipPath>
        </defs>
        {fill ? <image href={fill} x={ox} y={ey} width={ex - ox} height={oy - ey} preserveAspectRatio="none" clipPath={`url(#${id}-locus)`} /> : null}
        <polygon points={locus} fill="none" stroke="#303030" strokeWidth={1.2} />
        <polygon points={triangle(SRGB_PRIMARIES)} fill="none" stroke="#ffffff" strokeWidth={1.4} />
        <polygon points={triangle(P3_PRIMARIES)} fill="none" stroke="#303030" strokeWidth={0.8} strokeDasharray="3 2" />
        <circle cx={wx} cy={wy} r={1.8} fill="#303030" />
        <line x1={ox} y1={oy} x2={ex} y2={oy} stroke="#909090" strokeWidth={0.6} />
        <line x1={ox} y1={oy} x2={ox} y2={ey} stroke="#909090" strokeWidth={0.6} />
        {reading.xy ? (
          <g>
            <circle cx={mx} cy={my} r={5} fill="#ffffff" stroke="#202020" strokeWidth={1.2} />
            <circle cx={mx} cy={my} r={2.6} fill={toCss(color)} />
          </g>
        ) : null}
      </svg>
      <figcaption className="text-[10px] text-muted">{pt.picker.diagramHint}</figcaption>
    </figure>
  )
}

/* ------------------------------------------------------------------ */
/* Spectral responses                                                  */
/* ------------------------------------------------------------------ */

const CHANNEL = { r: '#d42a2a', g: '#0f8f40', b: '#2f55b5' } as const
const DASH = { led: '1.5 2.5', cone: '6 4', cie: undefined } as const

export function SpectralGraph({ color, manager, pt }: { color: CreativeColor; manager?: ColorReader; pt: PaintCatalog }) {
  const responses = useMemo(() => spectralResponses(color, manager), [color, manager])
  if (!responses) return null
  const W = 260
  const H = 150
  const L = 26
  const B = 22
  const plotW = W - L - 8
  const plotH = H - B - 8
  const first = responses.wavelengths[0]
  const last = responses.wavelengths[responses.wavelengths.length - 1]
  const x = (w: number) => L + ((w - first) / (last - first)) * plotW
  const y = (v: number) => 8 + plotH - (Math.min(responses.max, Math.max(0, v)) / responses.max) * plotH
  return (
    <figure className="flex flex-col gap-1">
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full rounded border border-bord bg-white" role="img" aria-label={pt.picker.responses}>
        {[400, 450, 500, 550, 600, 650, 700].map((w) => (
          <g key={w}>
            <line x1={x(w)} y1={8} x2={x(w)} y2={8 + plotH} stroke="#d0d0d0" strokeWidth={0.5} />
            {w % 100 === 0 ? (
              <text x={x(w)} y={H - 8} fontSize={8} textAnchor="middle" fill="#404040">
                {w}
              </text>
            ) : null}
          </g>
        ))}
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <g key={f}>
            <line x1={L} y1={y(f * responses.max)} x2={L + plotW} y2={y(f * responses.max)} stroke="#e0e0e0" strokeWidth={0.5} />
            <text x={L - 3} y={y(f * responses.max) + 3} fontSize={7} textAnchor="end" fill="#404040">
              {fixed(f * responses.max, responses.max <= 1 ? 2 : 1)}
            </text>
          </g>
        ))}
        <polyline points={`${L},8 ${L},${8 + plotH} ${L + plotW},${8 + plotH}`} fill="none" stroke="#202020" strokeWidth={0.8} />
        {responses.curves.map((c) => (
          <polyline
            key={c.id}
            points={c.values.map((v, i) => `${x(responses.wavelengths[i]).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}
            fill="none"
            stroke={CHANNEL[c.channel]}
            strokeWidth={1.2}
            strokeDasharray={DASH[c.family]}
          />
        ))}
      </svg>
      <figcaption className="flex flex-col gap-0.5 text-[10px] text-muted">
        <span className="flex flex-wrap gap-x-3">
          {(['led', 'cone', 'cie'] as const).map((family) => (
            <span key={family} className="flex items-center gap-1">
              <svg width={18} height={6} aria-hidden>
                <line x1={0} y1={3} x2={18} y2={3} stroke="currentColor" strokeWidth={1.4} strokeDasharray={DASH[family]} />
              </svg>
              {pt.picker.legend[family]}
            </span>
          ))}
        </span>
        <span>{`${pt.picker.wavelength} · ${pt.picker.responsesHint}`}</span>
      </figcaption>
    </figure>
  )
}
