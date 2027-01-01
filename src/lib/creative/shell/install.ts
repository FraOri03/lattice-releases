import { creativeModes } from '../core/modeRegistry'
import { registerCreativeModes, resetCreativeModes } from '../modes'
import { creativePanels, installCorePanels, resetCorePanels } from './panelRegistry'
import { installCoreStatusSlots, resetCoreStatusSlots } from './statusBar'
import { resetModePresets } from './workspaces'
import { installSharedCommands, resetCommands } from './commandGate'
import { creativeTools, installSharedTools, resetSharedTools } from '../tools/toolRegistry'
import { installPhase25Divergences, resetDivergences } from '../tools/divergence'

/**
 * The half of the Creative Core that only a creative surface needs (25.7).
 *
 * Registration is split in two, and the split is a **bundle boundary** rather
 * than a tidiness preference.
 *
 * `lib/creative/modes` registers the environments and their icons, and runs at
 * boot: the switcher draws four tabs on the first paint and the URL resolver
 * has to be able to answer for `m=creative` before anything renders. That half
 * is a list, four icon ids and an availability predicate.
 *
 * Everything here — the twelve shared tools with their interaction prose, the
 * shortcut map, the command registry, the nine core panels, the status-bar
 * slots and the divergence register — is only reachable once a creative shell
 * mounts. Statically importing it from the boot path put roughly 8.5 kB gzip
 * of it into the first load, which is a **regression against a 25.7 acceptance
 * criterion**: every creative engine is a lazy chunk and the initial bundle
 * does not grow. `npm run check:bundle` is what noticed, which is what it was
 * installed in 33.10 to do.
 *
 * So this module is imported only by `CreativeShell`, and therefore lands in
 * the `CreativeShell` chunk. Importing it *is* the installation: the shell's
 * module evaluation runs it, synchronously, before the first render — no
 * `await`, no loading state, and no window in which the tool rail asks a
 * registry that is not yet populated.
 */

let installed = false

/** Register the environments and everything a creative shell needs. */
export function installCreativeCore(): void {
  registerCreativeModes()
  if (installed) return
  installed = true

  installSharedTools()
  installSharedCommands()
  installCorePanels()
  installCoreStatusSlots()
  installPhase25Divergences()

  // one mode-specific panel per stub environment, so the core/mode taxonomy is
  // exercised rather than merely declared: a preset naming one environment's
  // panel must not dock it in another's shell
  if (!creativePanels.get('stub-geo.shapes')) {
    creativePanels.register({
      id: 'stub-geo.shapes',
      scope: 'mode',
      modeId: 'stub-geo',
      labelKey: 'creative.panel.properties',
      iconId: 'ui.frame',
      home: 'left',
      defaultSize: 240,
      minSize: 180,
    })
    creativePanels.register({
      id: 'stub-time.timeline',
      scope: 'mode',
      modeId: 'stub-time',
      labelKey: 'creative.status.timecode',
      iconId: 'mode.stubTime',
      home: 'bottom',
      defaultSize: 200,
      minSize: 140,
    })
  }

  // an environment declares which of the shared twelve it implements; the
  // cross-environment identity assertion in `toolRegistry.test.ts` is over
  // exactly the tools claimed by more than one of them
  for (const def of creativeModes.all()) creativeTools.claim(def.id, def.tools)
}

/** Test-only: put every creative registry back to empty. */
export function resetCreativeCore(): void {
  resetCreativeModes()
  resetSharedTools()
  resetCommands()
  resetCorePanels()
  resetCoreStatusSlots()
  resetDivergences()
  resetModePresets()
  installed = false
}
