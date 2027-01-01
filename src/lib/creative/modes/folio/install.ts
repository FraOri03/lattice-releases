import { onCatalog } from '@/lib/i18n'
import { creativeCommands } from '../../shell/commandGate'
import { creativePanels } from '../../shell/panelRegistry'
import { creativeStatusSlots } from '../../shell/statusBar'
import { registerModePresets } from '../../shell/workspaces'
import { creativeShortcuts } from '../../tools/shortcuts'
import { extendCreativeCatalogue } from '../../tools/terminology'
import { creativeTools, installSharedTools, type CreativeTool } from '../../tools/toolRegistry'
import { FOLIO_COMMANDS } from './editor/commands'
import { FOLIO_TOOLS } from './editor/gestures'
import { folioEn, folioIt } from './i18n/messages'
import { registerFolioIcons } from './icons'
import { registerFolioExports } from './io/formats'
import { pictureIntake } from '../../interop/pictureIntake'
import { renderContract } from '../../interop/renderContract'
import { takePicture } from './io/takePicture'
import { FOLIO_DOCUMENT_KIND, FOLIO_MODE_ID } from './model/types'
import { FOLIO_WORKSPACES } from './workspaces'

/**
 * Everything Folio adds to the Creative Core's registries (29.1), installed once
 * from inside the Folio chunk, as Trace's and Forge's `install.ts` do.
 */

type ToolName = 'imageFrame' | 'rectangle' | 'ellipse' | 'pen' | 'thread' | 'guide' | 'comment'

const TOOL: Readonly<Record<ToolName, { id: string; key: string; interaction: CreativeTool['interaction'] }>> = {
  imageFrame: { id: FOLIO_TOOLS.image, key: 'f', interaction: { drag: 'draw an empty frame for a picture', modifierDrag: 'shift keeps it square, alt draws from the centre' } },
  rectangle: { id: FOLIO_TOOLS.rectangle, key: 'm', interaction: { drag: 'draw a rectangle', modifierDrag: 'shift keeps it square, alt draws from the centre' } },
  ellipse: { id: FOLIO_TOOLS.ellipse, key: 'l', interaction: { drag: 'draw an ellipse', modifierDrag: 'shift keeps it a circle, alt draws from the centre' } },
  pen: { id: FOLIO_TOOLS.pen, key: 'p', interaction: { click: 'put a corner', drag: 'put a smooth point and pull its handles' } },
  thread: { id: FOLIO_TOOLS.thread, key: 'n', interaction: { click: 'choose the frame the text comes from, then the one it goes on in', drag: 'draw the frame the text goes on in' } },
  guide: { id: FOLIO_TOOLS.guide, key: 'g', interaction: { drag: 'place a vertical guide', modifierDrag: 'alt places a horizontal one, ctrl one across the spread' } },
  comment: { id: FOLIO_TOOLS.comment, key: 'c', interaction: { click: 'comment on the frame or the page there', drag: 'comment on a part of a page' } },
}
const TOOL_NAMES = Object.keys(TOOL) as ToolName[]

/** The rail, in the order of the frames' quick-tools column. */
const RAIL = ['select', 'text', FOLIO_TOOLS.image, FOLIO_TOOLS.rectangle, FOLIO_TOOLS.ellipse, FOLIO_TOOLS.pen, FOLIO_TOOLS.thread, 'eyedropper', 'hand', 'zoom', FOLIO_TOOLS.guide, FOLIO_TOOLS.comment]

const PANELS: Readonly<Record<keyof typeof folioEn.panel, 'left' | 'right'>> = { pages: 'left', masters: 'right', frame: 'right', margins: 'right', guides: 'right', grids: 'right', document: 'right', sections: 'right', styles: 'right', table: 'right', tableStyles: 'right', contents: 'right', index: 'right', notes: 'right', references: 'right', variables: 'right', conditions: 'right', book: 'left', find: 'right', swatches: 'right', separations: 'right', inks: 'right', attributes: 'right', colour: 'right', flattener: 'right', marks: 'right', printProfile: 'right', pdf: 'right', imagesFonts: 'right', summary: 'right', structure: 'right', booklet: 'right', printing: 'right', checks: 'right', place: 'right', package: 'right', changes: 'right' }

let installed = false

export function installFolio(): void {
  if (installed) return
  installed = true
  registerFolioIcons()
  registerFolioExports()
  pictureIntake.register(FOLIO_DOCUMENT_KIND, takePicture)
  // what lays a page out for another environment comes when one is asked for (28.18)
  const provider = () => import('./interop/renderProvider')
  if (!renderContract.has(FOLIO_DOCUMENT_KIND)) {
    renderContract.register(FOLIO_DOCUMENT_KIND, async (r) => (await provider()).folioRenderProvider()(r), async (id) => (await provider()).folioDescriber()(id))
  }
  onCatalog('en', (c) => extendCreativeCatalogue(c, 'folio', folioEn))
  onCatalog('it', (c) => extendCreativeCatalogue(c, 'folio', folioIt))
  registerModePresets(FOLIO_MODE_ID, FOLIO_WORKSPACES, { brandMark: 'var(--lattice-brand-folio)', brandInk: 'var(--lattice-brand-folio-ink)' })

  for (const [name, home] of Object.entries(PANELS)) {
    const id = `folio.${name}`
    if (creativePanels.get(id)) continue
    creativePanels.register({ id, scope: 'mode', modeId: FOLIO_MODE_ID, labelKey: `folio.panel.${name}`, iconId: `folio.panel.${name}`, home, defaultSize: home === 'left' ? 230 : 280, minSize: 200, availableInReview: true })
  }

  // where one is and how large the page is, before anything about the machine
  const slot = (key: 'folioPages' | 'folioSize', labelKey: string, order: number, dropPriority: number) => {
    if (creativeStatusSlots.all().some((s) => s.id === `folio.status.${key}`)) return
    creativeStatusSlots.register({ id: `folio.status.${key}`, scope: 'mode', modeId: FOLIO_MODE_ID, labelKey, order, dropPriority, render: (s) => (typeof s.mode[key] === 'string' ? s.mode[key] : null) })
  }
  slot('folioPages', 'folio.panel.pages', 101, 1)
  slot('folioSize', 'folio.document.preset', 102, 4)
  if (!creativeStatusSlots.all().some((s) => s.id === 'folio.status.collab')) {
    creativeStatusSlots.register({
      id: 'folio.status.collab',
      scope: 'mode',
      modeId: FOLIO_MODE_ID,
      labelKey: 'folio.review.collab.people',
      order: 103,
      dropPriority: 0,
      render: (s) => (typeof s.mode.collab === 'string' ? s.mode.collab : null),
      severity: (s) => (s.mode.collabSeverity === 'error' ? 'error' : s.mode.collabSeverity === 'warning' ? 'warning' : 'none'),
    })
  }

  const shortcut = (combo: string, commandId: string, labelKey: string) => creativeShortcuts.register({ combo, commandId, scope: 'mode', modeId: FOLIO_MODE_ID, labelKey })
  const command = (id: string, labelKey: string, mutates: boolean) => {
    if (!creativeCommands.get(id)) creativeCommands.register({ id, labelKey, mutates, modeId: FOLIO_MODE_ID })
  }

  installSharedTools()
  for (const name of TOOL_NAMES) {
    const { id, key, interaction } = TOOL[name]
    // a tool is a command too: a key picks it through the gate
    command(id, `folio.tool.${name}`, false)
    shortcut(key, id, `folio.tool.${name}`)
    if (!creativeTools.get(id)) creativeTools.register({ id, kind: 'tool', iconId: `folio.tool.${name}`, labelKey: `folio.tool.${name}`, hintKey: `folio.toolHint.${name}`, interaction })
  }
  creativeTools.claim(FOLIO_MODE_ID, RAIL)

  command('folio.newDocument', 'folio.doc.newDocument', true)
  shortcut('mod+alt+n', 'folio.newDocument', 'folio.doc.newDocument')
  for (const c of FOLIO_COMMANDS) {
    command(c.id, `folio.commands.${c.name}`, c.mutates)
    if (c.key) shortcut(c.key, c.id, `folio.commands.${c.name}`)
  }
}

/** Test-only: let a suite that reset the Core registries install again. */
export function resetFolioInstall(): void {
  installed = false
}
