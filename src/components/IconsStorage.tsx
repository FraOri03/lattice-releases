import type { ReactNode, SVGProps } from 'react'

/**
 * Drawings only the Remote storage workspace uses (39.2): the owner's *Lattice
 * Function Icons* glyphs its frames place — the panels' add, close, chevron
 * and selected marks, and the AI/storage family (model weights, transfers,
 * usage, clearing a cache, an output, the connections).
 *
 * Out of `Icons.tsx` for the bundle's sake, as `IconsTrace.tsx` is: that file
 * is in the first load, and this workspace is a lazy chunk. The frame is the
 * shared set's — a 24-unit box, a 1.8 stroke in `currentColor`, round caps —
 * because the glyphs were drawn on it: the frame's exports at 14 and 16 px
 * scale back to whole units of the 24 grid, and those are the paths below.
 * Where a frame placed an icon `Icons.tsx` already draws (the shield, the
 * cloud, the folder…), the workspace uses that one.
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
    aria-hidden
    {...rest}
  >
    {children}
  </svg>
)

/** Panels / add. */
export const IcGlyphAdd = (p: P) => (
  <S {...p}>
    <path d="M12 3V12M12 12V21M12 12H3M12 12H21" />
  </S>
)

/** Panels / panel-close: cancel, close. */
export const IcGlyphClose = (p: P) => (
  <S {...p}>
    <path d="M5 5L12 12M12 12L19 19M12 12L19 5M12 12L5 19" />
  </S>
)

/** Common / chevron-right: a row that opens something. */
export const IcGlyphChevronRight = (p: P) => (
  <S {...p}>
    <path d="M9 5L16 12L9 19" />
  </S>
)

/** The navigation's selected mark. */
export const IcGlyphSelected = (p: P) => (
  <S {...p}>
    <path d="M4 12L9 17L20 6" />
  </S>
)

/** AI / model-weights: the W module of a model's weights. */
export const IcModelWeights = (p: P) => (
  <S {...p}>
    <path d="M6 4H18C19.1 4 20 4.9 20 6V18C20 19.1 19.1 20 18 20H6C4.9 20 4 19.1 4 18V6C4 4.9 4.9 4 6 4Z" />
    <path d="M7 8L9 16L12 11L15 16L17 8M8 1V4M16 1V4M1 8H4M1 16H4M8 20V23M16 20V23M20 8H23M20 16H23" />
  </S>
)

/** Storage / transfers: in and out, between two rails. */
export const IcStorageTransfers = (p: P) => (
  <S {...p}>
    <path d="M3 4H21M3 20H21M4 8H19M16 11L19 8L16 5M20 16H5M8 19L5 16L8 13" />
  </S>
)

/** Storage / usage: a store, and the time it is kept. */
export const IcStorageUsage = (p: P) => (
  <S {...p}>
    <path d="M21 10V6M21 6C21 2 3 2 3 6M21 6C21 10 3 10 3 6M3 6V12M3 12V18C3 21 9 22 13 21M3 12C3 14 7 15 11 15" />
    <path d="M22 18C22 20.21 20.21 22 18 22C15.79 22 14 20.21 14 18C14 15.79 15.79 14 18 14C20.21 14 22 15.79 22 18Z" />
    <path d="M18 14V18H22" />
  </S>
)

/** Storage / clear-cache: an eraser on the cache, not a deletion of the content. */
export const IcStorageClearCache = (p: P) => (
  <S {...p}>
    <path d="M21 10V6M21 6C21 2 3 2 3 6M21 6C21 10 3 10 3 6M3 6V12M3 12V18C3 21 9 22 13 21M3 12C3 14 7 15 11 15" />
    <path d="M19 22L23 18L18 13L13 18L16 22M19 22H16M19 22H23M16 22H13" />
  </S>
)

/** Storage / output: what a job filed, on its way out of the store. */
export const IcStorageOutput = (p: P) => (
  <S {...p}>
    <path d="M21 10V6M21 6C21 2 3 2 3 6M21 6C21 10 3 10 3 6M3 6V12M3 12V18C3 21 9 22 13 21M3 12C3 14 7 15 11 15" />
    <path d="M13 18H22M18 22L22 18L18 14" />
  </S>
)

/** Storage / connections: the storage's connectors and their wiring. */
export const IcStorageConnections = (p: P) => (
  <S {...p}>
    <path d="M3 3V8M3 8H2M3 8H8M8 3V8M8 8H9V12L6 15V21H16V16L13 13V9H22V13L19 16" />
  </S>
)
