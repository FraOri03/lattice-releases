import { useI18n } from '@/lib/i18n'
import { catalogueExtension } from '@/lib/creative/tools/terminology'
import { forgeEn, type ForgeCatalog } from '@/lib/creative/modes/forge/i18n/messages'

/**
 * Forge's catalogue for the active language (28.0): registered beside the
 * app's when the Forge chunk loads (`modes/forge/install.ts`) and looked up
 * against the same catalogue object, so a language switch switches both.
 * English is the fallback only for the instant before registration.
 */
export function useForgeText(): ForgeCatalog {
  const t = useI18n()
  return catalogueExtension<ForgeCatalog>(t, 'forge') ?? forgeEn
}
