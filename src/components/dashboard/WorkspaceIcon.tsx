import type { JSX, SVGProps } from 'react'
import { useI18n } from '@/lib/i18n'
import type { PROJECT_ICONS } from '@/lib/projects/ProjectRegistry'
import {
  IcArchive,
  IcBulb,
  IcEdit,
  IcFolder,
  IcPalette,
  IcPlaceBriefcase,
  IcPlaceBuilding,
  IcPlaceCinema,
  IcPlaceCompass,
  IcPlaceGlobe,
  IcPlaceGraduation,
  IcPlaceHome,
  IcPlaceLeaf,
  IcPlaceLightning,
  IcPlacePuzzle,
  IcPlaceTelescope,
  IcPlaceTools,
} from '@/components/Icons'
import { IcBooks, IcFlask, IcMicroscope, IcRocket, IcTarget } from '@/components/IconsProject'

/**
 * A workspace's icon, drawn (37.20).
 *
 * The twelve choices are still **stored as the characters they always were**
 * — a workspace saved before keeps its value, another device on an older
 * build still shows it, and nothing is migrated — and they are *drawn* as the
 * owner's frame draws them, theme-coloured like every other icon. A value that
 * is none of the twelve (set by hand, or by an import) is shown as written.
 *
 * A project's twelve (`PROJECT_ICONS`) are stored and drawn the same way, and
 * are deliberately not these: a workspace is a *place* — a team, a studio, a
 * course — and a project is a piece of work. Sharing one palette would make the
 * two levels look like the same kind of thing in every list that shows both.
 */

type Art = (p: SVGProps<SVGSVGElement> & { size?: number }) => JSX.Element

/** The twelve, in the order the dialog offers them, with what each is called. */
export const WORKSPACE_ICONS = ['🏠', '🏢', '🎓', '💼', '🧭', '🛠️', '🌍', '🎬', '🧩', '⚡', '🌿', '🔭'] as const

export type WorkspaceIconName =
  | 'home'
  | 'building'
  | 'graduation'
  | 'briefcase'
  | 'compass'
  | 'tools'
  | 'globe'
  | 'cinema'
  | 'puzzle'
  | 'lightning'
  | 'leaf'
  | 'telescope'
  | 'archive'
  | 'folder'
  | 'rocket'
  | 'bulb'
  | 'palette'
  | 'books'
  | 'flask'
  | 'crane'
  | 'target'
  | 'sprout'
  | 'microscope'
  | 'pencil'

const DRAWN: Record<(typeof WORKSPACE_ICONS)[number] | (typeof PROJECT_ICONS)[number], { Icon: Art; name: WorkspaceIconName }> = {
  '🏠': { Icon: IcPlaceHome, name: 'home' },
  '🏢': { Icon: IcPlaceBuilding, name: 'building' },
  '🎓': { Icon: IcPlaceGraduation, name: 'graduation' },
  '💼': { Icon: IcPlaceBriefcase, name: 'briefcase' },
  '🧭': { Icon: IcPlaceCompass, name: 'compass' },
  '🛠️': { Icon: IcPlaceTools, name: 'tools' },
  '🌍': { Icon: IcPlaceGlobe, name: 'globe' },
  '🎬': { Icon: IcPlaceCinema, name: 'cinema' },
  '🧩': { Icon: IcPlacePuzzle, name: 'puzzle' },
  '⚡': { Icon: IcPlaceLightning, name: 'lightning' },
  '🌿': { Icon: IcPlaceLeaf, name: 'leaf' },
  '🔭': { Icon: IcPlaceTelescope, name: 'telescope' },
  '🗂️': { Icon: IcArchive, name: 'archive' },
  '📁': { Icon: IcFolder, name: 'folder' },
  '🚀': { Icon: IcRocket, name: 'rocket' },
  '💡': { Icon: IcBulb, name: 'bulb' },
  '🎨': { Icon: IcPalette, name: 'palette' },
  '📚': { Icon: IcBooks, name: 'books' },
  '🧪': { Icon: IcFlask, name: 'flask' },
  '🏗️': { Icon: IcPlaceBuilding, name: 'crane' },
  '🎯': { Icon: IcTarget, name: 'target' },
  '🌱': { Icon: IcPlaceLeaf, name: 'sprout' },
  '🔬': { Icon: IcMicroscope, name: 'microscope' },
  '✏️': { Icon: IcEdit, name: 'pencil' },
}

/** The emoji presentation selector: `🛠` and `🛠️` are one choice, however a keyboard wrote it. */
const VS16 = String.fromCodePoint(0xfe0f)
const bare = (s: string) => s.split(VS16).join('')
const BY_BARE = new Map(Object.entries(DRAWN).map(([k, v]) => [bare(k), v]))

/** The drawing and name of a stored icon, when it is one of those on offer. */
export function workspaceArt(icon: string | undefined): { Icon: Art; name: WorkspaceIconName } | null {
  return icon ? (BY_BARE.get(bare(icon)) ?? null) : null
}

/** A workspace's icon, or a project's: drawn when it is one of those on offer, as written when it is not. Decorative: the name beside it says what it is. */
export function WorkspaceIcon({ icon, size = 13, className = '' }: { icon: string | undefined; size?: number; className?: string }) {
  const art = workspaceArt(icon)
  if (art) return <art.Icon size={size} className={`flex-none ${className}`} aria-hidden />
  if (!icon) return null
  return (
    <span aria-hidden className={`flex-none leading-none ${className}`} style={{ fontSize: size }}>
      {icon}
    </span>
  )
}

/** What an icon choice is called, for the dialog's radio buttons. */
export function useWorkspaceIconName(): (icon: string) => string {
  const names = useI18n().workspaceMenu.icons
  return (icon) => {
    const art = workspaceArt(icon)
    return art ? names[art.name] : icon
  }
}
