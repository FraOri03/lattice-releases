import type { ReactNode, SVGProps } from 'react'

/**
 * Drawings only Forge uses: the four glyphs of its own that the icon sheet does not have —
 * the pixel layer, the histogram, the brush and the smart object.
 *
 * Drawn from the owner's Figma frames (file CYuRSNqvve9cwrQEn3n2y5, the
 * "Lattice Function Icons" and the Forge glyph extension), path data as the
 * frames have it and nothing redrawn: a 16-unit box and a 1.2 stroke, which
 * is the 24-unit, 1.8 stroke of `Icons.tsx` at the size these are drawn. The
 * frames' own greys are `currentColor` here, so the theme and the control's
 * state colour them.
 *
 * Separate from `Icons.tsx` for the bundle’s sake, as `IconsTrace.tsx` is: an icon only Forge draws belongs in Forge’s chunk.
 * Creative code reaches them through the icon registry (`modes/forge/icons.ts`), never by import — the rule
 * `noInlineSvg.test.ts` holds it to.
 */

type P = SVGProps<SVGSVGElement> & { size?: number }

/** The 16 box; `glyphAt` is where a glyph that Figma cut to its own bounds sits in it. */
const S = ({ size = 16, glyphAt = [0, 0], strokeWidth = 1.2, children, ...rest }: P & { glyphAt?: readonly [number, number]; children?: ReactNode }) => (
  <svg
    width={size}
    height={size}
    viewBox={`${-glyphAt[0]} ${-glyphAt[1]} 16 16`}
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    {...rest}
  >
    {children}
  </svg>
)

/** forge-layer-pixel: a pixel layer, the tile grid over a page. */
export const IcForgeLayerPixel = (p: P) => (
  <S glyphAt={[1.35, 1.35]} strokeWidth={1.3} {...p}>
    <path d="M3.65 0.65H0.65V3.65M3.65 0.65H6.65M3.65 0.65V3.65M6.65 0.65H10.65V3.65M6.65 0.65V3.65M10.65 3.65V6.65M10.65 3.65H6.65M10.65 6.65V10.65H6.65M10.65 6.65H6.65M6.65 10.65H3.65M6.65 10.65V6.65M3.65 10.65H0.65V6.65M3.65 10.65V6.65M0.65 6.65V3.65M0.65 6.65H3.65M0.65 3.65H3.65M3.65 3.65V6.65M3.65 3.65H6.65M3.65 6.65H6.65M6.65 3.65V6.65M4.65 12.65H12.65V4.65" />
  </S>
)

/** forge-histogram: the Develop workspace, a histogram on its base line. */
export const IcForgeHistogram = (p: P) => (
  <S glyphAt={[1.35, 2.35]} strokeWidth={1.3} {...p}>
    <path d="M0.65 10.65H12.65M1.65 9.65V6.65H3.65V3.65H5.65V0.65H7.65V4.65H9.65V7.65H11.65V9.65" />
  </S>
)

/** forge-brush: the Painting workspace, a brush and its stroke. */
export const IcForgeBrush = (p: P) => (
  <S glyphAt={[1.3493, 1.1982]} strokeWidth={1.3} {...p}>
    <path d="M5.65006 8.80208L5.87149 8.52351M5.65006 8.80208C2.65006 7.80208 3.15006 12.3021 0.65006 12.3021C3.53518 13.937 7.34517 12.6123 7.63274 10.2848M5.65006 8.80208L6.90006 9.55208M5.87149 8.52351L11.8501 1.00208C12.0755 0.776648 12.3812 0.65 12.7001 0.65C13.0189 0.65 13.3246 0.776647 13.5501 1.00208C13.7755 1.22752 13.9021 1.53327 13.9021 1.85208C13.9021 2.17089 13.7755 2.47665 13.5501 2.70208L7.65006 9.80208M5.87149 8.52351L5.65006 8.30208M5.87149 8.52351L6.90006 9.55208M6.90006 9.55208L7.63274 10.2848M6.90006 9.55208L7.65006 10.0021C7.65006 10.0978 7.64419 10.1921 7.63274 10.2848M7.63274 10.2848L7.65006 10.3021" />
  </S>
)

/** forge-smart-object: the Compositing workspace, a page with a linked corner. */
export const IcForgeSmartObject = (p: P) => (
  <S glyphAt={[1.35, 1.35]} strokeWidth={1.3} {...p}>
    <path d="M11.65 8.65V0.65H0.65V11.65H8.65M11.65 8.65V11.65H8.65M11.65 8.65H8.65V11.65M11.65 8.65H13.65V13.65H8.65V11.65M2.65 3.65L4.65 1.65M6.65 6.65L9.65 3.65" />
  </S>
)









