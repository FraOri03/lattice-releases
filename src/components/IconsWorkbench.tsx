import type { ReactNode, SVGProps } from 'react'

/**
 * The Lattice AI glyph, the brand mark of the workspace bar every environment can ask for. The bar's other
 * three glyphs — Workspace, Panels, Export — are in the icon sheet (`lattice-glyphs/`).
 *
 * Drawn from the owner's Figma frames (file CYuRSNqvve9cwrQEn3n2y5, the
 * "Lattice Function Icons" and the Forge glyph extension), path data as the
 * frames have it and nothing redrawn: a 16-unit box and a 1.2 stroke, which
 * is the 24-unit, 1.8 stroke of `Icons.tsx` at the size these are drawn. The
 * frames' own greys are `currentColor` here, so the theme and the control's
 * state colour them.
 *
 * `WorkspaceBar` registers it as `ui.ai`; creative code asks for that id, never for this component.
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



/** Lattice AI: two open modular paths converging on a diamond core. */
export const IcLatticeAi = (p: P) => (
  <S {...p}>
    <path d="M2.5 1.5H6.5C7.25 1.5 7.75 1.75 8.25 2.25L11.25 5.25L9.25 7.25L6.25 4.25H4.25V7.25H1.5V2.5C1.5 2 2 1.5 2.5 1.5Z" fill="currentColor" stroke="none" />
    <path d="M13.5 14.5H9.5C8.75 14.5 8.25 14.25 7.75 13.75L4.75 10.75L6.75 8.75L9.75 11.75H11.75V8.75H14.5V13.5C14.5 14 14 14.5 13.5 14.5Z" fill="currentColor" stroke="none" />
    <path d="M8 6.75L9.25 8L8 9.25L6.75 8L8 6.75Z" fill="currentColor" stroke="none" />
  </S>
)

