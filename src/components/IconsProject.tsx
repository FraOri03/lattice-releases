import type { ReactNode, SVGProps } from 'react'

/**
 * The project icons no other icon already drew: a project's icon is chosen
 * from twelve (`PROJECT_ICONS`), and seven of them are shared with the rest of
 * the app. The shared set's frame, a 24-unit box and a 1.8 stroke, which is the
 * owner's sheet's 1.2 in 16.
 */
type P = SVGProps<SVGSVGElement> & { size?: number }

const S = ({ size = 15, children, ...rest }: P & { children?: ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" {...rest}>
    {children}
  </svg>
)

export const IcRocket = (p: P) => (
  <S {...p}>
    <path d="M9 13C9 8 13 4 20 4C20 11 16 15 11 15L9 13ZM10 10H6L4 13L9 13M14 14V18L11 20V15M7 16L4 20L8 17" />
    <circle cx="15" cy="9" r="1.3" />
  </S>
)
export const IcBooks = (p: P) => (
  <S {...p}>
    <path d="M4 4H8V20H4V4ZM8 7H12V20H8V7ZM13 5.5L16.8 4.5L20.5 18.8L16.7 19.8L13 5.5Z" />
  </S>
)
export const IcFlask = (p: P) => (
  <S {...p}>
    <path d="M10 3V9.5L4.8 18.3C4.1 19.5 5 21 6.4 21H17.6C19 21 19.9 19.5 19.2 18.3L14 9.5V3M8.5 3H15.5M7.5 14.5H16.5" />
  </S>
)
export const IcTarget = (p: P) => (
  <S {...p}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="5" />
    <circle cx="12" cy="12" r="1" />
  </S>
)
export const IcMicroscope = (p: P) => (
  <S {...p}>
    <path d="M4 21H20M7 17.5H13M14 21A6.5 6.5 0 1 0 14 8H13M8 6.5H12.5V12.5H8V6.5ZM9 3H11.5V6.5" />
  </S>
)
