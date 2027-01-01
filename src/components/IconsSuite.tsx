import type { ReactNode, SVGProps } from 'react'

/**
 * The Creative Suite's marks (39.1): the owner's *Lattice/Brand/{Trace, Forge,
 * Folio, Flux}/Glyph* components, tone Mono.
 *
 * A file and a frame of their own, because they are not drawn the way
 * `Icons.tsx` draws: that set is 1.8 strokes in a 24-unit box, and these are
 * solids on the 64-unit grid the brand was drawn on. The paths are the frame's
 * vector sources as they stand — every coordinate an integer of that grid, so
 * nothing here is redrawn or rounded. `currentColor` carries the theme and a
 * tab's state, as it does for every other icon in the bar.
 *
 * They name an environment — its tab, its welcome, its card — and nothing
 * else: a command inside an environment keeps its functional icon, which is
 * what the components' own description in the file asks for.
 */
type P = SVGProps<SVGSVGElement> & { size?: number }

const Mark = ({ size = 15, children, ...rest }: P & { children?: ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 64 64" fill="currentColor" stroke="none" {...rest}>
    {children}
  </svg>
)

/** Trace — Contour: two open modules trace a curved contour around a control point. */
export const IcSuiteTrace = (p: P) => (
  <Mark {...p}>
    <path d="M10 6H30V17H17V32H6V10C6 8 8 6 10 6ZM38 6H54C56 6 58 8 58 10V26C58 44 44 58 26 58H10C8 58 6 56 6 54V46H26C38 46 47 37 47 25V17H38V6ZM29 24L37 32L29 40L21 32Z" />
  </Mark>
)

/** Forge — Facet: modular faces around a core, material built and transformed. */
export const IcSuiteForge = (p: P) => (
  <Mark {...p}>
    <path d="M10 6H26V17H17V35L26 44L18 52L6 40V10C6 8 8 6 10 6ZM38 6H54C56 6 58 8 58 10V40L46 52L38 44L47 35V17H38V6ZM32 22L42 32L32 42L22 32Z" />
  </Mark>
)

/** Folio — Fold: two offset folds and a spine, pages composed into one sign. */
export const IcSuiteFolio = (p: P) => (
  <Mark {...p}>
    <path d="M10 6H34L46 18L38 26L29 17H17V38H6V10C6 8 8 6 10 6ZM26 24H45L58 37V54C58 56 56 58 54 58H37V47H47V42L40 35H26V24ZM6 46H29V58H10C8 58 6 56 6 54V46Z" />
  </Mark>
)

/** Flux — Phase: three offset segments along a diagonal, progress, rhythm and motion. */
export const IcSuiteFlux = (p: P) => (
  <Mark {...p}>
    <path d="M10 6H54L42 18H6V10C6 8 8 6 10 6ZM37 23H53L30 46H14ZM38 47H58V54C58 56 56 58 54 58H27Z" />
  </Mark>
)
