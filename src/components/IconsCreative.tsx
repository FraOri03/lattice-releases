import type { ReactNode, SVGProps } from 'react'

/**
 * Drawings only the creative shell uses (37.6): its panels' position menu.
 *
 * Out of `Icons.tsx` for the bundle's sake, as `IconsTrace.tsx` is — that file
 * is in the first load, and the creative shell is not. The frame is the shared
 * set's: a 24-unit box, a 1.8 stroke in `currentColor`, round caps. The
 * drawings are the owner's v3 frames': a window for Float, a monitor for the
 * docks.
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

/** Float a panel: a window, its title bar and controls. */
export const IcAppWindow = (p: P) => (
  <S {...p}>
    <rect x="2" y="4" width="20" height="16" rx="2" />
    <path d="M2 8h20M6 4v4M10 4v4" />
  </S>
)

/** Dock a panel: a screen on its stand. */
export const IcMonitor = (p: P) => (
  <S {...p}>
    <rect x="2" y="3" width="20" height="14" rx="2" />
    <path d="M8 21h8M12 17v4" />
  </S>
)
