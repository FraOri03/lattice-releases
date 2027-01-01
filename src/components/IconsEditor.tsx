import type { ReactNode, SVGProps } from 'react'

/**
 * The editors' own icons: what the document's and the sheet's toolbars drew
 * with characters of the platform's font. The shared set's frame (`Icons.tsx`),
 * in a module of their own so that they load with an editor.
 */
type P = SVGProps<SVGSVGElement> & { size?: number }

const S = ({ size = 15, children, ...rest }: P & { children?: ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...rest}>
    {children}
  </svg>
)

export const IcCut = (p: P) => (
  <S {...p}>
    <circle cx="6" cy="6.5" r="3" />
    <circle cx="6" cy="17.5" r="3" />
    <path d="M8.5 8.2 20 17.5M8.5 15.8 20 6.5" />
  </S>
)
/** A file attached to the page. */
export const IcPaperclip = (p: P) => (
  <S {...p}>
    <path d="m20 11.5-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.4 3.4 0 0 1 4.8 4.8l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8" />
  </S>
)
/** The colour a cell is filled with. */
export const IcFill = (p: P) => (
  <S {...p}>
    <path d="M11 3 3.5 10.5a1.5 1.5 0 0 0 0 2.1l5.4 5.4a1.5 1.5 0 0 0 2.1 0L18.5 10.5zM4 11.5h13.5M21 15.5s-1.8 2-1.8 3.2a1.8 1.8 0 0 0 3.6 0c0-1.2-1.8-3.2-1.8-3.2z" />
  </S>
)
