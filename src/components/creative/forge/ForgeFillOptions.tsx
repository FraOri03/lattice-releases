import type { ReactNode } from 'react'
import { PATTERN_KINDS, type PatternKind } from '@/lib/creative/modes/forge/model/fill'
import { RASTER_GRADIENT_STYLES, type RasterGradientStyle } from '@/lib/creative/services/gradientRamp'
import type { ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'
import type { ForgeToolOptions } from './ForgeCanvas'

/**
 * The options bar of the paint bucket and the gradient tool (28.6): what the
 * bucket pours (the foreground, the background or a pattern), how far from the
 * clicked colour a pixel may be and whether it must be connected; the
 * gradient's shape and direction. Tolerance, contiguity, the picture it reads
 * and the soft edge are the wand's own options, shared.
 */

interface Props {
  options: ForgeToolOptions
  setOptions: (change: Partial<ForgeToolOptions>) => void
  text: ForgeCatalog
  number: (label: string, value: number, min: number, max: number, set: (v: number) => void, unit?: string) => ReactNode
  check: (label: string, on: boolean, set: (v: boolean) => void) => ReactNode
}

function Select({ label, value, options, onChange }: { label: string; value: string; options: readonly (readonly [string, string])[]; onChange: (v: string) => void }) {
  return (
    <label className="flex items-center gap-1 px-1">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="cursor-pointer rounded bg-panel px-1 text-ink">
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  )
}

export function FillOptions({ options, setOptions, text, number, check }: Props) {
  const o = text.paint.toolOptions
  return (
    <>
      <Select
        label={o.fillWith}
        value={options.fillWith}
        options={[
          ['foreground', o.fills.foreground],
          ['background', o.fills.background],
          ['pattern', o.fills.pattern],
        ]}
        onChange={(v) => setOptions({ fillWith: v === 'background' || v === 'pattern' ? v : 'foreground' })}
      />
      {options.fillWith === 'pattern' && (
        <>
          <Select label={o.pattern} value={options.pattern} options={PATTERN_KINDS.map((k) => [k, o.patterns[k]] as const)} onChange={(v) => setOptions({ pattern: (PATTERN_KINDS.find((k) => k === v) ?? 'checker') as PatternKind })} />
          {number(o.cell, options.patternScale, 2, 2048, (v) => setOptions({ patternScale: v }), 'px')}
        </>
      )}
      {number(o.tolerance, options.tolerance, 0, 255, (v) => setOptions({ tolerance: v }))}
      {check(o.contiguous, options.contiguous, (v) => setOptions({ contiguous: v }))}
      {check(o.allLayers, options.sampleAll, (v) => setOptions({ sampleAll: v }))}
      {check(o.smooth, options.antialias, (v) => setOptions({ antialias: v }))}
      {number(o.opacity, Math.round(options.fillOpacity * 100), 1, 100, (v) => setOptions({ fillOpacity: v / 100 }), '%')}
    </>
  )
}

export function GradientOptions({ options, setOptions, text, number, check }: Props) {
  const o = text.paint.toolOptions
  return (
    <>
      <span className="flex-none px-1">{o.gradientFrom}</span>
      <Select
        label={o.gradientStyle}
        value={options.gradientStyle}
        options={RASTER_GRADIENT_STYLES.map((s) => [s, o.gradientStyles[s]] as const)}
        onChange={(v) => setOptions({ gradientStyle: (RASTER_GRADIENT_STYLES.find((s) => s === v) ?? 'linear') as RasterGradientStyle })}
      />
      {check(o.reverse, options.gradientReverse, (v) => setOptions({ gradientReverse: v }))}
      {number(o.opacity, Math.round(options.gradientOpacity * 100), 1, 100, (v) => setOptions({ gradientOpacity: v / 100 }), '%')}
    </>
  )
}
