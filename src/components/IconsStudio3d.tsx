import type { ReactNode, SVGProps } from 'react'

/**
 * Drawings only the 3D Studio uses: its tools, modes, shading looks, object
 * kinds, modifiers and shapes. The same 16-unit box and 1.3 stroke as
 * `IconsForge.tsx`, `currentColor` throughout so the theme and the control's
 * state colour them.
 *
 * Kept apart from `Icons.tsx` for the bundle's sake (they ship in the studio's
 * lazy chunk), and reached from creative code only through the icon registry
 * (`studio3d/icons.tsx`) — the rule `noInlineSvg.test.ts` holds it to.
 */

type P = SVGProps<SVGSVGElement> & { size?: number }

const S = ({ size = 16, strokeWidth = 1.3, children, ...rest }: P & { children?: ReactNode }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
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

const CUBE = 'M8 1.8 13.6 5v6L8 14.2 2.4 11V5Z M2.4 5 8 8.2 13.6 5 M8 8.2v6'

export const Ic3dCube = (p: P) => (
  <S {...p}>
    <path d={CUBE} />
  </S>
)

export const Ic3dEditMode = (p: P) => (
  <S {...p}>
    <path d={CUBE} strokeOpacity={0.75} />
    {[[8, 1.8], [13.6, 5], [13.6, 11], [8, 14.2], [2.4, 11], [2.4, 5], [8, 8.2]].map(([cx, cy]) => (
      <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={1.25} fill="currentColor" stroke="none" />
    ))}
  </S>
)

export const Ic3dVertexMode = (p: P) => (
  <S {...p}>
    <path d="M3 13 8 3l5 10Z" strokeOpacity={0.6} />
    <circle cx={8} cy={3} r={2} fill="currentColor" stroke="none" />
  </S>
)

export const Ic3dEdgeMode = (p: P) => (
  <S {...p}>
    <path d="M8 3l5 10H3" strokeOpacity={0.6} />
    <path d="M3 13 8 3" strokeWidth={2.6} />
  </S>
)

export const Ic3dFaceMode = (p: P) => (
  <S {...p}>
    <path d="M3 13 8 3l5 10Z" fill="currentColor" fillOpacity={0.55} />
  </S>
)

export const Ic3dBoxSelect = (p: P) => (
  <S {...p}>
    <rect x={1.6} y={1.6} width={9.5} height={8.5} strokeDasharray="2 1.7" />
    <path d="M9 9l5.2 2-2.2.9-.9 2.2Z" fill="currentColor" />
  </S>
)

export const Ic3dCursor = (p: P) => (
  <S {...p}>
    <circle cx={8} cy={8} r={4.2} strokeDasharray="2.2 1.6" />
    <path d="M8 1v3.2M8 11.8V15M1 8h3.2M11.8 8H15" />
  </S>
)

export const Ic3dScale = (p: P) => (
  <S {...p}>
    <rect x={1.8} y={7.2} width={7} height={7} />
    <path d="M8.2 7.8 14 2M10.2 2H14v3.8" />
  </S>
)

export const Ic3dExtrude = (p: P) => (
  <S {...p}>
    <path d="M2.4 11.2 8 13.9l5.6-2.7L8 8.5Z" fill="currentColor" fillOpacity={0.3} />
    <path d="M8 8V1.6M5.6 4 8 1.6 10.4 4" />
  </S>
)

export const Ic3dInset = (p: P) => (
  <S {...p}>
    <rect x={2} y={2} width={12} height={12} />
    <rect x={5.2} y={5.2} width={5.6} height={5.6} fill="currentColor" fillOpacity={0.35} />
    <path d="M2 2l3.2 3.2M14 2l-3.2 3.2M14 14l-3.2-3.2M2 14l3.2-3.2" strokeOpacity={0.7} />
  </S>
)

export const Ic3dLoopCut = (p: P) => (
  <S {...p}>
    <path d={CUBE} strokeOpacity={0.6} />
    <path d="M2.4 8 8 11.2 13.6 8" strokeWidth={1.9} />
  </S>
)

export const Ic3dShadingWire = (p: P) => (
  <S {...p} strokeWidth={1.1}>
    <circle cx={8} cy={8} r={6.2} />
    <ellipse cx={8} cy={8} rx={6.2} ry={2.4} />
    <ellipse cx={8} cy={8} rx={2.4} ry={6.2} />
  </S>
)

export const Ic3dShadingSolid = (p: P) => (
  <S {...p}>
    <circle cx={8} cy={8} r={6.2} fill="currentColor" fillOpacity={0.85} />
  </S>
)

export const Ic3dShadingMaterial = (p: P) => (
  <S {...p}>
    <circle cx={8} cy={8} r={6.2} />
    <path d="M8 1.8A6.2 6.2 0 0 1 14.2 8H8ZM8 14.2A6.2 6.2 0 0 1 1.8 8H8Z" fill="currentColor" stroke="none" fillOpacity={0.75} />
  </S>
)

export const Ic3dShadingRendered = (p: P) => (
  <S {...p}>
    <circle cx={8} cy={8} r={3.6} />
    <path d="M8 1.2v1.8M8 13v1.8M1.2 8H3M13 8h1.8M3.2 3.2l1.3 1.3M11.5 11.5l1.3 1.3M3.2 12.8l1.3-1.3M11.5 4.5l1.3-1.3" />
  </S>
)

export const Ic3dXray = (p: P) => (
  <S {...p}>
    <rect x={1.8} y={1.8} width={8.4} height={8.4} />
    <rect x={5.8} y={5.8} width={8.4} height={8.4} fill="currentColor" fillOpacity={0.3} />
  </S>
)

export const Ic3dOverlays = (p: P) => (
  <S {...p}>
    <circle cx={6} cy={8} r={4.3} />
    <circle cx={10} cy={8} r={4.3} />
  </S>
)

export const Ic3dPivot = (p: P) => (
  <S {...p}>
    <circle cx={8} cy={8} r={5.6} strokeDasharray="2.2 1.8" />
    <circle cx={8} cy={8} r={1.7} fill="currentColor" stroke="none" />
  </S>
)

export const Ic3dOrientation = (p: P) => (
  <S {...p}>
    <path d="M3 13V3M3 13h10M3 13l6.5-6.5" />
    <path d="M1.6 4.6 3 3l1.4 1.6M11.4 11.6 13 13l-1.6 1.4" />
  </S>
)

export const Ic3dProportional = (p: P) => (
  <S {...p}>
    <circle cx={8} cy={8} r={6.2} strokeDasharray="1.6 1.6" />
    <circle cx={8} cy={8} r={3.6} strokeOpacity={0.7} />
    <circle cx={8} cy={8} r={1.4} fill="currentColor" stroke="none" />
  </S>
)

export const Ic3dEmpty = (p: P) => (
  <S {...p}>
    <path d="M8 1.8v12.4M1.8 8h12.4M3.6 12.4l8.8-8.8" />
  </S>
)

export const Ic3dModel = (p: P) => (
  <S {...p}>
    <path d={CUBE} />
    <path d="M5.2 3.4 10.8 6.6" />
  </S>
)

export const Ic3dModifier = (p: P) => (
  <S {...p}>
    <path d="M10.6 1.9a3.1 3.1 0 0 0-3.4 4L2.3 10.8a1.5 1.5 0 0 0 2.1 2.1l4.9-4.9a3.1 3.1 0 0 0 4-3.4l-1.9 1.9-1.9-.5-.5-1.9Z" />
  </S>
)

export const Ic3dMaterial = (p: P) => (
  <S {...p}>
    <circle cx={8} cy={8} r={6.2} />
    <path d="M8 1.8A6.2 6.2 0 0 1 14.2 8H8ZM8 14.2A6.2 6.2 0 0 1 1.8 8H8Z" fill="currentColor" stroke="none" fillOpacity={0.6} />
  </S>
)

export const Ic3dObject = (p: P) => (
  <S {...p}>
    <rect x={2.6} y={2.6} width={10.8} height={10.8} rx={1.4} />
    <circle cx={8} cy={8} r={1.6} fill="currentColor" stroke="none" />
  </S>
)

export const Ic3dMeshData = (p: P) => (
  <S {...p}>
    <path d="M3 13 8 3l5 10Z" />
    {[[3, 13], [8, 3], [13, 13]].map(([cx, cy]) => (
      <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={1.4} fill="currentColor" stroke="none" />
    ))}
  </S>
)

export const Ic3dSubdivision = (p: P) => (
  <S {...p}>
    <rect x={2.2} y={2.2} width={11.6} height={11.6} strokeOpacity={0.6} />
    <circle cx={8} cy={8} r={4.4} />
  </S>
)

export const Ic3dMirror = (p: P) => (
  <S {...p}>
    <path d="M8 1.4v13.2" strokeDasharray="1.6 1.5" />
    <path d="M5.8 4 2 12h3.8Z" fill="currentColor" fillOpacity={0.45} />
    <path d="M10.2 4 14 12h-3.8Z" />
  </S>
)

export const Ic3dArray = (p: P) => (
  <S {...p}>
    <rect x={1.2} y={5.5} width={3.8} height={5} />
    <rect x={6.1} y={5.5} width={3.8} height={5} />
    <rect x={11} y={5.5} width={3.8} height={5} strokeOpacity={0.55} />
  </S>
)

export const Ic3dSolidify = (p: P) => (
  <S {...p}>
    <path d="M2.4 9.4 8.4 3.4h5.2l-6 6Z M2.4 9.4v3.2h5.2l6-6V3.4M7.6 9.4v3.2" />
  </S>
)

export const Ic3dPlane = (p: P) => (
  <S {...p}>
    <path d="M1.4 11.2 5.6 4.8h9l-4.2 6.4Z" />
  </S>
)

export const Ic3dGrid = (p: P) => (
  <S {...p}>
    <path d="M1.4 11.2 5.6 4.8h9l-4.2 6.4Z M4.4 11.2 8.6 4.8M7.4 11.2l4.2-6.4M3.5 8h9" strokeWidth={1.1} />
  </S>
)

export const Ic3dCircle = (p: P) => (
  <S {...p}>
    <ellipse cx={8} cy={8.6} rx={6.4} ry={3} />
  </S>
)

export const Ic3dUvSphere = (p: P) => (
  <S {...p} strokeWidth={1.1}>
    <circle cx={8} cy={8} r={6.2} />
    <ellipse cx={8} cy={8} rx={6.2} ry={2.2} />
    <path d="M3 4.5h10M3 11.5h10" />
    <ellipse cx={8} cy={8} rx={2.6} ry={6.2} />
  </S>
)

export const Ic3dIcoSphere = (p: P) => (
  <S {...p} strokeWidth={1.1}>
    <path d="M8 1.6 13.6 4.9v6.2L8 14.4l-5.6-3.3V4.9Z M8 1.6 5.2 7.4h5.6Z M2.4 4.9l2.8 2.5L2.4 11.1M13.6 4.9l-2.8 2.5 2.8 3.7M5.2 7.4 8 14.4l2.8-7" />
  </S>
)

export const Ic3dCylinder = (p: P) => (
  <S {...p}>
    <ellipse cx={8} cy={4} rx={5.4} ry={2.2} />
    <path d="M2.6 4v8c0 1.2 2.4 2.2 5.4 2.2s5.4-1 5.4-2.2V4" />
  </S>
)

export const Ic3dCone = (p: P) => (
  <S {...p}>
    <path d="M8 1.6 2.6 12M8 1.6 13.4 12" />
    <ellipse cx={8} cy={12} rx={5.4} ry={2.2} />
  </S>
)

export const Ic3dTorus = (p: P) => (
  <S {...p}>
    <ellipse cx={8} cy={8} rx={6.6} ry={4.2} />
    <path d="M5.2 7.6c1.6 1.2 4 1.2 5.6 0M6 8.2c1.2-.7 2.8-.7 4 0" />
  </S>
)

export const Ic3dPointLight = (p: P) => (
  <S {...p}>
    <circle cx={8} cy={8} r={2.6} fill="currentColor" fillOpacity={0.35} />
    <path d="M8 1.4v2M8 12.6v2M1.4 8h2M12.6 8h2M3.3 3.3l1.4 1.4M11.3 11.3l1.4 1.4M3.3 12.7l1.4-1.4M11.3 4.7l1.4-1.4" />
  </S>
)

export const Ic3dSpotLight = (p: P) => (
  <S {...p}>
    <path d="M8 1.6 3 12.6M8 1.6l5 11" />
    <ellipse cx={8} cy={12.6} rx={5} ry={1.8} fill="currentColor" fillOpacity={0.3} />
  </S>
)

export const Ic3dSunLight = (p: P) => (
  <S {...p}>
    <circle cx={8} cy={5.6} r={2.4} />
    <path d="M3.4 10.4l-1 3.2M8 10.6v3.4M12.6 10.4l1 3.2" />
  </S>
)

export const Ic3dAreaLight = (p: P) => (
  <S {...p}>
    <path d="M2.4 2.6h11.2v4.6H2.4Z" fill="currentColor" fillOpacity={0.3} />
    <path d="M4.6 9.6v3.6M8 9.6v4.6M11.4 9.6v3.6" />
  </S>
)

export const Ic3dPerspective = (p: P) => (
  <S {...p}>
    <path d="M1.8 13.4 5 2.6h6l3.2 10.8Z M3.4 8h9.2M8 2.6v10.8" strokeWidth={1.15} />
  </S>
)

export const Ic3dFrame = (p: P) => (
  <S {...p}>
    <path d="M1.8 5.2V1.8h3.4M10.8 1.8h3.4v3.4M14.2 10.8v3.4h-3.4M5.2 14.2H1.8v-3.4" />
    <circle cx={8} cy={8} r={2} fill="currentColor" stroke="none" />
  </S>
)

export const Ic3dFill = (p: P) => (
  <S {...p}>
    <path d="M2.4 12.6 4 3.4l8.6-.8 1 9.4Z" fill="currentColor" fillOpacity={0.4} />
  </S>
)

export const Ic3dMerge = (p: P) => (
  <S {...p}>
    <path d="M2 2l4.4 4.4M14 2 9.6 6.4M2 14l4.4-4.4M14 14l-4.4-4.4" />
    <circle cx={8} cy={8} r={1.8} fill="currentColor" stroke="none" />
  </S>
)

export const Ic3dSeparate = (p: P) => (
  <S {...p}>
    <path d="M1.8 3.2h5.2v9.6H1.8Z" fill="currentColor" fillOpacity={0.35} />
    <path d="M9 3.2h5.2v9.6H9Z" />
  </S>
)

export const Ic3dJoin = (p: P) => (
  <S {...p}>
    <path d="M1.8 4h7.4v8H1.8Z" fill="currentColor" fillOpacity={0.35} />
    <path d="M6.8 4h7.4v8H6.8" />
  </S>
)

export const Ic3dFlip = (p: P) => (
  <S {...p}>
    <path d="M1.8 9h12.4" strokeOpacity={0.6} />
    <path d="M5.2 9V2.6M3.2 4.6l2-2 2 2M10.8 9v6.4M8.8 13.4l2 2 2-2" />
  </S>
)

export const Ic3dSmooth = (p: P) => (
  <S {...p}>
    <path d="M1.6 11.4c2.2-6 4.6-6 6.4-2.6s4.2 3.4 6.4-2.6" />
  </S>
)

export const Ic3dSubdivide = (p: P) => (
  <S {...p}>
    <rect x={2} y={2} width={12} height={12} />
    <path d="M8 2v12M2 8h12" strokeOpacity={0.7} />
  </S>
)

export const Ic3dSnapshot = (p: P) => (
  <S {...p}>
    <rect x={1.6} y={3.2} width={12.8} height={9.6} rx={1.2} />
    <path d="M1.6 10.4 5.4 7l3 2.6 2-1.8 4 3.4" />
    <circle cx={11.2} cy={6} r={1.1} fill="currentColor" stroke="none" />
  </S>
)
