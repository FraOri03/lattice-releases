import type { ReactNode, SVGProps } from 'react'
import { S as G } from '@/components/lattice-glyphs/shared'

/**
 * The few glyphs Pitch's Insert bar needs that the Lattice sheet does not
 * draw: a triangle, a connector, a callout, a metric, a terrain, map markers
 * and the two stacking orders. Same frame as the sheet's — 16 units, a 1.2
 * stroke, round caps, `currentColor` — so they sit beside its glyphs unseen.
 */

type P = SVGProps<SVGSVGElement> & { size?: number }

const S = ({ size = 16, children, ...rest }: P & { children?: ReactNode }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth={1.2} strokeLinecap="round" strokeLinejoin="round" {...rest}>
    {children}
  </svg>
)

export const IcPitchTriangle = (p: P) => (
  <S {...p}>
    <path d="M8 2.5L14 13.5H2L8 2.5Z" />
  </S>
)

export const IcPitchConnector = (p: P) => (
  <S {...p}>
    <path d="M2.5 13.5L13 3" />
    <path d="M8.5 3H13V7.5" />
  </S>
)

export const IcPitchCallout = (p: P) => (
  <S {...p}>
    <path d="M3.5 2.5H12.5C13.3 2.5 14 3.2 14 4V9C14 9.8 13.3 10.5 12.5 10.5H7L4 13.5V10.5H3.5C2.7 10.5 2 9.8 2 9V4C2 3.2 2.7 2.5 3.5 2.5Z" />
  </S>
)

export const IcPitchMetric = (p: P) => (
  <S {...p}>
    <path d="M2.5 13.5H13.5" />
    <path d="M4 10.5L7 7.5L9 9.5L13 5" />
    <path d="M10.5 5H13V7.5" />
  </S>
)

export const IcPitchTerrain = (p: P) => (
  <S {...p}>
    <path d="M1.5 13L6 6L8.5 9.5L10.5 7L14.5 13H1.5Z" />
  </S>
)

export const IcPitchMarkers = (p: P) => (
  <S {...p}>
    <path d="M8 14C8 14 12.5 9.8 12.5 6.5C12.5 4 10.5 2 8 2C5.5 2 3.5 4 3.5 6.5C3.5 9.8 8 14 8 14Z" />
    <circle cx="8" cy="6.5" r="1.6" />
  </S>
)

export const IcPitchFront = (p: P) => (
  <S {...p}>
    <rect x="5.5" y="5.5" width="8" height="8" rx="1" fill="currentColor" fillOpacity=".25" />
    <path d="M2.5 10.5V3.5C2.5 2.9 2.9 2.5 3.5 2.5H10.5" />
  </S>
)

export const IcPitchBack = (p: P) => (
  <S {...p}>
    <rect x="2.5" y="2.5" width="8" height="8" rx="1" fill="currentColor" fillOpacity=".25" />
    <path d="M13.5 5.5V12.5C13.5 13.1 13.1 13.5 12.5 13.5H5.5" />
  </S>
)

/**
 * Seven glyphs of the Document sheet (`lattice-glyphs/document`, generated from
 * the Figma icon sheet), path for path. That module is in the first load, so
 * importing them from it would carry every glyph the bar uses into the first
 * load; drawn here, they load with Pitch.
 */
export const IcPitchHeading = (p: P) => (
  <G {...p}>
    <path d="M2.66667 3.33333V8M2.66667 8V12.6667M2.66667 8H9.33333M9.33333 3.33333V8M9.33333 8V12.6667" />
    <path d="M12.6667 4.66667H13.6667M13.6667 4.66667H14.6667M13.6667 4.66667V11.3333" />
  </G>
)

export const IcPitchParagraph = (p: P) => (
  <G {...p}>
    <path d="M10.6667 2.66667H8M8 2.66667H6C5.11594 2.66667 4.2681 3.01786 3.64298 3.64298C3.01786 4.2681 2.66667 5.11594 2.66667 6C2.66667 6.88406 3.01786 7.7319 3.64298 8.35702C4.2681 8.98214 5.11594 9.33333 6 9.33333H8M8 2.66667V9.33333M8 9.33333V14M8 14H5.33333M8 14H11.3333M11.3333 2.66667V14M11.3333 14H13.3333" />
  </G>
)

export const IcPitchQuote = (p: P) => (
  <G {...p}>
    <path d="M6.66667 9.33333V5.33333H2.66667V9.33333H6.66667ZM6.66667 9.33333C6.66667 12 4.66667 13.3333 3.33333 13.3333M13.3333 9.33333V5.33333H9.33333V9.33333H13.3333ZM13.3333 9.33333C13.3333 12 11.3333 13.3333 10 13.3333" />
  </G>
)

export const IcPitchEllipse = (p: P) => (
  <G {...p}>
    <path d="M14 8C14 10.5773 11.3137 12.6667 8 12.6667C4.68629 12.6667 2 10.5773 2 8C2 5.42267 4.68629 3.33333 8 3.33333C11.3137 3.33333 14 5.42267 14 8Z" />
  </G>
)

export const IcPitchLine = (p: P) => (
  <G {...p}>
    <path d="M2 13.3333L14 2.66667" />
    <path d="M2 14.2667C2.51547 14.2667 2.93333 13.8488 2.93333 13.3333C2.93333 12.8179 2.51547 12.4 2 12.4C1.48453 12.4 1.06667 12.8179 1.06667 13.3333C1.06667 13.8488 1.48453 14.2667 2 14.2667Z" fill="currentColor" stroke="none" />
    <path d="M14 3.6C14.5155 3.6 14.9333 3.18213 14.9333 2.66667C14.9333 2.1512 14.5155 1.73333 14 1.73333C13.4845 1.73333 13.0667 2.1512 13.0667 2.66667C13.0667 3.18213 13.4845 3.6 14 3.6Z" fill="currentColor" stroke="none" />
  </G>
)

export const IcPitchRectangle = (p: P) => (
  <G {...p}>
    <path d="M2.33333 3.33333H13.6667C13.8508 3.33333 14 3.48257 14 3.66667V12.3333C14 12.5174 13.8508 12.6667 13.6667 12.6667H2.33333C2.14924 12.6667 2 12.5174 2 12.3333V3.66667C2 3.48257 2.14924 3.33333 2.33333 3.33333Z" />
  </G>
)

export const IcPitchTable = (p: P) => (
  <G {...p}>
    <path d="M14 7.33333V5.33333M14 5.33333V2H6M14 5.33333H10M6 2H2V5.33333M6 2V5.33333M2 5.33333V9.33333M2 5.33333H6M2 9.33333V13.3333H6M2 9.33333H6M6 13.3333H7.33333M6 13.3333V9.33333M6 5.33333H10M6 5.33333V9.33333M10 5.33333V7.33333M6 9.33333H7.33333" />
    <path d="M12 9.33333V12M12 12V14.6667M12 12H9.33333M12 12H14.6667" />
  </G>
)

/* fitting to the slide and cropping (after 43): the slide is the outer frame, the object the filled one */

export const IcPitchFitFill = (p: P) => (
  <S {...p}>
    <rect x="2" y="3.5" width="12" height="9" rx="1" />
    <path d="M5 6.5V5.5H6M11 6.5V5.5H10M5 9.5V10.5H6M11 9.5V10.5H10" />
  </S>
)

export const IcPitchFitContain = (p: P) => (
  <S {...p}>
    <rect x="2" y="3.5" width="12" height="9" rx="1" />
    <rect x="5.5" y="5.5" width="5" height="5" rx=".5" />
  </S>
)

export const IcPitchFitWidth = (p: P) => (
  <S {...p}>
    <path d="M2 4V12M14 4V12" />
    <path d="M4 8H12M5.5 6.5L4 8L5.5 9.5M10.5 6.5L12 8L10.5 9.5" />
  </S>
)

export const IcPitchFitHeight = (p: P) => (
  <S {...p}>
    <path d="M4 2H12M4 14H12" />
    <path d="M8 4V12M6.5 5.5L8 4L9.5 5.5M6.5 10.5L8 12L9.5 10.5" />
  </S>
)

export const IcPitchCrop = (p: P) => (
  <S {...p}>
    <path d="M4.5 1.5V11.5H14.5" />
    <path d="M1.5 4.5H11.5V14.5" />
  </S>
)

/** the timeline's pause, beside the sheet's play */
export const IcPitchPause = (p: P) => (
  <S {...p}>
    <path d="M5.5 3.5V12.5M10.5 3.5V12.5" strokeWidth={2} />
  </S>
)

/** two boxes made the same width, for Arrange's match size */
export const IcPitchMatchWidth = (p: P) => (
  <S {...p}>
    <path d="M3 3H13V6.5H3ZM3 9.5H13V13H3Z" />
  </S>
)

/** two boxes made the same height */
export const IcPitchMatchHeight = (p: P) => (
  <S {...p}>
    <path d="M3 3H6.5V13H3ZM9.5 3H13V13H9.5Z" />
  </S>
)
