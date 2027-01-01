import { onCatalog } from '@/lib/i18n'
import { creativeCommands } from '../../shell/commandGate'
import { creativePanels } from '../../shell/panelRegistry'
import { creativeStatusSlots } from '../../shell/statusBar'
import { registerModePresets } from '../../shell/workspaces'
import { creativeShortcuts } from '../../tools/shortcuts'
import { extendCreativeCatalogue } from '../../tools/terminology'
import { creativeTools, installSharedTools, type CreativeTool } from '../../tools/toolRegistry'
import { FLUX_COMMANDS } from './editor/commands'
import { FLUX_TOOLS, TOOL_ID, TOOL_KEY, type FluxTool } from './editor/tools'
import { fluxEn, fluxIt } from './i18n/messages'
import { registerFluxIcons } from './icons'
import { FLUX_MODE_ID } from './model/types'
import { FLUX_WORKSPACES } from './workspaces'

/**
 * Everything Flux adds to the Creative Core's registries (30.1), installed once
 * from inside the Flux chunk, as Trace's, Forge's and Folio's `install.ts` do.
 */

type OwnTool = Exclude<FluxTool, 'select' | 'hand' | 'zoom'>

const TOOL: Readonly<Record<OwnTool, CreativeTool['interaction']>> = {
  ripple: { drag: 'trim an edge, and move what follows with it', modifierDrag: 'alt turns snapping off' },
  roll: { drag: 'move a cut: one clip gives what the other takes', modifierDrag: 'alt turns snapping off' },
  slip: { drag: 'change which part of its source a clip shows' },
  slide: { drag: 'move a clip between its neighbours', modifierDrag: 'alt turns snapping off' },
  blade: { click: 'cut the clip there', modifierDrag: 'shift cuts every track' },
}

const PANELS: Readonly<Record<keyof typeof fluxEn.panel, { home: 'left' | 'right' | 'bottom'; size: number; flush?: boolean }>> = {
  media: { home: 'left', size: 340 },
  sequences: { home: 'left', size: 300 },
  clip: { home: 'right', size: 340 },
  trim: { home: 'right', size: 340 },
  markers: { home: 'right', size: 340 },
  layers: { home: 'left', size: 300 },
  titles: { home: 'left', size: 320 },
  effects: { home: 'right', size: 340 },
  library: { home: 'right', size: 340 },
  text: { home: 'right', size: 340 },
  swatches: { home: 'right', size: 340 },
  scopes: { home: 'right', size: 400 },
  loudness: { home: 'right', size: 340 },
  export: { home: 'right', size: 420 },
  generate: { home: 'right', size: 360 },
  timeline: { home: 'bottom', size: 312, flush: true },
  curves: { home: 'bottom', size: 312, flush: true },
  wheels: { home: 'bottom', size: 312 },
  mixer: { home: 'bottom', size: 312, flush: true },
  queue: { home: 'bottom', size: 280 },
}

let installed = false

export function installFlux(): void {
  if (installed) return
  installed = true
  registerFluxIcons()
  onCatalog('en', (c) => extendCreativeCatalogue(c, 'flux', fluxEn))
  onCatalog('it', (c) => extendCreativeCatalogue(c, 'flux', fluxIt))
  registerModePresets(FLUX_MODE_ID, FLUX_WORKSPACES, { brandMark: 'var(--lattice-brand-flux)', brandInk: 'var(--lattice-brand-flux-ink)' })

  for (const [name, { home, size, flush }] of Object.entries(PANELS)) {
    const id = `flux.${name}`
    if (creativePanels.get(id)) continue
    creativePanels.register({ id, scope: 'mode', modeId: FLUX_MODE_ID, labelKey: `flux.panel.${name}`, iconId: `flux.panel.${name}`, home, defaultSize: size, minSize: home === 'bottom' ? 160 : 220, availableInReview: true, flush })
  }

  const slot = (key: 'fluxSequence' | 'fluxPlayback', labelKey: string, order: number, dropPriority: number) => {
    if (creativeStatusSlots.all().some((s) => s.id === `flux.status.${key}`)) return
    creativeStatusSlots.register({ id: `flux.status.${key}`, scope: 'mode', modeId: FLUX_MODE_ID, labelKey, order, dropPriority, render: (s) => (typeof s.mode[key] === 'string' ? s.mode[key] : null) })
  }
  slot('fluxSequence', 'flux.status.picture', 101, 1)
  slot('fluxPlayback', 'flux.status.playback', 102, 4)

  const command = (id: string, labelKey: string, mutates: boolean) => {
    if (!creativeCommands.get(id)) creativeCommands.register({ id, labelKey, mutates, modeId: FLUX_MODE_ID })
  }
  // In is `i` in every editor of film, and Flux has no pipette for it to clash with
  const shortcut = (combo: string, commandId: string, labelKey: string, alias?: boolean) =>
    creativeShortcuts.register({ combo, commandId, scope: 'mode', modeId: FLUX_MODE_ID, labelKey, ...(alias ? { alias } : {}), ...(combo === 'i' ? { overrides: true } : {}) })

  installSharedTools()
  for (const [name, interaction] of Object.entries(TOOL)) {
    const id = TOOL_ID[name as OwnTool]
    command(id, `flux.tool.${name}`, false)
    shortcut(TOOL_KEY[name as OwnTool], id, `flux.tool.${name}`)
    if (!creativeTools.get(id)) creativeTools.register({ id, kind: 'tool', iconId: `flux.tool.${name}`, labelKey: `flux.tool.${name}`, hintKey: `flux.toolHint.${name}`, interaction })
  }
  creativeTools.claim(FLUX_MODE_ID, FLUX_TOOLS.map((t) => TOOL_ID[t]))

  command('flux.newDocument', 'flux.doc.newDocument', true)
  shortcut('mod+alt+n', 'flux.newDocument', 'flux.doc.newDocument')
  for (const c of FLUX_COMMANDS) {
    command(c.id, `flux.commands.${c.name}`, c.mutates)
    if (c.key) shortcut(c.key, c.id, `flux.commands.${c.name}`)
    if (c.also) shortcut(c.also, c.id, `flux.commands.${c.name}`, true)
  }
}

/** Test-only: let a suite that reset the Core registries install again. */
export function resetFluxInstall(): void {
  installed = false
}
