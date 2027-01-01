import type { CSSProperties, ReactNode } from 'react'
import { useAssetUrl } from '@/lib/assets/AssetRegistry'
import type { CardColor, StarKind } from '@/types/model'
import type { TrashKind } from '@/lib/dashboard/trash'
import { IcSuiteFlux, IcSuiteFolio, IcSuiteForge, IcSuiteTrace } from '@/components/IconsSuite'
import { WorkspaceIcon } from './WorkspaceIcon'
import {
  IcBoard,
  IcCode,
  IcDoc,
  IcFile,
  IcFolder,
  IcNote,
  IcPresentation,
  IcTable,
} from '@/components/Icons'

/**
 * The dashboard's look, in the landing page's terms: each kind of document has
 * the flat colour its tool has there (`portalTools`), and a project's cover is
 * its own colour with its latest files laid on it. `ink` is what is legible on
 * `field`. The rest is `styles/dashboard.css`.
 */

const DARK = '#141218'
const LIGHT = '#ffffff'

export interface Look {
  field: string
  ink: string
}

type Icon = (p: { size?: number; className?: string }) => ReactNode

export const KIND: Record<TrashKind, Look & { Icon: Icon }> = {
  project: { field: 'var(--ink)', ink: 'var(--bg)', Icon: IcFolder },
  board: { field: '#2b47ff', ink: LIGHT, Icon: IcBoard },
  doc: { field: '#ff5a3c', ink: DARK, Icon: IcDoc },
  // the landing page's Document is notes too: the icon tells the two apart
  note: { field: '#ff5a3c', ink: DARK, Icon: IcNote },
  present: { field: '#ffc21a', ink: DARK, Icon: IcPresentation },
  sheet: { field: '#14c88a', ink: DARK, Icon: IcTable },
  code: { field: '#7a2ee8', ink: LIGHT, Icon: IcCode },
  asset: { field: '#7ad3ff', ink: DARK, Icon: IcFile },
  // a creative file wears the mark and the colour of the tool that opens it
  drawing: { field: '#ff77bb', ink: DARK, Icon: IcSuiteTrace },
  image: { field: '#c2185b', ink: LIGHT, Icon: IcSuiteForge },
  scene: { field: '#c2185b', ink: LIGHT, Icon: IcSuiteForge },
  layout: { field: '#0b6b5e', ink: LIGHT, Icon: IcSuiteFolio },
  film: { field: '#ff9a2e', ink: DARK, Icon: IcSuiteFlux },
  product: { field: '#c2185b', ink: LIGHT, Icon: IcSuiteForge },
}

const PROJECT: Record<CardColor, Look> = {
  gray: { field: '#cdc9d8', ink: DARK },
  blue: { field: '#2b47ff', ink: LIGHT },
  purple: { field: '#7a2ee8', ink: LIGHT },
  green: { field: '#14c88a', ink: DARK },
  orange: { field: '#ff9a2e', ink: DARK },
  red: { field: '#ff5a3c', ink: DARK },
  yellow: { field: '#ffc21a', ink: DARK },
}

/** A project saved with a colour this build does not know reads as blue, as it always has. */
export const projectLook = (color: string): Look => PROJECT[color as CardColor] ?? PROJECT.blue

export const fieldStyle = ({ field, ink }: Look) => ({ '--field': field, '--on-field': ink }) as CSSProperties

/** The square of colour that says what kind of thing a row is; for a picture (its asset id), the picture. */
export function KindTile({ kind, size = 36, picture }: { kind: TrashKind; size?: number; picture?: string }) {
  const { Icon, ...look } = KIND[kind]
  const url = useAssetUrl(picture)
  if (url) return <img className="dh-tile object-cover" src={url} alt="" width={size} height={size} style={{ width: size, height: size }} />
  return (
    <span aria-hidden className="dh-tile" style={{ ...fieldStyle(look), width: size, height: size }}>
      <Icon size={Math.round(size * (size < 30 ? 0.62 : 0.5))} />
    </span>
  )
}

/** A project's icon on its colour: the cover, at the size of a row. */
export function ProjectTile({ color, icon, size = 36 }: { color: string; icon: string; size?: number }) {
  return (
    <span
      aria-hidden
      className="dh-tile"
      style={{ ...fieldStyle(projectLook(color)), width: size, height: size }}
    >
      <WorkspaceIcon icon={icon} size={Math.round(size * (size < 30 ? 0.6 : 0.5))} />
    </span>
  )
}

/** A file as something lying on the table: the picture itself, or a sheet that carries its name. */
export interface Print {
  kind: StarKind
  id: string
  title: string
  picture: boolean
}

export function PrintSheet({ print }: { print: Print }) {
  const url = useAssetUrl(print.picture ? print.id : undefined)
  if (url) return <img className="dh-print" src={url} alt="" draggable={false} />
  const { Icon, ...look } = KIND[print.kind]
  return (
    <span className="dh-print dh-paper" style={fieldStyle(look)}>
      <span className="dh-paper-top">
        <Icon size={26} />
      </span>
      <span className="dh-paper-name">{print.title}</span>
    </span>
  )
}

/**
 * A project's cover: its colour, and up to three of its latest files. Nothing
 * on it is invented — a project with no files shows its icon and no files.
 */
export function ProjectCover({ color, icon, prints }: { color: string; icon: string; prints: Print[] }) {
  return (
    <span aria-hidden className="dh-cover" data-prints={prints.length} style={fieldStyle(projectLook(color))}>
      {prints.length ? (
        prints.map((p) => <PrintSheet key={`${p.kind}:${p.id}`} print={p} />)
      ) : (
        <WorkspaceIcon icon={icon} size={72} className="dh-cover-icon" />
      )}
    </span>
  )
}

/** The head every destination opens with: its name, what it is, and what acts on all of it. */
export function PageHead({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="dh-head">
      <div className="min-w-0 flex-1">
        <h1 className="dh-title">{title}</h1>
        <div className="dh-lead">{children}</div>
      </div>
      {action}
    </div>
  )
}
