import { IcCube, IcPlay } from '@/components/Icons'
import { IcSuiteFlux, IcSuiteFolio, IcSuiteForge, IcSuiteTrace } from '@/components/IconsSuite'
import { registerCreativeIcon } from '../tools/icons'

/**
 * The environment icons (25.3), registered on import.
 *
 * Here rather than in `tools/icons.tsx` because the icon registry is a Core
 * module and Core modules may not name an environment — `coreIsGeneric.test.ts`
 * enforces it. `modes/` is the one place that is allowed to, and this is the
 * smallest possible piece of it.
 *
 * Registered at module scope, not from a function, because the switcher renders
 * these before anything has called into the Creative Core: importing this
 * module is the guarantee that `mode.trace` resolves by the time a tab asks for
 * it.
 *
 * The four environments draw the suite's own marks since 39.1 — the owner's
 * brand glyphs, from `IconsSuite.tsx` — where they used to borrow functional
 * icons (a bezier, a palette, pages, a film strip). The stubs keep theirs: they
 * are test environments, not part of the suite.
 */
const MODE_ICONS = {
  'mode.trace': IcSuiteTrace,
  'mode.forge': IcSuiteForge,
  'mode.folio': IcSuiteFolio,
  'mode.flux': IcSuiteFlux,
  'mode.stubGeo': IcCube,
  'mode.stubTime': IcPlay,
}

for (const [id, component] of Object.entries(MODE_ICONS)) {
  registerCreativeIcon(id, component)
}

export const MODE_ICON_IDS = Object.keys(MODE_ICONS)
