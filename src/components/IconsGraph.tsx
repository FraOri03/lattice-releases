import type { ReactNode, SVGProps } from 'react'

/** The graph's four drawings, each as what it looks like. In the graph's own chunk. */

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

export const IcFormMap = (p: P) => (
  <S {...p}>
    <circle cx="6" cy="7" r="2.5" />
    <circle cx="18" cy="9" r="2.5" />
    <circle cx="10" cy="18" r="2.5" />
    <path d="M8.5 7.4l7 1.2M7 9.3l2.2 6.3M16.2 10.8l-4.6 5.3" />
  </S>
)
export const IcFormOrganism = (p: P) => (
  <S {...p}>
    <path d="M12 3.2c4.9-.4 8.9 3.6 8.8 8.6-.1 5-3.7 9.2-8.9 9-5-.2-8.9-3.9-8.7-8.9.2-4.9 3.9-8.3 8.8-8.7z" />
    <circle cx="9" cy="10" r="2.6" />
    <circle cx="15.6" cy="14.8" r="1.7" />
  </S>
)
export const IcFormGalaxy = (p: P) => (
  <S {...p}>
    <circle cx="12" cy="12" r="2.4" />
    <path d="M12 5.4c4.2-.9 8.3 1.6 8.3 5.2M12 18.6c-4.2.9-8.3-1.6-8.3-5.2M6.2 8.4c1.2-2 3.4-3 5.8-3M17.8 15.6c-1.2 2-3.4 3-5.8 3" />
  </S>
)
export const IcFormTimeline = (p: P) => (
  <S {...p}>
    <path d="M3 19h18" />
    <circle cx="6.5" cy="15" r="1.6" />
    <circle cx="12" cy="15" r="1.6" />
    <circle cx="12" cy="10" r="1.6" />
    <circle cx="17.5" cy="15" r="1.6" />
    <circle cx="17.5" cy="10" r="1.6" />
    <circle cx="17.5" cy="5" r="1.6" />
  </S>
)
