import { useId, useState, type ChangeEvent } from 'react'
import { creativeModes } from '@/lib/creative/core/modeRegistry'
import { originLine } from '@/lib/creative/interop/pictureOrigin'
import { useStore } from '@/store/useStore'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { setMetadataField, type EditableField } from '@/lib/creative/modes/forge/editor/importing'
import type { ForgeMetadata } from '@/lib/creative/modes/forge/model/types'
import { useForgeText } from './useForgeText'
import { Divider, SectionTitle } from './forgeControls'
import { formatName } from './ForgeImport'
import { RAW_FORMATS, type FormatId, type FormatRef } from '@/lib/creative/modes/forge/io/formats'

/**
 * What the image says about itself (28.12, #170), in the Document panel:
 * title, author, copyright, description and keywords to edit — each one undo
 * step while typing — and the photograph's facts as read on import, which are
 * shown and not edited. Location is called out: it is the field a person is
 * least likely to want to give away by accident, and what an export does with
 * it is said right there.
 */

const FIELD = 'w-full rounded-md border border-bord bg-panel2 px-2 py-1 text-[12px] text-ink outline-none focus:border-accent disabled:cursor-not-allowed disabled:opacity-60'

function TextRow({ label, value, disabled, multiline, onChange }: { label: string; value: string; disabled: boolean; multiline?: boolean; onChange: (v: string) => void }) {
  const id = useId()
  // what is being typed stays as typed: the document's form of it ("sea, boats") would take away the
  // comma before the next keyword could be started
  const [draft, setDraft] = useState<string | null>(null)
  const props = {
    id,
    disabled,
    value: draft ?? value,
    onChange: (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      setDraft(e.target.value)
      onChange(e.target.value)
    },
    onBlur: () => setDraft(null),
  }
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-[11px] text-muted">
        {label}
      </label>
      {multiline ? <textarea rows={2} className={`${FIELD} resize-y`} {...props} /> : <input type="text" className={FIELD} {...props} />}
    </div>
  )
}

/** "1/250 s · f/2.8 · ISO 400 · 50 mm". */
export function exposureLine(e: NonNullable<ForgeMetadata['exposure']>): string {
  const parts: string[] = []
  if (e.time) parts.push(e.time >= 1 ? `${Math.round(e.time * 10) / 10} s` : `1/${Math.round(1 / e.time)} s`)
  if (e.fNumber) parts.push(`f/${Math.round(e.fNumber * 10) / 10}`)
  if (e.iso) parts.push(`ISO ${e.iso}`)
  if (e.focalLength) parts.push(`${Math.round(e.focalLength * 10) / 10} mm`)
  return parts.join(' · ')
}

/** "45.5020° N, 9.1900° W". */
export function locationLine(l: NonNullable<ForgeMetadata['location']>): string {
  const lat = `${Math.abs(l.lat).toFixed(4)}° ${l.lat >= 0 ? 'N' : 'S'}`
  const lon = `${Math.abs(l.lon).toFixed(4)}° ${l.lon >= 0 ? 'E' : 'W'}`
  return `${lat}, ${lon}`
}

function formatRefOf(format: string): FormatRef {
  return RAW_FORMATS[format] ? { id: 'raw', raw: format } : { id: format as FormatId }
}

export function MetadataSection({ editor, readOnly }: { editor: ForgeEditor; readOnly: boolean }) {
  const text = useForgeText()
  const t = text.import.metadata
  const m = editor.payload?.metadata
  const set = (field: EditableField) => (value: string) => {
    if (!readOnly) setMetadataField(editor, field, value, t.edit)
  }
  const facts: [string, string][] = []
  if (m?.camera) facts.push([t.camera, m.camera])
  if (m?.lens) facts.push([t.lens, m.lens])
  if (m?.exposure) facts.push([t.exposure, exposureLine(m.exposure)])
  if (m?.taken) facts.push([t.taken, m.taken.replace('T', ' ')])
  if (m?.software) facts.push([t.software, m.software])
  if (m?.source) {
    const known = text.import.formats[m.source.format as keyof typeof text.import.formats] !== undefined || !!RAW_FORMATS[m.source.format]
    facts.push([t.source, known ? `${m.source.name} · ${formatName(text, formatRefOf(m.source.format))}` : m.source.name])
    if (m.source.profile) facts.push([t.profile, m.source.profile])
  }
  const from = m?.from
  const maker = from && creativeModes.ownerOf(from.kind)
  if (from) {
    facts.push([t.from, originLine(from)])
    if (from.shows.length) facts.push([t.shows, from.shows.join(', ')])
    if (from.look.length) facts.push([t.look, from.look.join(', ')])
  }
  return (
    <>
      <Divider />
      <SectionTitle>{t.title}</SectionTitle>
      <TextRow label={t.docTitle} value={m?.title ?? ''} disabled={readOnly} onChange={set('title')} />
      <TextRow label={t.creator} value={m?.creator ?? ''} disabled={readOnly} onChange={set('creator')} />
      <TextRow label={t.copyright} value={m?.copyright ?? ''} disabled={readOnly} onChange={set('copyright')} />
      <TextRow label={t.description} value={m?.description ?? ''} disabled={readOnly} multiline onChange={set('description')} />
      <TextRow label={t.keywords} value={(m?.keywords ?? []).join(', ')} disabled={readOnly} onChange={set('keywords')} />
      {facts.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
          {facts.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className="text-muted">{label}</dt>
              <dd className="min-w-0 break-words text-ink">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {from && maker && (
        <button type="button" onClick={() => useStore.getState().openCreativeDocument(maker.id, from.documentId)} className="self-start rounded-md text-[11px] text-ink underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent">
          {t.openFrom}
        </button>
      )}
      {m?.location && (
        <div className="flex flex-col gap-0.5 rounded-md border border-bord bg-panel2 px-2 py-1.5 text-[11px]">
          <span className="text-muted">{t.location}</span>
          <span className="text-ink tabular-nums">{locationLine(m.location)}</span>
          <span className="leading-snug text-muted">{t.locationHint}</span>
        </div>
      )}
      <p className="text-[10px] leading-snug text-muted">{t.exportHint}</p>
    </>
  )
}
