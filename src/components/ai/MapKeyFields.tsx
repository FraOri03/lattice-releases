import { useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { useAiSettingsCopy } from '@/lib/i18n/aiSettingsMessages'
import { mapKey, setMapKey, validMapKey, type MapKeyId } from '@/lib/pitch/mapKeys'
import { IcCheck, IcExternal, IcX } from '@/components/Icons'
import { FIELD } from './parts'

/**
 * Pitch's map keys in Settings → AI's keys card (#965), beside the vendors'.
 *
 * The owner looks for a key in one place, and this is the place every other
 * key already lives. They are kept by `lib/pitch/mapKeys` under byok's rules
 * — per account, never synced, only to their vendor — so the map studio's own
 * "Connect" and this field read and write the same value.
 *
 * Unlike a vendor key, a map key has a shape the browser can check: a value
 * that is not one is not stored, and the field says so rather than reading as
 * configured.
 */
const KEYS_URL: Readonly<Record<MapKeyId, string>> = {
  google: 'https://console.cloud.google.com/google/maps-apis/credentials',
  maptiler: 'https://cloud.maptiler.com/account/keys/',
}

export function MapKeyNotes() {
  const copy = useAiSettingsCopy().mapKeys
  return (
    <>
      <p className="text-[13px] leading-[19.5px] font-semibold text-ink">{copy.heading}</p>
      <p className="text-[10px] leading-relaxed text-muted">
        <span className="font-medium text-ink">{copy.google}.</span> {copy.googleNotes}
      </p>
      <p className="text-[10px] leading-relaxed text-muted">
        <span className="font-medium text-ink">{copy.maptiler}.</span> {copy.maptilerNotes}
      </p>
    </>
  )
}

function MapKeyField({ id }: { id: MapKeyId }) {
  const t = useI18n()
  const copy = useAiSettingsCopy().mapKeys
  const [value, setValue] = useState(() => mapKey(id))
  const stored = validMapKey(id, value.trim())
  const write = (next: string) => {
    setValue(next)
    setMapKey(id, next)
  }
  return (
    <div className="space-y-1.5">
      <label className="block text-[10px] font-medium text-muted" htmlFor={`map-key-${id}`}>
        {id === 'google' ? copy.googleField : copy.maptilerField}
      </label>
      <input
        id={`map-key-${id}`}
        type="password"
        value={value}
        onChange={(e) => write(e.target.value)}
        placeholder={copy.placeholder}
        className={`${FIELD} font-mono`}
        autoComplete="off"
        spellCheck={false}
        aria-invalid={!!value && !stored}
      />
      {value && !stored && (
        <p role="alert" className="text-[10px] leading-relaxed text-warn">
          {copy.badShape}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className={`flex items-center gap-1 text-[10px] ${stored ? 'text-ink' : 'text-muted'}`}>
          {stored ? <IcCheck size={9} /> : <IcX size={9} />}
          {stored ? t.ai.keyStored : t.ai.keyNone}
        </span>
        <a
          href={KEYS_URL[id]}
          target="_blank"
          rel="noreferrer noopener"
          className="flex items-center gap-1 text-[10.5px] text-accent hover:underline"
        >
          {t.ai.keyGet} <IcExternal size={10} />
        </a>
        {value && (
          <button type="button" className="cursor-pointer text-[10.5px] text-accent hover:underline" onClick={() => write('')}>
            {t.ai.keyRemove}
          </button>
        )}
      </div>
    </div>
  )
}

export function MapKeyFields() {
  const copy = useAiSettingsCopy().mapKeys
  return (
    <div className="space-y-4 border-t border-bord pt-3">
      <p className="text-[11.5px] font-medium text-ink">{copy.heading}</p>
      <MapKeyField id="google" />
      <MapKeyField id="maptiler" />
    </div>
  )
}
