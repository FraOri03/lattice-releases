import type { ReactNode } from 'react'
import {
  IcBoard,
  IcCode,
  IcDoc,
  IcGraph,
  IcPresentation,
  IcTable,
} from '@/components/Icons'
import { IcLatticeAi } from '@/components/IconsWorkbench'
import { creativeEnvironment } from '@/lib/creative/modes/environments'
import { CreativeIcon } from '@/lib/creative/tools/icons'
// the environment icons resolve through the creative registry, which this
// module registers; the import is idempotent
import '@/lib/creative/modes/modeIcons'

/**
 * The eleven tools, in the order the landing page pages through them,
 * each with the flat colour its stage takes. The colours are the ones in the
 * demo project's posters, so the page and the work shown on it belong together.
 *
 * `ink` is what is legible on `field`: white on the deep colours, the page's
 * near-black on the light ones (each pair clears 4.5:1).
 */
export type ToolKey =
  | 'board'
  | 'graph'
  | 'doc'
  | 'sheet'
  | 'present'
  | 'code'
  | 'trace'
  | 'forge'
  | 'folio'
  | 'flux'
  | 'ai'

export interface Tool {
  key: ToolKey
  field: string
  ink: string
  Icon: (p: { size?: number }) => ReactNode
}

/** The creative environments wear the icon the product's own switcher uses. */
const environmentIcon = (id: 'trace' | 'forge' | 'folio' | 'flux') =>
  function EnvironmentIcon({ size = 14 }: { size?: number }) {
    return <CreativeIcon id={creativeEnvironment(id)?.iconId ?? 'tool.select'} size={size} />
  }

const DARK = '#141218'
const LIGHT = '#ffffff'

export const TOOLS: readonly Tool[] = [
  { key: 'board', field: '#2b47ff', ink: LIGHT, Icon: IcBoard },
  { key: 'graph', field: '#d4f23a', ink: DARK, Icon: IcGraph },
  { key: 'doc', field: '#ff5a3c', ink: DARK, Icon: IcDoc },
  { key: 'sheet', field: '#14c88a', ink: DARK, Icon: IcTable },
  { key: 'present', field: '#ffc21a', ink: DARK, Icon: IcPresentation },
  { key: 'code', field: '#7a2ee8', ink: LIGHT, Icon: IcCode },
  { key: 'trace', field: '#ff77bb', ink: DARK, Icon: environmentIcon('trace') },
  { key: 'forge', field: '#c2185b', ink: LIGHT, Icon: environmentIcon('forge') },
  { key: 'folio', field: '#0b6b5e', ink: LIGHT, Icon: environmentIcon('folio') },
  { key: 'flux', field: '#ff9a2e', ink: DARK, Icon: environmentIcon('flux') },
  { key: 'ai', field: '#7ad3ff', ink: DARK, Icon: IcLatticeAi },
]

/** The public one: the newest version's code and its programs (`scripts/open-source.mjs`). The one it is made in is private. */
export const REPO = 'https://github.com/FraOri03/lattice-releases'

/** The newest installers, wherever they are kept: `vercel.json` sends them on, to a file the browser saves and does not open. */
export const WINDOWS_INSTALLER = '/download/windows'
export const MAC_INSTALLER = '/download/mac'
