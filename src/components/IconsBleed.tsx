import type { SVGProps } from 'react'

/**
 * Bleed — "pagina al vivo" — the Creative Core's glyph (2026-11-21): every
 * environment that prints shows it beside its bleed. Its own small file, in
 * the frame of the creative icons (a 24-unit box, a 1.8 stroke in
 * `currentColor`), reached through the icon registry as `ui.bleed`.
 */
export const IcBleed = ({ size = 15, ...rest }: SVGProps<SVGSVGElement> & { size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...rest}>
    <path d="M6 6h12v12H6z" />
    <path d="M3 3h18v18H3z" strokeDasharray="2 2.5" />
    <path d="M6 1.5V4M18 1.5V4M6 20v2.5M18 20v2.5M1.5 6H4M1.5 18H4M20 6h2.5M20 18h2.5" />
  </svg>
)
