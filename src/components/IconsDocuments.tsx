import type { ReactNode, SVGProps } from 'react'

/**
 * Drawings only the Notes & documents page uses (37.15): Lucide's pen-line,
 * file-text and arrow-right, as the owner's frames draw the page with them.
 *
 * Out of `Icons.tsx` for the bundle's sake, as `IconsCreative.tsx` is — that
 * file is in the first load, and the page is loaded when the Documents
 * section has nothing open. The frame is the shared set's: a 24-unit box, a
 * 1.8 stroke in `currentColor`, round caps.
 */

type P = SVGProps<SVGSVGElement> & { size?: number }

const S = ({ size = 15, children, ...rest }: P & { children?: ReactNode }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.8}
    strokeLinecap="round"
    strokeLinejoin="round"
    {...rest}
  >
    {children}
  </svg>
)

export const IcPenLine = (p: P) => (
  <S {...p}>
    <path d="M13 21h8" />
    <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
  </S>
)

export const IcFileText = (p: P) => (
  <S {...p}>
    <path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z" />
    <path d="M14 2v5a1 1 0 0 0 1 1h5" />
    <path d="M10 9H8M16 13H8M16 17H8" />
  </S>
)
