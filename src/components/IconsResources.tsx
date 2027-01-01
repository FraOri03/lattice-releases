import type { ReactNode, SVGProps } from 'react'

/** The glyphs of the sidebar's three meters, in the chunk that draws them. */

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
    aria-hidden
    {...rest}
  >
    {children}
  </svg>
)

export const IcDisk = (p: P) => (
  <S {...p}>
    <path d="M5.6 5.2A2 2 0 0 1 7.4 4h9.2a2 2 0 0 1 1.8 1.2L21 13v5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-5z" />
    <path d="M3 13h18M16.5 16.5h.01" />
  </S>
)
export const IcCoin = (p: P) => (
  <S {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M14.8 9.4c-.4-1-1.5-1.6-2.8-1.6-1.6 0-2.9.8-2.9 2.1 0 2.9 5.8 1.3 5.8 4.2 0 1.3-1.3 2.1-2.9 2.1-1.4 0-2.5-.6-2.9-1.6M12 6.2v11.6" />
  </S>
)
