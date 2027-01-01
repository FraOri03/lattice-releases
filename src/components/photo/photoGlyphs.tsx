import type { SVGProps } from 'react'

/**
 * The Photoplanner's sixteen function icons (frames: "Photoplanner / Masters",
 * Icons): what the library, the toolbar and the inspector name things with.
 * Drawn on the 16 px grid in `currentColor`, so state colour comes from the
 * place they are used in.
 */
type P = SVGProps<SVGSVGElement> & { size?: number }

/** the props that go on the <svg>, without the size the glyph reads itself */
const rest = ({ size: _size, ...others }: P) => others

export const IcPpAim = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="336 960 16 16" fill="none" {...rest(p)}>
    <path d="M344 972C346.209 972 348 970.209 348 968C348 965.791 346.209 964 344 964C341.791 964 340 965.791 340 968C340 970.209 341.791 972 344 972Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/><path d="M344 960.667V964.667M344 971.333V975.333M336.667 968H340.667M347.334 968H351.334" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/><path d="M344 968.667C344.368 968.667 344.666 968.368 344.666 968C344.666 967.632 344.368 967.333 344 967.333C343.631 967.333 343.333 967.632 343.333 968C343.333 968.368 343.631 968.667 344 968.667Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

export const IcPpBeam = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="432 960 16 16" fill="none" {...rest(p)}>
    <path d="M437.333 970.667H442.667M440 966.667V971.333M438 962H442V964.667H438V962ZM440 964.667L434 974H446L440 964.667Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

export const IcPpCamera = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="16 960 16 16" fill="none" {...rest(p)}>
    <path d="M23.3333 966H30V971.333H23.3333M26 966V971.333M28.6667 966V971.333M18 963.333H23.3333V973.333H18V963.333Z" stroke="currentColor" strokeWidth="1.13333"/><path d="M20.6667 972C21.0349 972 21.3333 971.702 21.3333 971.333C21.3333 970.965 21.0349 970.667 20.6667 970.667C20.2985 970.667 20 970.965 20 971.333C20 971.702 20.2985 972 20.6667 972Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round"/>
  </svg>
)

export const IcPpDuplicate = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="512 960 16 16" fill="none" {...rest(p)}>
    <path d="M517.333 965.333H514V974H522.667V970.667M517.333 962H526V970.667H517.333V962Z" stroke="currentColor" strokeWidth="1.13333" strokeLinejoin="round"/>
  </svg>
)

export const IcPpElevation = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="368 960 16 16" fill="none" {...rest(p)}>
    <path d="M372 962V974M374 964L372 962L370 964M374 972L372 974L370 972M377.333 965.333H380M377.333 968H380M377.333 970.667H380M377.333 962.667H382V973.333H377.333V962.667Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

export const IcPpEnvironment = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="144 960 16 16" fill="none" {...rest(p)}>
    <path d="M153.333 968V974M146 962H158V964.667H148.667V974H146V962ZM151.333 968H157.333V974H151.333V968Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

export const IcPpFov = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="304 960 16 16" fill="none" {...rest(p)}>
    <path d="M312 964V970M312 972.667L306 962.667H318L312 972.667ZM309.333 972.667H314.667V974.667H309.333V972.667Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round" stroke-dasharray="1.33 1.33"/>
  </svg>
)

export const IcPpFurniture = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="176 960 16 16" fill="none" {...rest(p)}>
    <path d="M179.333 966V962.667H188.667V966M180 972.667V974.667M188 972.667V974.667M180.667 966V970.667H187.333V966M178 966H190V972.667H178V966Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

export const IcPpGrip = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="112 960 16 16" fill="none" {...rest(p)}>
    <path d="M120 962V970.667M120 970.667L114.667 974M120 970.667L126 972.667M120 970.667L119.334 974.667M115.334 964H124.667" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/><path d="M120 965.333C120.737 965.333 121.334 964.736 121.334 964C121.334 963.264 120.737 962.667 120 962.667C119.264 962.667 118.667 963.264 118.667 964C118.667 964.736 119.264 965.333 120 965.333Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

export const IcPpKelvin = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="400 960 16 16" fill="none" {...rest(p)}>
    <path d="M406.666 965.333V971.333M412 962.667V966.667M410.666 964.667H414M404.666 962.667C404.666 962.136 404.877 961.628 405.252 961.253C405.627 960.877 406.136 960.667 406.666 960.667C407.197 960.667 407.705 960.877 408.081 961.253C408.456 961.628 408.666 962.136 408.666 962.667V968.667C409.226 969.087 409.639 969.672 409.848 970.34C410.057 971.007 410.05 971.724 409.829 972.388C409.607 973.051 409.183 973.628 408.615 974.038C408.048 974.447 407.366 974.667 406.666 974.667C405.967 974.667 405.285 974.447 404.717 974.038C404.15 973.628 403.725 973.051 403.504 972.388C403.283 971.724 403.276 971.007 403.485 970.34C403.693 969.672 404.107 969.087 404.666 968.667V962.667Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/><path d="M406.667 972C407.035 972 407.333 971.702 407.333 971.333C407.333 970.965 407.035 970.667 406.667 970.667C406.298 970.667 406 970.965 406 971.333C406 971.702 406.298 972 406.667 972Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

export const IcPpLight = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="48 960 16 16" fill="none" {...rest(p)}>
    <path d="M55.9997 968.667V972.667M55.9997 972.667L52.6663 974M55.9997 972.667L59.333 974M52.6663 970.667L51.333 972M59.333 970.667L60.6663 972M51.333 962H60.6663L62.6663 965.333L60.6663 968.667H51.333L49.333 965.333L51.333 962Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/><path d="M52 964H60V966.667H52V964Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

export const IcPpMeasure = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="272 960 16 16" fill="none" {...rest(p)}>
    <path d="M276.667 964V967.333M279.333 964V966M282 964V967.333M284.667 964V966M274 964H286V972H274V964Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

export const IcPpProps = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="240 960 16 16" fill="none" {...rest(p)}>
    <path d="M254 964.667V973.333H242V964.667L248 962L254 964.667ZM242 964.667L248 967.333M254 964.667L248 967.333M248 967.333V973.333M245.333 963.333L251.333 966" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

export const IcPpRotate = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="464 960 16 16" fill="none" {...rest(p)}>
    <path d="M467.333 966C467.861 964.915 468.741 964.041 469.829 963.521C470.918 963.001 472.15 962.865 473.326 963.136C474.502 963.407 475.551 964.068 476.302 965.012C477.053 965.956 477.462 967.127 477.462 968.333C477.462 969.54 477.053 970.711 476.302 971.655C475.551 972.598 474.502 973.26 473.326 973.531C472.15 973.801 470.918 973.666 469.829 973.146C468.741 972.625 467.861 971.752 467.333 970.667M465.333 962.667V966.667H469.333" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/><path d="M470 966H474V970H470V966Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

export const IcPpSubject = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="80 960 16 16" fill="none" {...rest(p)}>
    <path d="M87.9997 966.667C89.4724 966.667 90.6663 965.473 90.6663 964C90.6663 962.527 89.4724 961.333 87.9997 961.333C86.5269 961.333 85.333 962.527 85.333 964C85.333 965.473 86.5269 966.667 87.9997 966.667Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/><path d="M82.667 974V970.667C82.667 968 93.3337 968 93.3337 970.667V974M86.0003 970V974M90.0003 970V974" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

export const IcPpVehicles = (p: P) => (
  <svg width={p.size ?? 16} height={p.size ?? 16} viewBox="208 960 16 16" fill="none" {...rest(p)}>
    <path d="M212 965.333H220M212.667 967.333V970.667H219.334V967.333M210 968.667H208.667M222 968.667H223.334M212 974V974.667M220 974V974.667M212 962.667L210 966.667V973.333H222V966.667L220 962.667H212Z" stroke="currentColor" strokeWidth="1.13333" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>
)

/** by the name the frames give them (`pp.camera` → `camera`) */
export const PP_GLYPHS = {
  aim: IcPpAim,
  beam: IcPpBeam,
  camera: IcPpCamera,
  duplicate: IcPpDuplicate,
  elevation: IcPpElevation,
  environment: IcPpEnvironment,
  fov: IcPpFov,
  furniture: IcPpFurniture,
  grip: IcPpGrip,
  kelvin: IcPpKelvin,
  light: IcPpLight,
  measure: IcPpMeasure,
  props: IcPpProps,
  rotate: IcPpRotate,
  subject: IcPpSubject,
  vehicles: IcPpVehicles,
} as const
