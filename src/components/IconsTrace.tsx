import type { ReactNode, SVGProps } from 'react'
import { ALIGN_INK_SCALE, SFill } from './Icons'

/**
 * Drawings only the vector environment uses (26.2 onwards).
 *
 * Separate from `Icons.tsx` for the bundle's sake, not for style's: that file
 * is in the first load, and an icon only Trace draws belongs in Trace's chunk.
 * The frame is the same — a 24-unit box, a 1.8 stroke in `currentColor`, round
 * caps — so these sit beside the shared set without looking borrowed. Creative
 * code reaches them through the icon registry (`modes/trace/icons.ts`), never
 * by import, which is the rule `noInlineSvg.test.ts` holds creative code to.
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

/** Direct Selection: the Selection arrow, hollow, over an anchor. */
export const IcDirectSelect = (p: P) => (
  <S {...p}>
    <path d="m4 3 6 15 2.2-6.4L18.6 9.4z" />
    <rect x="15.5" y="15.5" width="5" height="5" rx="0.6" />
  </S>
)

/** Lasso: a loose loop with its tail. */
export const IcLasso = (p: P) => (
  <S {...p}>
    <path d="M7.5 15.6C4.6 14.5 3 12.6 3 10.4 3 6.8 7 4 12 4s9 2.8 9 6.4-4 6.4-9 6.4c-1 0-2-.1-2.9-.3" />
    <path d="M9.1 16.5c.3 1.6-.4 2.8-2 3.5M7.5 15.6a1.6 1.6 0 1 0 1.6.9" />
  </S>
)

/** Flip horizontally: two halves either side of a vertical axis. */
export const IcFlipH = (p: P) => (
  <S {...p}>
    <path d="M12 3v18" strokeDasharray="2 2.5" />
    <path d="M9 6 3 18h6zM15 6l6 12h-6z" />
  </S>
)

/** Flip vertically. */
export const IcFlipV = (p: P) => (
  <S {...p}>
    <path d="M3 12h18" strokeDasharray="2 2.5" />
    <path d="M6 9 18 3v6zM6 15l12 6v-6z" />
  </S>
)

/** Transform again: a square and its repeat. */
export const IcRepeatTransform = (p: P) => (
  <S {...p}>
    <rect x="3" y="3" width="10" height="10" rx="1" />
    <rect x="11" y="11" width="10" height="10" rx="1" strokeDasharray="2.2 2" />
  </S>
)

/** The reference point: a crosshair in a circle. */
export const IcReferencePoint = (p: P) => (
  <S {...p}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v5M12 17v5M2 12h5M17 12h5" />
  </S>
)

/** Pen: a nib, point down-left. */
export const IcPen = (p: P) => (
  <S {...p}>
    <path d="M4 20l2.5-8.5L14 4l6 6-7.5 7.5z" />
    <path d="M4 20l6-6" />
    <circle cx="10.5" cy="13.5" r="1.2" />
  </S>
)

/** Curvature pen: the nib over a curve. */
export const IcCurvaturePen = (p: P) => (
  <S {...p}>
    <path d="M4 20l2.5-8.5L14 4l6 6-7.5 7.5z" />
    <path d="M4 20l6-6" />
    <path d="M14 21c2.5-4 5-4 7.5 0" />
  </S>
)

/** Pencil: a sharpened pencil. */
export const IcPencil = (p: P) => (
  <S {...p}>
    <path d="M4 20l1.5-5.5L16 4l4 4L9.5 18.5z" />
    <path d="M14 6l4 4M5.5 14.5l4 4" />
  </S>
)

/** Scissors. */
export const IcScissors = (p: P) => (
  <S {...p}>
    <circle cx="6" cy="6" r="2.5" />
    <circle cx="6" cy="18" r="2.5" />
    <path d="M8 7.5 20 17M8 16.5 20 7" />
  </S>
)

/** Knife: a blade and its handle. */
export const IcKnife = (p: P) => (
  <S {...p}>
    <path d="M3 21l7-7 3 3-7 7z" />
    <path d="M10 14 19 4l2 2-8 11" />
  </S>
)

/** Rectangle, with one corner rounded: the shape is live. */
export const IcRect = (p: P) => (
  <S {...p}>
    <path d="M4 5h11a5 5 0 0 1 5 5v9H4z" />
  </S>
)

export const IcEllipse = (p: P) => (
  <S {...p}>
    <ellipse cx="12" cy="12" rx="8.5" ry="6.5" />
  </S>
)

export const IcPolygon = (p: P) => (
  <S {...p}>
    <path d="M12 3l8 5v8l-8 5-8-5V8z" />
  </S>
)

export const IcStar = (p: P) => (
  <S {...p}>
    <path d="M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7z" />
  </S>
)

export const IcLine = (p: P) => (
  <S {...p}>
    <path d="M4 20 20 4" />
  </S>
)

export const IcSpiral = (p: P) => (
  <S {...p}>
    <path d="M12 12a1.5 1.5 0 1 1 1.5 1.5A3 3 0 1 1 16.5 10.5a4.5 4.5 0 1 1-6 6.5A6 6 0 1 1 20 12" />
  </S>
)

/** Shape Builder: two overlapping shapes and a plus. */
/** The Gradient tool: a ramp from full to empty, and its axis (26.5). */
export const IcGradientTool = (p: P) => (
  <S {...p}>
    <rect x="3" y="5" width="18" height="14" rx="2" />
    <path d="M7 5v14M11 5v14M15 5v14" strokeOpacity="0.55" />
    <path d="M5 17l14-10" />
    <circle cx="5" cy="17" r="1.6" />
    <rect x="17.4" y="5.4" width="3.2" height="3.2" />
  </S>
)

/** Type on a Path (26.8): a T riding a curve. */
export const IcTypeOnPath = (p: P) => (
  <S {...p}>
    <path d="M3 19c5-7 13-7 18 0" strokeOpacity="0.55" />
    <path d="M8 5h8M12 5v9" />
  </S>
)

/** The Artboard tool (26.10): a page with its corner marks. */
export const IcArtboard = (p: P) => (
  <S {...p}>
    <rect x="6" y="6" width="12" height="12" />
    <path d="M6 2v2M2 6h2M18 2v2M22 6h-2M6 22v-2M2 18h2M18 22v-2M22 18h-2" />
  </S>
)

/** Colour and print (26.11): a registration mark, the sign a separation carries. */
export const IcRegistration = (p: P) => (
  <S {...p}>
    <circle cx="12" cy="12" r="6" />
    <path d="M12 2v20M2 12h20" />
  </S>
)

/** Construction (26.17): a circle in its square, and the diagonal that places it — a construction board's three marks. */
export const IcConstruction = (p: P) => (
  <S {...p}>
    <rect x="4" y="4" width="16" height="16" />
    <circle cx="12" cy="12" r="8" />
    <path d="M4 20L20 4" />
  </S>
)

/** Geometrize (26.21): a side and an arc that meet on the nodes of a grid. */
export const IcGeometrize = (p: P) => (
  <S {...p}>
    <path d="M4 4h16v16H4zM12 4v16M4 12h16" opacity=".45" />
    <path d="M4 20V12a8 8 0 0 1 8-8h8" />
    <rect x="2.6" y="10.6" width="2.8" height="2.8" />
    <rect x="10.6" y="2.6" width="2.8" height="2.8" />
  </S>
)

/** Create Outlines (26.8): a letter as an outline with anchors. */
export const IcCreateOutlines = (p: P) => (
  <S {...p}>
    <path d="M6 20L11 4h2l5 16M8.2 14h7.6" />
    <rect x="4.6" y="18.6" width="2.8" height="2.8" />
    <rect x="16.6" y="18.6" width="2.8" height="2.8" />
  </S>
)

/** A symbol (26.9): four diamonds, the mark a reusable component has in every editor. */
export const IcSymbol = (p: P) => (
  <S {...p}>
    <path d="M12 2.8l3.2 3.2L12 9.2 8.8 6zM12 14.8l3.2 3.2-3.2 3.2-3.2-3.2zM6 8.8L9.2 12 6 15.2 2.8 12zM18 8.8l3.2 3.2-3.2 3.2-3.2-3.2z" />
  </S>
)

/** An instance of a symbol (26.9): one diamond, within another. */
export const IcInstance = (p: P) => (
  <S {...p}>
    <path d="M12 3l9 9-9 9-9-9z" />
    <path d="M12 8.5l3.5 3.5-3.5 3.5-3.5-3.5z" />
  </S>
)

/** Fill and stroke, one over the other (26.5). */
export const IcFillStroke = (p: P) => (
  <S {...p}>
    <rect x="3" y="3" width="12" height="12" rx="1.5" fill="currentColor" fillOpacity="0.35" />
    <rect x="9" y="9" width="12" height="12" rx="1.5" />
    <rect x="12" y="12" width="6" height="6" />
  </S>
)

/** Swap fill and stroke (26.5). */
export const IcSwapPaint = (p: P) => (
  <S {...p}>
    <path d="M6 9V6a2 2 0 0 1 2-2h8" />
    <path d="M13 1l3 3-3 3" />
    <path d="M18 15v3a2 2 0 0 1-2 2H8" />
    <path d="M11 23l-3-3 3-3" />
  </S>
)

/** A pattern tile (26.5). */
export const IcPattern = (p: P) => (
  <S {...p}>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="8" cy="8" r="2" />
    <circle cx="16" cy="8" r="2" />
    <circle cx="8" cy="16" r="2" />
    <circle cx="16" cy="16" r="2" />
  </S>
)

export const IcShapeBuilder = (p: P) => (
  <S {...p}>
    <circle cx="9" cy="10" r="5.5" />
    <rect x="9" y="10" width="10" height="9" rx="1" />
    <path d="M4 20h4M6 18v4" />
  </S>
)

/* ---------------- the Align panel (36.21) ----------------
 *
 * Distribution by edges and centres, centring on both axes, and what an
 * alignment is made to: drawn in `Icons.tsx`'s filled family (`SFill`, at
 * its ink scale) beside the alignment marks there, kept here because only
 * Trace draws them.
 */

/** Centre on both axes (36.21): one object, both centre lines through it. */
export const IcObjectAlignCenterBoth = (p: P) => (
  <SFill inkScale={ALIGN_INK_SCALE} {...p}>
    <rect x="7" y="7" width="10" height="10" rx="1.5" />
    <rect x="1.25" y="11.25" width="4.5" height="1.5" rx="0.75" />
    <rect x="18.25" y="11.25" width="4.5" height="1.5" rx="0.75" />
    <rect x="11.25" y="1.25" width="1.5" height="4.5" rx="0.75" />
    <rect x="11.25" y="18.25" width="1.5" height="4.5" rx="0.75" />
  </SFill>
)

/** Distribute by top edges (36.21). */
export const IcObjectDistributeTop = (p: P) => (
  <SFill inkScale={ALIGN_INK_SCALE} {...p}>
    <rect x="1.25" y="2.5" width="21.5" height="1.5" rx="0.75" />
    <rect x="5" y="4.5" width="14" height="5" rx="1.25" />
    <rect x="1.25" y="12.5" width="21.5" height="1.5" rx="0.75" />
    <rect x="7" y="14.5" width="10" height="6.5" rx="1.25" />
  </SFill>
)

/** Distribute by vertical centres (36.21). */
export const IcObjectDistributeVCenter = (p: P) => (
  <SFill inkScale={ALIGN_INK_SCALE} {...p}>
    <rect x="5" y="4" width="14" height="6" rx="1.25" />
    <rect x="7" y="14" width="10" height="6" rx="1.25" />
    <rect x="1.25" y="6.25" width="3.0" height="1.5" rx="0.75" />
    <rect x="19.75" y="6.25" width="3.0" height="1.5" rx="0.75" />
    <rect x="1.25" y="16.25" width="5.0" height="1.5" rx="0.75" />
    <rect x="17.75" y="16.25" width="5.0" height="1.5" rx="0.75" />
  </SFill>
)

/** Distribute by bottom edges (36.21). */
export const IcObjectDistributeBottom = (p: P) => (
  <SFill inkScale={ALIGN_INK_SCALE} {...p}>
    <rect x="5" y="3" width="14" height="6" rx="1.25" />
    <rect x="1.25" y="9.5" width="21.5" height="1.5" rx="0.75" />
    <rect x="7" y="12.5" width="10" height="7" rx="1.25" />
    <rect x="1.25" y="20.0" width="21.5" height="1.5" rx="0.75" />
  </SFill>
)

/** Distribute by left edges (36.21). */
export const IcObjectDistributeLeft = (p: P) => (
  <SFill inkScale={ALIGN_INK_SCALE} {...p}>
    <rect x="2.5" y="1.25" width="1.5" height="21.5" rx="0.75" />
    <rect x="4.5" y="5" width="5" height="14" rx="1.25" />
    <rect x="12.5" y="1.25" width="1.5" height="21.5" rx="0.75" />
    <rect x="14.5" y="7" width="6.5" height="10" rx="1.25" />
  </SFill>
)

/** Distribute by horizontal centres (36.21). */
export const IcObjectDistributeHCenter = (p: P) => (
  <SFill inkScale={ALIGN_INK_SCALE} {...p}>
    <rect x="4" y="5" width="6" height="14" rx="1.25" />
    <rect x="14" y="7" width="6" height="10" rx="1.25" />
    <rect x="6.25" y="1.25" width="1.5" height="3.0" rx="0.75" />
    <rect x="6.25" y="19.75" width="1.5" height="3.0" rx="0.75" />
    <rect x="16.25" y="1.25" width="1.5" height="5.0" rx="0.75" />
    <rect x="16.25" y="17.75" width="1.5" height="5.0" rx="0.75" />
  </SFill>
)

/** Distribute by right edges (36.21). */
export const IcObjectDistributeRight = (p: P) => (
  <SFill inkScale={ALIGN_INK_SCALE} {...p}>
    <rect x="3" y="5" width="6" height="14" rx="1.25" />
    <rect x="9.5" y="1.25" width="1.5" height="21.5" rx="0.75" />
    <rect x="12.5" y="7" width="7" height="10" rx="1.25" />
    <rect x="20.0" y="1.25" width="1.5" height="21.5" rx="0.75" />
  </SFill>
)

/** Align to the selection (36.21): its frame, with the handles at its corners. */
export const IcAlignToSelection = (p: P) => (
  <SFill inkScale={ALIGN_INK_SCALE} {...p}>
    <rect x="4" y="4" width="2.5" height="1.5" rx="0.4" />
    <rect x="8.0" y="4" width="2.5" height="1.5" rx="0.4" />
    <rect x="12.0" y="4" width="2.5" height="1.5" rx="0.4" />
    <rect x="16.0" y="4" width="2.5" height="1.5" rx="0.4" />
    <rect x="4" y="18.5" width="2.5" height="1.5" rx="0.4" />
    <rect x="8.0" y="18.5" width="2.5" height="1.5" rx="0.4" />
    <rect x="12.0" y="18.5" width="2.5" height="1.5" rx="0.4" />
    <rect x="16.0" y="18.5" width="2.5" height="1.5" rx="0.4" />
    <rect x="4" y="4" width="1.5" height="2.5" rx="0.4" />
    <rect x="4" y="8.0" width="1.5" height="2.5" rx="0.4" />
    <rect x="4" y="12.0" width="1.5" height="2.5" rx="0.4" />
    <rect x="4" y="16.0" width="1.5" height="2.5" rx="0.4" />
    <rect x="18.5" y="4" width="1.5" height="2.5" rx="0.4" />
    <rect x="18.5" y="8.0" width="1.5" height="2.5" rx="0.4" />
    <rect x="18.5" y="12.0" width="1.5" height="2.5" rx="0.4" />
    <rect x="18.5" y="16.0" width="1.5" height="2.5" rx="0.4" />
    <rect x="2.5" y="2.5" width="4" height="4" rx="0.75" />
    <rect x="17.5" y="2.5" width="4" height="4" rx="0.75" />
    <rect x="2.5" y="17.5" width="4" height="4" rx="0.75" />
    <rect x="17.5" y="17.5" width="4" height="4" rx="0.75" />
  </SFill>
)

/** Align to a key object (36.21): the selection, one object in it drawn heavier. */
export const IcAlignToKey = (p: P) => (
  <SFill inkScale={ALIGN_INK_SCALE} {...p}>
    <rect x="3" y="3" width="2.5" height="1.5" rx="0.4" />
    <rect x="7.0" y="3" width="2.5" height="1.5" rx="0.4" />
    <rect x="11.0" y="3" width="2.5" height="1.5" rx="0.4" />
    <rect x="15.0" y="3" width="2.5" height="1.5" rx="0.4" />
    <rect x="19.0" y="3" width="2.0" height="1.5" rx="0.4" />
    <rect x="3" y="19.5" width="2.5" height="1.5" rx="0.4" />
    <rect x="7.0" y="19.5" width="2.5" height="1.5" rx="0.4" />
    <rect x="11.0" y="19.5" width="2.5" height="1.5" rx="0.4" />
    <rect x="15.0" y="19.5" width="2.5" height="1.5" rx="0.4" />
    <rect x="19.0" y="19.5" width="2.0" height="1.5" rx="0.4" />
    <rect x="3" y="3" width="1.5" height="2.5" rx="0.4" />
    <rect x="3" y="7.0" width="1.5" height="2.5" rx="0.4" />
    <rect x="3" y="11.0" width="1.5" height="2.5" rx="0.4" />
    <rect x="3" y="15.0" width="1.5" height="2.5" rx="0.4" />
    <rect x="3" y="19.0" width="1.5" height="2.0" rx="0.4" />
    <rect x="19.5" y="3" width="1.5" height="2.5" rx="0.4" />
    <rect x="19.5" y="7.0" width="1.5" height="2.5" rx="0.4" />
    <rect x="19.5" y="11.0" width="1.5" height="2.5" rx="0.4" />
    <rect x="19.5" y="15.0" width="1.5" height="2.5" rx="0.4" />
    <rect x="19.5" y="19.0" width="1.5" height="2.0" rx="0.4" />
    <path fillRule="evenodd" clipRule="evenodd" d="M8 7.5h8a.5.5 0 0 1 .5.5v8a.5.5 0 0 1-.5.5H8a.5.5 0 0 1-.5-.5V8a.5.5 0 0 1 .5-.5Zm1.5 2v5h5v-5Z" />
  </SFill>
)

/** Align to the artboard (36.21): a page, its corner marked as an artboard is. */
export const IcAlignToArtboard = (p: P) => (
  <SFill inkScale={ALIGN_INK_SCALE} {...p}>
    <path fillRule="evenodd" clipRule="evenodd" d="M7 6h13a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm.5 1.5v12h12v-12Z" />
    <rect x="1.25" y="2.5" width="3.5" height="1.5" rx="0.75" />
    <rect x="2.5" y="1.25" width="1.5" height="3.5" rx="0.75" />
    <rect x="6" y="2.5" width="3" height="1.5" rx="0.75" />
    <rect x="2.5" y="6" width="1.5" height="3" rx="0.75" />
  </SFill>
)


/** Add Anchor Point: the Pen's nib with a plus. */
export const IcAddAnchor = (p: P) => (
  <S {...p}>
    <path d="M4 20l2.5-8.5L14 4l6 6-7.5 7.5z" />
    <path d="M4 20l6-6" />
    <path d="M18.5 15v6M15.5 18h6" />
  </S>
)

/** Delete Anchor Point: the Pen's nib with a minus. */
export const IcDeleteAnchor = (p: P) => (
  <S {...p}>
    <path d="M4 20l2.5-8.5L14 4l6 6-7.5 7.5z" />
    <path d="M4 20l6-6" />
    <path d="M15.5 18h6" />
  </S>
)

/** Anchor Point: the caret that converts, over an anchor. */
export const IcAnchorPoint = (p: P) => (
  <S {...p}>
    <path d="M4 19l8-14 8 14" />
    <rect x="10" y="3" width="4" height="4" rx="0.5" />
  </S>
)

/** Image Trace: a photograph's corner turning into a path with its anchors. */
export const IcImageTrace = (p: P) => (
  <S {...p}>
    <path d="M3 5h9v9H3z" />
    <path d="M3 12l3-3 3 3" />
    <path d="M12 20c2-6 5-9 9-9" />
    <rect x="10.5" y="18.5" width="3" height="3" rx="0.5" />
    <rect x="19.5" y="9.5" width="3" height="3" rx="0.5" />
  </S>
)

