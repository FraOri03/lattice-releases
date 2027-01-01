import { useStore } from '@/store/useStore'
import { storage } from '@/lib/storage/StorageProvider'
import { docJsonToMarkdown } from '@/lib/export/ExportService'
import { docJsonToOdtXml } from '@/lib/convert/odt'
import { docJsonToRtf, rtfToDocJson } from '@/lib/convert/rtf'
import { ADAPTERS } from '@/lib/convert/ConversionService'
import { videoConversionClient } from '@/lib/video/VideoConversionClient'

/**
 * Handles for debugging from the browser console, in development only.
 *
 * They lived in `main.tsx`, inside `if (import.meta.env.DEV)`. The branch is
 * removed from a production build, but its imports were static, and a static
 * import of the entry is the first load whether or not anything reads it:
 * the ODT writer brought JSZip with it. `main.tsx` now imports this module
 * dynamically, inside the same branch, so a production build has no trace of
 * it and a development one gets the handles a moment after boot.
 */
export function installDebugHandles(): void {
  const w = window as unknown as Record<string, unknown>
  w.__lattice = useStore
  w.__latticeDebug = {
    storage,
    docJsonToMarkdown,
    docJsonToOdtXml,
    docJsonToRtf,
    rtfToDocJson,
    ADAPTERS,
    videoConversionClient,
  }
}
