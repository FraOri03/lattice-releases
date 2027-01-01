import { BYOK_PROVIDERS, BYOK_PROVIDER_IDS, byokVendorLabel } from '@/lib/ai/byok'
import { AI_USAGE_PROVIDERS } from '@/lib/ai/usage'
import { useI18n } from '@/lib/i18n'
import { useAiSettingsCopy } from '@/lib/i18n/aiSettingsMessages'
import { AiCard } from './AiCard'
import { MapKeyFields, MapKeyNotes } from './MapKeyFields'
import { AiLimitField, ByokField, ByokNotes } from './parts'

/**
 * Settings → API keys: every key the owner holds, and the ceilings they
 * declare for them. Out of Settings → AI, which had grown too long to find a
 * key field in. Lazily loaded from `panels.tsx`, like that section.
 */
export default function ApiKeys() {
  const t = useI18n()
  const copy = useAiSettingsCopy()
  const keyProviders = BYOK_PROVIDER_IDS.map((id) => BYOK_PROVIDERS[id])

  return (
    <>
      {/* what each key means is the card's description: one control away, said once per vendor */}
      <AiCard
        title={t.ai.keysTitle}
        description={
          <>
            {keyProviders.map((provider) => (
              <div key={provider.id} className="flex flex-col gap-1">
                <p className="text-[13px] leading-[19.5px] font-semibold text-ink">{byokVendorLabel(provider)}</p>
                <ByokNotes provider={provider} />
              </div>
            ))}
            <div className="flex flex-col gap-1">
              <MapKeyNotes />
            </div>
          </>
        }
      >
        <div className="space-y-4">
          {keyProviders.map((provider) => (
            <ByokField key={provider.id} provider={provider} notes={false} />
          ))}
          {/* Pitch's map keys (#965): every key the owner holds, in one card */}
          <MapKeyFields />
        </div>
      </AiCard>

      {/*
        * The ceilings the panel's windowed bars are drawn against.
        *
        * Under the keys rather than above them, because a limit is a thing you
        * set for a key you have already added. Only providers that declare
        * windows appear — today that is Claude alone, and the list is derived
        * rather than hard-coded so a second one needs no change here.
        */}
      <AiCard
        title={copy.limitsTitle}
        description={
          <>
            <p className="text-[11px] leading-[17.88px] text-muted">{copy.limitsBody}</p>
            <p className="text-[10.5px] leading-[17.06px] text-muted">{copy.limitsNotApi}</p>
          </>
        }
      >
        <div className="space-y-3">
          {AI_USAGE_PROVIDERS.filter((provider) => provider.windows?.length).map((provider) => (
            <div key={provider.id} className="space-y-1.5">
              <span className="block text-[11.5px] font-medium">{provider.label}</span>
              {provider.windows?.map((window) => (
                <AiLimitField
                  key={window}
                  provider={provider.id}
                  window={window}
                  label={t.ai.limitsLabel(t.ai.creditsWindow[window])}
                />
              ))}
            </div>
          ))}
        </div>
      </AiCard>
    </>
  )
}
