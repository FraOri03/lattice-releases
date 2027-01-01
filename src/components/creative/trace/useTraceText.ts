import { useI18n } from '@/lib/i18n'
import { catalogueExtension } from '@/lib/creative/tools/terminology'
import { traceEn, type TraceCatalog } from '@/lib/creative/modes/trace/i18n/messages'

/**
 * Trace's catalogue for the active language (26.1).
 *
 * The app catalogue (`useI18n`) carries the suite's shared words; Trace's own
 * are registered beside it when the Trace chunk loads (see
 * `lib/creative/modes/trace/install.ts`) and looked up here against the same
 * catalogue object, so a language switch switches both. English is the
 * fallback only for the instant before registration, which the workbench's own
 * module evaluation makes unreachable in practice.
 */
export function useTraceText(): { t: ReturnType<typeof useI18n>; tt: TraceCatalog } {
  const t = useI18n()
  return { t, tt: catalogueExtension<TraceCatalog>(t, 'trace') ?? traceEn }
}
