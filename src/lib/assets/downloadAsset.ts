import type { AssetDoc } from '@/types/model'
import { getAssetUrl } from './AssetRegistry'
import { readProvenance } from '@/lib/ai/provenance'
import { isWithheld, readContentReport } from '@/lib/ai/contentReport'
import { messages } from '@/lib/i18n/catalogs'
import { useStore } from '@/store/useStore'
import { toast } from '@/components/ui/Toaster'

/**
 * Save an asset's bytes to disk, exactly as they are.
 *
 * It lives here rather than in `AssetRegistry` for one reason, stated at
 * the top of that file: **the registry must not import the store.** It
 * resolves ids to object URLs and nothing else, and a download that has an
 * opinion about provenance needs the locale, the store and a toast. Keeping
 * that opinion out of the registry is what keeps the registry testable
 * without an app around it.
 *
 * ## The export-marking decision, and why it changed (21.9)
 *
 * 21.5 wrote nothing into the exported file. Three arguments, and the first
 * two conflated **marking** with **proof**:
 *
 *  - An unsigned C2PA manifest proves nothing, and that still holds — a
 *    signature needs a certificate this project does not have, and nothing
 *    here is signed or claims to be. But Article 50(2) of the EU AI Act asks
 *    for output to be *marked* in a machine-readable format, not for it to
 *    be *proven*. A marking is strippable; so is a label on a bottle.
 *  - Re-encoding would change bytes the user paid for, and it would — which
 *    is why nothing is re-encoded. A PNG `iTXt` chunk and a JPEG `APP1`
 *    segment are container metadata; the compressed image data is copied
 *    verbatim and the decoded pixels are identical.
 *
 * The marking is written when the asset is created (`persistResult.ts`), so
 * this function does what it always did — hand over the stored bytes
 * unaltered — and the label rides along inside them. What it says has
 * therefore changed from an apology to a fact, and it still says something:
 * a person downloading a generated image is owed the knowledge that the file
 * is labelled, not least because they may be the one who has to strip it for
 * a legitimate reason.
 *
 * A format that could not take the marking says so instead. That is the case
 * `exportNotMarked` exists for, and it must not be answered with the
 * confident sentence.
 */
export async function downloadAsset(asset: AssetDoc): Promise<void> {
  const t = messages[useStore.getState().locale]

  /*
   * A withheld asset does not leave the app (21.9).
   *
   * Reported-and-not-yet-reviewed content is hidden from every screen in the
   * project; a download button that still worked would make the withholding
   * decorative. The refusal is a sentence rather than a disabled control
   * that never explains itself.
   */
  const report = readContentReport(asset.contentReport)
  if (isWithheld(report)) {
    toast.info(t.ai.report.withheldTitle, t.ai.report.withheldDownload)
    return
  }

  const url = await getAssetUrl(asset.id)
  if (!url) return
  const a = document.createElement('a')
  a.href = url
  a.download = asset.originalName
  a.click()

  const provenance = readProvenance(asset.ai)
  if (!provenance) return
  if (provenance.marked === true) toast.info(t.ai.provenanceTitle, t.ai.exportMarked)
  else if (provenance.marked === false) toast.info(t.ai.provenanceTitle, t.ai.exportNotMarked)
  else toast.info(t.ai.provenanceTitle, t.ai.exportMarkUnknown)
}
