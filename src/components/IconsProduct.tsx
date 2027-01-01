import type { ReactNode, SVGProps } from 'react'

/**
 * The three glyphs of the product mockups (28.18): the product, its surfaces
 * and where a finish goes. From the owner's icon library (Figma
 * CYuRSNqvve9cwrQEn3n2y5, node 486:192539), path data as it is there; the box
 * moves to where the library has each one. Their own file for the bundle's
 * sake, as `IconsForge.tsx` is; creative code reaches them by id.
 */

type P = SVGProps<SVGSVGElement> & { size?: number }

const S = ({ size = 16, box, children, ...rest }: P & { box: string; children?: ReactNode }) => (
  <svg width={size} height={size} viewBox={box} fill="none" stroke="currentColor" strokeWidth={1.35} strokeLinecap="round" strokeLinejoin="round" aria-hidden={rest['aria-label'] ? undefined : true} {...rest}>
    {children}
  </svg>
)

export const IcProductMockup = (p: P) => (
  <S box="89 1752 24 24" {...p}>
    <path d="M100.625 1774.5L109.25 1770V1760.25L100.25 1755.75L92.75 1759.5V1770L100.625 1774.5ZM92.75 1759.5L100.625 1764.75M109.25 1760.25L100.625 1764.75M100.625 1764.75V1774.5M102.5 1758V1763.25" />
    <path d="M90.5 1771.5H93.5M108.5 1773H111.5" />
  </S>
)

/** A page being turned: ours, on the library's grid and weight. */
export const IcLeafThrough = (p: P) => (
  <S box="0 0 24 24" {...p}>
    <path d="M12 19.5V8.25C10.1 6.9 7 6.4 3 6.75V18C7 17.65 10.1 18.15 12 19.5ZM12 19.5C13.9 18.15 17 17.65 21 18V9.5" />
    <path d="M12 8.25C12.7 5.6 14.6 3.7 17.6 3L18.6 13.1C15.6 13.9 13.2 15.9 12 19.5" />
  </S>
)

export const IcSurfaceMap = (p: P) => (
  <S box="544.8 1752 24 24" {...p}>
    <path d="M554.925 1758.38H545.925V1770H554.925M554.925 1758.38V1770M554.925 1758.38H558.675M554.925 1770H558.675M558.675 1758.38V1770M558.675 1758.38H567.675V1770H558.675" />
    <path d="M547.8 1760.62H553.05M560.55 1760.62H565.8M556.8 1755.75V1758.38M556.8 1770V1773" />
  </S>
)

export const IcFinishMask = (p: P) => (
  <S box="1000.6 1752 24 24" {...p}>
    <path d="M1003.6 1762.5L1011.85 1766.62L1021.6 1762.12M1003.6 1765.5L1011.85 1769.62L1021.6 1765.12M1003.6 1759.88L1012.97 1755.75L1021.6 1759.5L1011.85 1764L1003.6 1759.88Z" />
    <path d="M1010.35 1758.38L1015.22 1760.25L1011.47 1762.12L1007.72 1760.25L1010.35 1758.38Z" />
  </S>
)
