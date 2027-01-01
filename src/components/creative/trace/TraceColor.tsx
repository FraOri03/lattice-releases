import { useId, useRef, useState, type ReactNode } from 'react'
import { toCss } from '@/lib/creative/services/color'
import { COLOR_MODES, iccProfiles, type DocumentColor, type DocumentColorMode, type ProfileRef } from '@/lib/creative/services/colorManagement'
import { RENDERING_INTENTS, type RenderingIntent } from '@/lib/creative/services/icc'
import type { ProjectProfile } from '@/lib/creative/services/projectProfiles'
import type { TraceEditor } from '@/lib/creative/modes/trace/editor/editor'
import type { ColorChange } from '@/lib/creative/modes/trace/editor/colorConvert'
import { INK_LIMITS, type OutputMode } from '@/lib/creative/modes/trace/editor/output'
import { documentInks } from '@/lib/creative/modes/trace/render/separations'
import { useProjectRecord } from '../paint/SwatchesPanel'
import { fileBytes } from '../paint/fileBytes'
import { usePanelVersion } from './usePanelVersion'
import { useTraceText } from './useTraceText'

/**
 * Colour and print (26.11): the document's colour — its mode, its profiles,
 * how colour that changes space does — proofing, and the output preview.
 *
 * Nothing here converts a colour without saying so first: choosing a mode or
 * a profile counts what will change and shows it, and only Convert (or
 * Assign) makes the change, as one step. A proof and the output preview are
 * ways of looking, and the canvas says so while they are on.
 *
 * As the v3 frame draws it (37.9): the three sections under rules; a setting's
 * name at the left and its control at the right — the modes, a 170 px menu,
 * Add a profile… — with the sentence that explains it under it; the plates'
 * swatches rounded; the app's dark checkbox. What is chosen takes the panel's
 * second fill and ink, as everywhere since 37.5.
 */

const BUTTON =
  'flex h-6 cursor-pointer items-center justify-center gap-1 rounded-md border border-bord bg-panel px-2 text-[11px] text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'
/** The one chosen: the panel's second fill and ink. */
const BUTTON_ON = BUTTON.replace('bg-panel', 'bg-panel2').replace('text-muted', 'text-ink')
const FIELD =
  'h-6 min-w-0 rounded-md border border-bord bg-panel pr-2 pl-2.5 text-[11px] text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:opacity-50'
const HEADING = 'text-[10px] font-semibold tracking-wide text-muted uppercase'
/** A setting's name and its menu, a row each: the name takes what the 170 px menu leaves. */
const ROWS = 'grid grid-cols-[minmax(0,1fr)_minmax(0,10.625rem)] items-center gap-x-2 gap-y-1.5'

function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className={HEADING}>
        {title}
      </h3>
      {children}
    </section>
  )
}

function Check({ checked, disabled, onChange, children, title }: { checked: boolean; disabled?: boolean; onChange: (v: boolean) => void; children: ReactNode; title?: string }) {
  return (
    <label className="flex items-center gap-2 text-[11px] text-ink" title={title}>
      <input type="checkbox" className="check" checked={checked} disabled={disabled} onChange={(e) => onChange(e.currentTarget.checked)} />
      {children}
    </label>
  )
}

const refOf = (p: ProjectProfile): ProfileRef => ({ id: p.id, name: p.name })

export function TraceColorPanel({ editor, readOnly }: { editor: TraceEditor; readOnly: boolean }) {
  const { tt } = useTraceText()
  usePanelVersion(editor)
  const profiles = useProjectRecord(editor.profileRecords, editor.projectId)
  if (!editor.payload) return null
  return (
    // 37.9: the sections under rules, the closing sentence the output's own
    <div className="flex flex-col gap-3">
      <DocumentColorSection editor={editor} readOnly={readOnly} profiles={profiles} />
      <div aria-hidden className="h-px bg-bord" />
      <ProofSection editor={editor} profiles={profiles} />
      <div aria-hidden className="h-px bg-bord" />
      <OutputSection editor={editor} closing={tt.color.proofHint} />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* The document's colour                                               */
/* ------------------------------------------------------------------ */

interface Pending {
  change: ColorChange
  /** The same profile assigned instead — offered beside a conversion. */
  assign: ColorChange | null
}

function DocumentColorSection({ editor, readOnly, profiles }: { editor: TraceEditor; readOnly: boolean; profiles: readonly ProjectProfile[] }) {
  const { tt } = useTraceText()
  const c = tt.color
  const id = useId()
  const file = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState<Pending | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const doc = editor.documentColor
  const engine = editor.colorEngine
  const cmykProfiles = profiles.filter((p) => p.space === 'CMYK')
  const grayProfiles = profiles.filter((p) => p.space === 'GRAY')

  const propose = (next: DocumentColor, withAssign: boolean) => {
    setMessage(null)
    const change = editor.planColor(next)
    if (!change) return
    if ('refused' in change) {
      setPending(null)
      setMessage(change.refused === 'needsCmykProfile' ? c.plan.needsCmykProfile : c.plan.profileMissing)
      return
    }
    const assign = withAssign ? editor.planColor(next, true) : null
    const assignable = assign && !('refused' in assign) ? assign : null
    // nothing to convert and nothing that will read differently: a setting, made at once
    if (change.plan.colors === 0 && (!assignable || assignable.plan.colors === 0)) {
      editor.applyColorChange(change)
      setPending(null)
      return
    }
    setPending({ change, assign: assignable })
  }

  const chooseMode = (mode: DocumentColorMode) => {
    if (mode === doc.mode) return
    propose({ ...doc, mode }, false)
  }
  const chooseCmyk = (profileId: string) => {
    const p = cmykProfiles.find((x) => x.id === profileId)
    const next = { ...doc, cmyk: p ? refOf(p) : null }
    // CMYK numbers already in the document: convert them, or keep them and read them anew
    propose(next, !!doc.cmyk && !!p)
  }
  const chooseGray = (profileId: string) => {
    const p = grayProfiles.find((x) => x.id === profileId)
    propose({ ...doc, gray: p ? refOf(p) : null }, true)
  }

  const addProfile = async (f: File) => {
    const bytes = await fileBytes(f)
    const added = await editor.profileRecords.add(editor.projectId, bytes, f.name)
    setMessage(added.ok ? c.added(added.profile.name) : c.refused[added.reason])
  }

  const missing = engine.missing()
  return (
    <Section title={c.document}>
      {/* the mode's name at the left, its three choices at the right */}
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span id={`${id}-mode`} className="text-[10px] text-muted">
          {c.mode}
        </span>
        <div role="radiogroup" aria-labelledby={`${id}-mode`} className="flex gap-1.5">
          {COLOR_MODES.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={doc.mode === m} disabled={readOnly} className={doc.mode === m ? BUTTON_ON : BUTTON} onClick={() => chooseMode(m)}>
              {c.modes[m]}
            </button>
          ))}
        </div>
      </div>
      <p className="text-[10px] leading-snug text-muted">{c.modeHints[doc.mode]}</p>

      <div className={ROWS}>
        <label htmlFor={`${id}-rgb`} className="text-[10px] text-muted">
          {c.working}
        </label>
        <select id={`${id}-rgb`} className={FIELD} disabled={readOnly} value={doc.rgb} onChange={(e) => editor.setColorSettings({ rgb: e.currentTarget.value as DocumentColor['rgb'] })}>
          {(['srgb', 'display-p3'] as const).map((s) => (
            <option key={s} value={s}>
              {c.workingSpaces[s]}
            </option>
          ))}
        </select>
        <label htmlFor={`${id}-cmyk`} className="text-[10px] text-muted">
          {c.cmykProfile}
        </label>
        <select id={`${id}-cmyk`} className={FIELD} disabled={readOnly} value={doc.cmyk?.id ?? ''} onChange={(e) => chooseCmyk(e.currentTarget.value)}>
          <option value="">{c.none}</option>
          {doc.cmyk && !cmykProfiles.some((p) => p.id === doc.cmyk!.id) ? <option value={doc.cmyk.id}>{doc.cmyk.name}</option> : null}
          {cmykProfiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <label htmlFor={`${id}-gray`} className="text-[10px] text-muted">
          {c.grayProfile}
        </label>
        <select id={`${id}-gray`} className={FIELD} disabled={readOnly} value={doc.gray?.id ?? ''} onChange={(e) => chooseGray(e.currentTarget.value)}>
          <option value="">{c.builtInGray}</option>
          {doc.gray && !grayProfiles.some((p) => p.id === doc.gray!.id) ? <option value={doc.gray.id}>{doc.gray.name}</option> : null}
          {grayProfiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <label htmlFor={`${id}-intent`} className="text-[10px] text-muted">
          {c.intent}
        </label>
        <select id={`${id}-intent`} className={FIELD} disabled={readOnly} value={doc.intent} onChange={(e) => editor.setColorSettings({ intent: e.currentTarget.value as RenderingIntent })}>
          {RENDERING_INTENTS.map((i) => (
            <option key={i} value={i}>
              {c.intents[i]}
            </option>
          ))}
        </select>
      </div>
      <p className="text-[10px] leading-snug text-muted">{c.intentHints[doc.intent]}</p>
      <Check checked={doc.bpc} disabled={readOnly} title={c.bpcHint} onChange={(v) => editor.setColorSettings({ bpc: v })}>
        {c.bpc}
      </Check>

      <div className="flex items-center justify-between gap-2">
        <span className="text-[10px] text-muted">{c.profile}</span>
        <button type="button" className={BUTTON} disabled={readOnly} title={c.addHint} onClick={() => file.current?.click()}>
          {c.addProfile}
        </button>
        <input
          ref={file}
          type="file"
          accept=".icc,.icm,application/vnd.iccprofile"
          className="hidden"
          aria-label={c.addProfile}
          onChange={(e) => {
            const f = e.currentTarget.files?.[0]
            e.currentTarget.value = ''
            if (f) void addProfile(f)
          }}
        />
      </div>
      <p className="text-[10px] leading-snug text-muted">{c.addHint}</p>

      {missing.map((m) => (
        <p key={m.id} role="alert" className="text-[10px] leading-snug text-ink">
          {c.missing(m.name)}
        </p>
      ))}
      {doc.mode === 'cmyk' && !doc.cmyk ? (
        <p role="status" className="text-[10px] leading-snug text-ink">
          {c.approximate}
        </p>
      ) : null}
      {message ? (
        <p role="status" className="text-[10px] leading-snug text-ink">
          {message}
        </p>
      ) : null}
      {pending ? <PlanBox editor={editor} pending={pending} onDone={() => setPending(null)} /> : null}
    </Section>
  )
}

/** A conversion, said before it is made (25.6's no-silent-conversion rule). */
function PlanBox({ editor, pending, onDone }: { editor: TraceEditor; pending: Pending; onDone: () => void }) {
  const { tt } = useTraceText()
  const c = tt.color.plan
  const id = useId()
  const p = pending.change.plan
  const what = p.kind === 'mode' ? c.mode(p.from, p.to) : p.kind === 'assign' ? c.assign(p.from, p.to) : c.convert(p.from, p.to)
  const lines = [
    what,
    p.kind === 'assign' ? c.colorsAssign(p.colors) : c.colors(p.colors, p.uses),
    ...(p.outOfGamut ? [p.kind === 'assign' ? c.lookDifferentAssign(p.outOfGamut) : c.lookDifferent(p.outOfGamut)] : []),
    ...(p.kind !== 'assign' && p.colors ? [c.using(tt.color.intents[p.intent], p.bpc)] : []),
    ...(p.spots ? [c.spots(p.spots)] : []),
    ...(p.swatches ? [c.swatches(p.swatches)] : []),
  ]
  const alt = pending.assign
  return (
    <div role="group" aria-labelledby={`${id}-t`} className="flex flex-col gap-1 rounded-md border border-accent bg-panel2 p-2">
      <h4 id={`${id}-t`} className="text-[11px] font-semibold text-ink">
        {c.title}
      </h4>
      <ul className="flex list-disc flex-col gap-0.5 pl-4 text-[11px] leading-snug text-ink" aria-live="polite">
        {lines.map((l) => (
          <li key={l}>{l}</li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-1">
        <button
          type="button"
          className={`${BUTTON} border-accent text-ink`}
          onClick={() => {
            editor.applyColorChange(pending.change)
            onDone()
          }}
        >
          {p.kind === 'assign' ? c.apply : c.convertAction}
        </button>
        {alt ? (
          <button
            type="button"
            className={BUTTON}
            onClick={() => {
              editor.applyColorChange(alt)
              onDone()
            }}
          >
            {c.assignAction}
          </button>
        ) : null}
        <button type="button" className={BUTTON} onClick={onDone}>
          {c.cancel}
        </button>
      </div>
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Proof                                                               */
/* ------------------------------------------------------------------ */

function ProofSection({ editor, profiles }: { editor: TraceEditor; profiles: readonly ProjectProfile[] }) {
  const { tt } = useTraceText()
  const c = tt.color
  const id = useId()
  const proof = editor.proof
  const docProfile = editor.colorEngine.cmykProfile
  const cmykProfiles = profiles.filter((p) => p.space === 'CMYK' && iccProfiles.has(p.id))
  const target = proof.profileId ? iccProfiles.get(proof.profileId) : docProfile
  const possible = !!docProfile || cmykProfiles.length > 0
  return (
    <Section title={c.proof}>
      <Check checked={proof.on} disabled={!possible} title={c.proofHint} onChange={(on) => editor.setProof({ on, ...(on && !docProfile && !proof.profileId && cmykProfiles[0] ? { profileId: cmykProfiles[0].id } : {}) })}>
        {c.proof}
      </Check>
      {!possible ? <p className="text-[10px] leading-snug text-muted">{c.proofNeedsProfile}</p> : null}
      <div className={ROWS}>
        <label htmlFor={`${id}-p`} className="text-[10px] text-muted">
          {c.proofProfile}
        </label>
        <select id={`${id}-p`} className={FIELD} disabled={!possible} value={proof.profileId ?? ''} onChange={(e) => editor.setProof({ profileId: e.currentTarget.value || null })}>
          {docProfile ? <option value="">{c.documentProfile(docProfile.name)}</option> : null}
          {cmykProfiles.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <label htmlFor={`${id}-i`} className="text-[10px] text-muted">
          {c.proofIntent}
        </label>
        <select id={`${id}-i`} className={FIELD} disabled={!possible} value={proof.intent} onChange={(e) => editor.setProof({ intent: e.currentTarget.value as RenderingIntent })}>
          {RENDERING_INTENTS.map((i) => (
            <option key={i} value={i}>
              {c.intents[i]}
            </option>
          ))}
        </select>
      </div>
      <Check checked={proof.paper} disabled={!possible} title={c.paperHint} onChange={(paper) => editor.setProof({ paper })}>
        {c.paper}
      </Check>
      <Check checked={proof.gamut} disabled={!possible} title={c.gamutHint} onChange={(gamut) => editor.setProof({ gamut })}>
        {c.gamut}
      </Check>
      {proof.on && target ? <p className="text-[10px] leading-snug text-muted">{c.proofBanner(target.name, c.intents[proof.intent])}</p> : null}
    </Section>
  )
}

/* ------------------------------------------------------------------ */
/* Output preview                                                      */
/* ------------------------------------------------------------------ */

const MODES: readonly OutputMode[] = ['off', 'overprint', 'separations']
const pct = (v: number) => Math.round(v * 100)

function OutputSection({ editor, closing }: { editor: TraceEditor; closing: string }) {
  const { tt } = useTraceText()
  const c = tt.color
  const id = useId()
  const out = editor.output
  const payload = editor.payload!
  const inks = documentInks(payload, { palette: editor.palette, documentId: editor.documentId })
  const engine = editor.colorEngine
  const readout = editor.inkReadout
  const stats = editor.outputStats
  return (
    <Section title={c.output}>
      {/* named over the three, as the frame names them */}
      <div className="flex flex-col gap-1">
        <span id={`${id}-m`} className="text-[10px] text-muted">
          {c.previewLabel}
        </span>
        <div role="radiogroup" aria-labelledby={`${id}-m`} className="flex flex-wrap gap-1.5">
          {MODES.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={out.mode === m} className={out.mode === m ? BUTTON_ON : BUTTON} onClick={() => editor.setOutput({ mode: m })}>
              {c.outputModes[m]}
            </button>
          ))}
        </div>
      </div>
      <p className="text-[10px] leading-snug text-muted">{c.outputHint}</p>
      <fieldset className="flex flex-col gap-1.5" disabled={out.mode === 'off'}>
        <legend className="mb-1.5 text-[10px] text-muted">{c.plates}</legend>
        {inks.map((ink, k) => {
          const shown = !out.hidden.includes(ink.name)
          // a process ink in the reader's words; a spot ink by its own name, which is the printer's
          const name = ink.kind === 'spot' ? c.spotSuffix(ink.name) : (c.processInks[ink.name] ?? ink.name)
          let look = 'transparent'
          try {
            const d = engine.display(ink.appearance)
            look = toCss({ space: 'srgb', components: [d.r, d.g, d.b], alpha: 1 })
          } catch {
            look = 'transparent'
          }
          return (
            <label key={ink.name} className="flex items-center gap-2 text-[11px] text-ink">
              <input
                type="checkbox"
                className="check"
                aria-label={c.showPlate(name)}
                checked={shown}
                onChange={(e) => editor.setOutput({ hidden: e.currentTarget.checked ? out.hidden.filter((n) => n !== ink.name) : [...out.hidden, ink.name] })}
              />
              <span aria-hidden className="size-3 flex-none rounded border border-bord" style={{ background: look }} />
              <span className="min-w-0 flex-1 truncate">{name}</span>
              {readout && out.mode !== 'off' ? <span className="text-[10px] text-muted tabular-nums">{`${pct(readout[k] ?? 0)} %`}</span> : null}
            </label>
          )
        })}
        {!inks.some((i) => i.kind === 'spot') ? <p className="text-[10px] text-muted">{c.noSpots}</p> : null}
      </fieldset>
      <Check checked={out.grey} disabled={out.mode !== 'separations'} onChange={(grey) => editor.setOutput({ grey })}>
        {c.grey}
      </Check>
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`${id}-l`} className="text-[10px] text-muted">
          {c.limit}
        </label>
        <select id={`${id}-l`} className={FIELD} value={String(out.limit)} onChange={(e) => editor.setOutput({ limit: Number(e.currentTarget.value) })}>
          {INK_LIMITS.map((l) => (
            <option key={l} value={String(l)}>
              {`${pct(l)} %`}
            </option>
          ))}
        </select>
      </div>
      <Check checked={out.highlight} disabled={out.mode === 'off'} onChange={(highlight) => editor.setOutput({ highlight })}>
        {c.highlight}
      </Check>
      <div role="status" aria-live="polite" className="flex flex-col gap-0.5 text-[10px] leading-snug text-muted">
        {out.mode !== 'off' && editor.outputBusy ? <span>{c.rendering}</span> : null}
        {out.mode !== 'off' && stats ? (
          <>
            <span>{c.maxInk(pct(stats.max))}</span>
            <span>{stats.overShare > 0 ? c.over(`${Math.round(stats.overShare * 1000) / 10} %`, pct(stats.limit)) : c.within(pct(stats.limit))}</span>
            {stats.approximate ? <span className="text-ink">{c.approximateSeparations}</span> : null}
            {stats.reduced ? <span>{c.reduced}</span> : null}
          </>
        ) : null}
        {out.mode !== 'off' && readout ? (
          <span>{`${c.readout}: ${c.total(pct(readout.reduce((a, b) => a + b, 0)))}`}</span>
        ) : null}
      </div>
      <p className="text-[10px] leading-snug text-muted">{closing}</p>
    </Section>
  )
}
