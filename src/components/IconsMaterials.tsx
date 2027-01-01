import type { ReactNode, SVGProps } from 'react'

/**
 * The material node editor's drawings (28.16.13), from the Figma "Forge —
 * Materiali" library: the eight family icons ("Lattice/Materiali/Icona/…"),
 * the typed port ("Lattice/Materiali/Porta/…", one drawing, its colour the
 * kind's), and the canvas's own glyphs. Geometry as the frames draw it, in
 * their own boxes (18 for a family, 14 for a port and the card's dots, 16 for
 * the rest); `currentColor` throughout, so the kind or family colours them.
 *
 * Reached from creative code only through the icon registry
 * (`studio3d/icons.tsx`), the rule `noInlineSvg.test.ts` holds it to, and
 * shipped in the 3D Studio's lazy chunk.
 */

type P = SVGProps<SVGSVGElement> & { size?: number }

const Glyph = ({ size, box, strokeWidth, children, ...rest }: P & { box: number; strokeWidth: number | string; children?: ReactNode }) => (
  <svg
    width={size ?? box}
    height={size ?? box}
    viewBox={`0 0 ${box} ${box}`}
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

const Family = ({ d, ...p }: P & { d: string }) => (
  <Glyph box={18} strokeWidth={1.45} {...p}>
    <path d={d} />
  </Glyph>
)

/* ---------------- the eight families ---------------- */

export const IcMatInput = (p: P) => <Family {...p} d="M4 8H13M9 12L13 8L9 4M16 3V13" />
export const IcMatTexture = (p: P) => <Family {...p} d="M3 12L7 8L10 11L12 9L15 12M11.5 6.5H11.51M2.5 4H15.5V14H2.5V4Z" />
export const IcMatVector = (p: P) => <Family {...p} d="M14 14H4V4M4 14L13 5M13 9V5H9" />
export const IcMatColor = (p: P) => (
  <Family
    {...p}
    d="M9 2.5C11.9 6.2 14.1 8.7 14.1 11.6C14.1 12.9526 13.5627 14.2498 12.6062 15.2062C11.6498 16.1627 10.3526 16.7 9 16.7C7.6474 16.7 6.35019 16.1627 5.39376 15.2062C4.43732 14.2498 3.9 12.9526 3.9 11.6C3.9 8.7 6.1 6.2 9 2.5Z"
  />
)
export const IcMatMath = (p: P) => <Family {...p} d="M3 6H8M5.5 3.5V8.5M10 12H15M10.5 4L14.5 8M14.5 4L10.5 8M3 12H8M3 14.5H8" />
export const IcMatShader = (p: P) => <Family {...p} d="M2.5 5.8V12.2L9 15.5L15.5 12.2V5.8L9 2.5L2.5 5.8ZM15.5 5.8L9 9M9 15.5V9M2.5 5.8L9 9" />
export const IcMatRelief = (p: P) => <Family {...p} d="M2 12L6 6L9 10L12 3L16 12M2 15H16" />
export const IcMatGroups = (p: P) => <Family {...p} d="M3 6H8L9.5 8H15M3 6V14H15V8M3 6V4H8L10 6H15V8" />

/* ---------------- the port ---------------- */

/** A typed port: a ring on the canvas's ground with the kind's dot inside. */
export const IcMatPort = ({ size, ...rest }: P) => (
  <svg width={size ?? 14} height={size ?? 14} viewBox="0 0 14 14" fill="none" {...rest}>
    <circle cx="7" cy="7" r="5.3" fill="var(--bg)" stroke="currentColor" strokeWidth={1.4} />
    <circle cx="7" cy="7" r="2" fill="currentColor" />
  </svg>
)

/* ---------------- the card's and the canvas's glyphs ---------------- */

export const IcMatDots = (p: P) => (
  <Glyph box={14} strokeWidth={1.12778} {...p}>
    <path d="M3.11111 7H3.11889M7 7H7.00778M10.8889 7H10.8967" />
  </Glyph>
)

export const IcMatAdd = (p: P) => (
  <Glyph box={14} strokeWidth={1.12778} {...p}>
    <path d="M7 2.72222V11.2778M2.72222 7H11.2778" />
  </Glyph>
)

const Ui = ({ d, ...p }: P & { d: string }) => (
  <Glyph box={16} strokeWidth={1.28889} {...p}>
    <path d={d} />
  </Glyph>
)

export const IcMatBack = (p: P) => <Ui {...p} d="M12.8889 8H3.11111M6.66667 11.5556L3.11111 8L6.66667 4.44444" />
export const IcMatPlus = (p: P) => <Ui {...p} d="M8 3.11111V12.8889M3.11111 8H12.8889" />
export const IcMatMinus = (p: P) => <Ui {...p} d="M3.11111 8H12.8889" />
export const IcMatClose = (p: P) => <Ui {...p} d="M4.44444 4.44444L11.5556 11.5556M11.5556 4.44444L4.44444 11.5556" />
export const IcMatCheck = (p: P) => <Ui {...p} d="M3.55556 8.44444L6.4 11.1111L12.4444 4.88889" />
export const IcMatFit = (p: P) => (
  <Ui {...p} d="M5.33333 2.66667H2.66667V5.33333M10.6667 2.66667H13.3333V5.33333M13.3333 10.6667V13.3333H10.6667M5.33333 13.3333H2.66667V10.6667M6.22222 8H9.77778M8 6.22222V9.77778" />
)
export const IcMatGraph = (p: P) => (
  <Ui {...p} d="M2.66667 2.66667H7.11111V7.11111H2.66667V2.66667ZM8.88889 2.66667H13.3333V7.11111H8.88889V2.66667ZM2.66667 8.88889H7.11111V13.3333H2.66667V8.88889ZM8.88889 8.88889H13.3333V13.3333H8.88889V8.88889Z" />
)
export const IcMatPreview = (p: P) => (
  <Ui
    {...p}
    d="M2.22222 8C2.22222 8 4 4.44444 8 4.44444C12 4.44444 13.7778 8 13.7778 8C13.7778 8 12 11.5556 8 11.5556C4 11.5556 2.22222 8 2.22222 8ZM8 6.22222C7.5285 6.22222 7.07632 6.40952 6.74292 6.74292C6.40952 7.07632 6.22222 7.5285 6.22222 8C6.22222 8.4715 6.40952 8.92368 6.74292 9.25708C7.07632 9.59048 7.5285 9.77778 8 9.77778C8.4715 9.77778 8.92368 9.59048 9.25708 9.25708C9.59048 8.92368 9.77778 8.4715 9.77778 8C9.77778 7.5285 9.59048 7.07632 9.25708 6.74292C8.92368 6.40952 8.4715 6.22222 8 6.22222Z"
  />
)
export const IcMatSearch = (p: P) => (
  <Ui
    {...p}
    d="M9.95556 10.0444L13.0667 13.1556M6.93333 2.93333C5.87247 2.93333 4.85505 3.35476 4.10491 4.10491C3.35476 4.85505 2.93333 5.87247 2.93333 6.93333C2.93333 7.9942 3.35476 9.01161 4.10491 9.76176C4.85505 10.5119 5.87247 10.9333 6.93333 10.9333C7.9942 10.9333 9.01161 10.5119 9.76176 9.76176C10.5119 9.01161 10.9333 7.9942 10.9333 6.93333C10.9333 5.87247 10.5119 4.85505 9.76176 4.10491C9.01161 3.35476 7.9942 2.93333 6.93333 2.93333Z"
  />
)
export const IcMatLink = (p: P) => (
  <Ui
    {...p}
    d="M6.22222 9.77778L9.77778 6.22222M5.33333 10.6667L4.62222 11.3778C4.16167 11.7558 3.57699 11.9489 2.9819 11.9197C2.38681 11.8905 1.82387 11.6409 1.40257 11.2196C0.981276 10.7984 0.731745 10.2354 0.702519 9.64032C0.673292 9.04524 0.866458 8.46055 1.24444 8L3.91111 5.33333C4.36052 4.88822 4.96747 4.63852 5.6 4.63852C6.23253 4.63852 6.83948 4.88822 7.28889 5.33333M8.71111 10.6667C9.16052 11.1118 9.76747 11.3615 10.4 11.3615C11.0325 11.3615 11.6395 11.1118 12.0889 10.6667L14.7556 8C15.1335 7.53945 15.3267 6.95476 15.2975 6.35968C15.2683 5.76459 15.0187 5.20165 14.5974 4.78035C14.1761 4.35905 13.6132 4.10952 13.0181 4.0803C12.423 4.05107 11.8383 4.24424 11.3778 4.62222L10.6667 5.33333"
  />
)
export const IcMatSphere = (p: P) => (
  <Ui
    {...p}
    d="M8 2.22222C6.46764 2.22222 4.99804 2.83095 3.91449 3.91449C2.83095 4.99804 2.22222 6.46764 2.22222 8M8 2.22222C9.53236 2.22222 11.002 2.83095 12.0855 3.91449C13.169 4.99804 13.7778 6.46764 13.7778 8M8 2.22222C6.44444 3.55556 5.66667 5.77778 5.66667 8M8 2.22222C9.55556 3.55556 10.3333 5.77778 10.3333 8M2.22222 8C2.22222 9.53236 2.83095 11.002 3.91449 12.0855C4.99804 13.169 6.46764 13.7778 8 13.7778M2.22222 8H5.66667M8 13.7778C9.53236 13.7778 11.002 13.169 12.0855 12.0855C13.169 11.002 13.7778 9.53236 13.7778 8M8 13.7778C6.44444 12.4444 5.66667 10.2222 5.66667 8M8 13.7778C9.55556 12.4444 10.3333 10.2222 10.3333 8M13.7778 8H10.3333M5.66667 8H10.3333"
  />
)
export const IcMatCube = (p: P) => (
  <Ui {...p} d="M2.66667 5.33333V10.6667L8 13.7778L13.3333 10.6667V5.33333L8 2.22222L2.66667 5.33333ZM13.3333 5.33333L8 8.44444M8 13.7778V8.44444M2.66667 5.33333L8 8.44444" />
)

/** The graph under the 3D view: a frame cut across, in the canvas glyphs' box and stroke. */
export const IcMatSplit = (p: P) => <Ui {...p} d="M2.66667 3.11111H13.3333V12.8889H2.66667V3.11111ZM2.66667 7.55556H13.3333" />
