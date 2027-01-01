import { useI18n } from '@/lib/i18n'
import type { MissingBytes } from '@/lib/assets/AssetRegistry'

/**
 * An asset whose file is not on this device, said in a sentence (27.3.8)
 * rather than left on "Loading…" for ever. The reason picks the sentence:
 * offline, a copy that could not be fetched, a copy that is not the recorded
 * file, a copy kept only for a while, or none this device can reach.
 */
export function MissingBytesNotice({ reason }: { reason: MissingBytes }) {
  const t = useI18n()
  return (
    <div className="placeholder" role="status">
      {t.assetBytes[reason]}
    </div>
  )
}
