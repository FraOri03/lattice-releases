import type { ReactNode } from 'react'

/**
 * The material editor's links as drawn (28.16.13): a cable between two
 * ports, in the colour of the kind it carries, dashed red where a link is
 * refused. A drawing of data — where two ports are — not an icon, so the one
 * file of the editor that writes SVG (`noInlineSvg.test.ts` exempts it, as it
 * does the colour picker's charts).
 */

export const CABLE_WIDTH = 1.65
export const REFUSED_COLOR = '#e5736b'

/** A horizontal S between two points, as node editors draw links. */
export function cablePath(a: { x: number; y: number }, b: { x: number; y: number }): string {
  const bend = Math.max(40, Math.abs(b.x - a.x) / 2)
  return `M${a.x} ${a.y} C${a.x + bend} ${a.y} ${b.x - bend} ${b.y} ${b.x} ${b.y}`
}

export function Cable({ d, color, refused = false }: { d: string; color: string; refused?: boolean }) {
  return <path d={d} fill="none" stroke={refused ? REFUSED_COLOR : color} strokeWidth={CABLE_WIDTH} strokeLinecap="round" strokeDasharray={refused ? '5 4' : undefined} />
}

/** A layer over a box for cables drawn outside React Flow (the guided dialog). */
export function CableLayer({ children }: { children: ReactNode }) {
  return (
    <svg aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" fill="none">
      {children}
    </svg>
  )
}

/** A curve's values (0…1, evenly spaced) over a quarter grid and the identity: the RGB curves' plot. */
export function CurvePlot({ values, color }: { values: readonly number[]; color: string }) {
  const last = values.length - 1
  const d = values.map((y, i) => `${i ? 'L' : 'M'}${((i / last) * 100).toFixed(2)} ${((1 - y) * 100).toFixed(2)}`).join(' ')
  return (
    <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-0 h-full w-full overflow-visible" fill="none">
      <path d="M25 0V100M50 0V100M75 0V100M0 25H100M0 50H100M0 75H100" stroke="var(--bord)" vectorEffect="non-scaling-stroke" />
      <path d="M0 100L100 0" stroke="var(--bord)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      <path d={d} stroke={color} strokeWidth={1.6} strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}
