import { useEffect, useRef, useState } from 'react'
import { RGB_WORKING_SPACES, type RgbWorkingSpace } from '@/lib/creative/services/colorManagement'
import { RENDERING_INTENTS, type RenderingIntent } from '@/lib/creative/services/icc'
import { projectProfiles } from '@/lib/creative/services/projectProfiles'
import { compositeSeparations, coverageStats, plateImage, totalInk, type Separations } from '@/lib/creative/services/separations'
import { applyProfileChange, planProfileChange, type ProfileChange, type ProfilePlan } from '@/lib/creative/modes/forge/editor/colorProfile'
import { forgeSeparations, separationEngine } from '@/lib/creative/modes/forge/editor/separations'
import { checkWorkingSpace } from '@/lib/creative/modes/forge/model/document'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { useProjectRecord } from '../paint/SwatchesPanel'
import { useForgeText } from './useForgeText'
import { ActionButton, PanelBody, SelectField, ToggleRow } from './forgeControls'
import { Footer, ForgeDialog } from './ForgeDialogs'

/**
 * Colour management in Forge's interface (28.10): assign and convert as two
 * dialogues that each say what they will do before they do it, the soft proof,
 * and the separations preview. Every word comes from the catalogue.
 */

const intentOptions = (words: Record<RenderingIntent, string>) => RENDERING_INTENTS.map((i) => ({ value: i, label: words[i] }))

/* ------------------------------------------------------------------ */
/* Assign and convert                                                  */
/* ------------------------------------------------------------------ */

export function ProfileDialog({ editor, kind, onClose }: { editor: ForgeEditor; kind: ProfileChange['kind']; onClose: () => void }) {
  const text = useForgeText()
  const t = text.profile
  const now = editor.payload?.color.rgb ?? 'srgb'
  const [to, setTo] = useState<RgbWorkingSpace>(RGB_WORKING_SPACES.find((s) => s !== now) ?? 'srgb')
  const [intent, setIntent] = useState<RenderingIntent>('relative')
  const [bpc, setBpc] = useState(true)
  const [plan, setPlan] = useState<ProfilePlan | null>(null)
  const [busy, setBusy] = useState(false)
  const change: ProfileChange = { kind, to, intent, bpc }

  // the plan is counted again whenever what it depends on changes, and said before anything runs
  useEffect(() => {
    let live = true
    setPlan(null)
    void planProfileChange(editor, { kind, to, intent, bpc }).then((p) => {
      if (live) setPlan(p)
    })
    return () => {
      live = false
    }
  }, [editor, kind, to, intent, bpc])

  const run = async () => {
    setBusy(true)
    const ok = await applyProfileChange(editor, change, kind === 'assign' ? t.history.assign : t.history.convert)
    setBusy(false)
    if (ok) onClose()
  }

  const lines: string[] = []
  if (plan) {
    if (kind === 'convert') {
      lines.push(plan.tiles ? t.rewrites(plan.layers, plan.tiles) : t.nothing)
      if (plan.clipped !== null) lines.push(plan.clipped > 0.0005 ? t.clips(Math.max(1, Math.round(plan.clipped * 100))) : t.clipsNone)
    } else lines.push(t.nothing)
    if (plan.adjustments) lines.push(t.adjustments(plan.adjustments))
    if (plan.fills) lines.push(t.fills(plan.fills))
    if (plan.linearOff) lines.push(t.linearOff)
    lines.push(t.oneStep)
  }

  return (
    <ForgeDialog title={kind === 'assign' ? t.assignTitle : t.convertTitle} onClose={onClose} width="30rem">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (to !== now && !busy) void run()
        }}
      >
        <p className="text-[12px] leading-snug text-ink">{kind === 'assign' ? t.assignWhat(text.spaces[now], text.spaces[to]) : t.convertWhat(text.spaces[now], text.spaces[to])}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
          <dt className="text-muted">{t.now}</dt>
          <dd className="text-ink">{text.spaces[now]}</dd>
        </dl>
        <SelectField label={t.target} value={to} options={RGB_WORKING_SPACES.map((s) => ({ value: s, label: text.spaces[s] }))} onChange={(v) => setTo(checkWorkingSpace(v))} />
        {kind === 'convert' && (
          <>
            <SelectField label={t.intent} value={intent} options={intentOptions(t.intents)} onChange={(v) => setIntent(RENDERING_INTENTS.find((i) => i === v) ?? 'relative')} />
            <ToggleRow label={t.bpc} on={bpc} onChange={setBpc} />
          </>
        )}
        <div role="status" aria-live="polite" className="flex min-h-[3rem] flex-col gap-1 rounded-md border border-bord bg-panel2 p-2 text-[12px] leading-snug text-ink">
          {to === now ? <p>{t.same}</p> : plan ? lines.map((l) => <p key={l}>{l}</p>) : <p className="text-muted">{t.counting}</p>}
        </div>
        <Footer cancel={text.newImage.cancel} apply={kind === 'assign' ? t.applyAssign : t.applyConvert} onCancel={onClose} onApply={() => undefined} disabled={to === now || !plan || busy} />
      </form>
    </ForgeDialog>
  )
}

/* ------------------------------------------------------------------ */
/* The Document panel's colour section                                 */
/* ------------------------------------------------------------------ */

export function DocumentColourSection({ editor, readOnly, openDialog }: { editor: ForgeEditor; readOnly: boolean; openDialog: (kind: 'assignProfile' | 'convertProfile') => void }) {
  const text = useForgeText()
  const t = text.profile
  const space = editor.payload?.color.rgb ?? 'srgb'
  return (
    <div className="flex flex-col gap-1">
      <p className="px-2 text-[10px] leading-snug text-muted">{space === 'srgb' ? t.displayNoteSrgb : t.displayNote}</p>
      <ActionButton label={t.assign} onClick={() => !readOnly && openDialog('assignProfile')} />
      <ActionButton label={t.convert} onClick={() => !readOnly && openDialog('convertProfile')} />
    </div>
  )
}

/* ------------------------------------------------------------------ */
/* Soft proof                                                          */
/* ------------------------------------------------------------------ */

export function ForgeProofPanel({ editor, openDialog }: { editor: ForgeEditor; openDialog: (kind: 'separations') => void }) {
  const text = useForgeText()
  const t = text.profile
  const file = useRef<HTMLInputElement>(null)
  const [message, setMessage] = useState<string | null>(null)
  const list = useProjectRecord(projectProfiles, editor.projectId)
  // the project's profiles are read into this window's registry, as Trace's are
  useEffect(() => {
    void projectProfiles.activate(editor.projectId).then(() => editor.setProof({}))
  }, [editor])
  const outputs = list.filter((p) => p.space === 'CMYK' || p.deviceClass === 'output')
  const proof = editor.proof

  const add = async (f: File) => {
    const added = await projectProfiles.add(editor.projectId, await f.arrayBuffer(), f.name)
    if (added.ok) {
      editor.setProof({ profileId: added.profile.id })
      setMessage(null)
    } else setMessage(t.refused)
  }

  return (
    <PanelBody label={t.proofTitle}>
      <p className="text-[10px] leading-snug text-muted">{t.proofHint}</p>
      {outputs.length ? (
        <SelectField
          label={t.outputProfile}
          value={proof.profileId ?? ''}
          options={[{ value: '', label: t.none }, ...outputs.map((p) => ({ value: p.id, label: p.name }))]}
          onChange={(v) => editor.setProof({ profileId: v || null, on: v ? proof.on : false, gamut: v ? proof.gamut : false })}
        />
      ) : (
        <p className="text-[11px] leading-snug text-ink">{t.noProfiles}</p>
      )}
      <ActionButton label={t.addProfile} onClick={() => file.current?.click()} />
      <input
        ref={file}
        type="file"
        accept=".icc,.icm"
        hidden
        aria-label={t.addProfile}
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) void add(f)
        }}
      />
      {message && (
        <p role="alert" className="text-[11px] text-ink">
          {message}
        </p>
      )}
      <ToggleRow label={t.proofColours} on={proof.on && !!proof.profileId} onChange={(on) => proof.profileId && editor.setProof({ on })} />
      <ToggleRow label={t.gamutWarning} on={proof.gamut && !!proof.profileId} onChange={(on) => proof.profileId && editor.setProof({ gamut: on })} />
      <p className="-mt-2 text-[10px] leading-snug text-muted">{t.gamutHint}</p>
      <SelectField label={t.intent} value={proof.intent} options={intentOptions(t.intents)} onChange={(v) => editor.setProof({ intent: RENDERING_INTENTS.find((i) => i === v) ?? 'relative' })} />
      <ToggleRow label={t.bpc} on={proof.bpc} onChange={(bpc) => editor.setProof({ bpc })} />
      <ToggleRow label={t.paper} on={proof.paper} onChange={(paper) => editor.setProof({ paper })} />
      <ActionButton label={t.separations} onClick={() => openDialog('separations')} />
    </PanelBody>
  )
}

/* ------------------------------------------------------------------ */
/* Separations preview                                                 */
/* ------------------------------------------------------------------ */

const LIMITS = [240, 260, 280, 300, 320] as const
type View = 'all' | 'c' | 'm' | 'y' | 'k' | 'total'

/** Total ink as grey, hatched where it is over the limit: a shape, so it reads without colour. */
function totalImage(sep: Separations, limit: number): Uint8ClampedArray {
  const total = totalInk(sep)
  const out = new Uint8ClampedArray(sep.width * sep.height * 4)
  for (let y = 0; y < sep.height; y++) {
    for (let x = 0; x < sep.width; x++) {
      const i = y * sep.width + x
      const over = total[i] > limit / 100 + 0.005
      const v = over ? ((x + y) % 6 < 3 ? 0 : 255) : Math.round(255 * (1 - Math.min(1, total[i] / 4)))
      out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v
      out[i * 4 + 3] = 255
    }
  }
  return out
}

export function SeparationsDialog({ editor, onClose }: { editor: ForgeEditor; onClose: () => void }) {
  const text = useForgeText()
  const t = text.profile
  const list = useProjectRecord(projectProfiles, editor.projectId)
  const proof = editor.proof
  const chosen = list.find((p) => p.id === proof.profileId)
  const [sep, setSep] = useState<Separations | null>(null)
  const [progress, setProgress] = useState(0)
  const [view, setView] = useState<View>('all')
  const [limit, setLimit] = useState<number>(300)
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!chosen) return
    const controller = new AbortController()
    setSep(null)
    setProgress(0)
    void forgeSeparations(editor, { profileId: chosen.id, profileName: chosen.name, intent: proof.intent, bpc: proof.bpc }, { signal: controller.signal, progress: setProgress }).then((s) => {
      if (!controller.signal.aborted) setSep(s)
    })
    return () => controller.abort()
  }, [editor, chosen, proof.intent, proof.bpc])

  const rgb = editor.payload?.color.rgb ?? 'srgb'
  const stats = sep ? coverageStats(totalInk(sep), limit / 100) : null

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d')
    if (!sep || !ctx || !chosen) return
    const engine = separationEngine(rgb, { profileId: chosen.id, profileName: chosen.name, intent: proof.intent, bpc: proof.bpc })
    const index = { c: 0, m: 1, y: 2, k: 3 }
    const pixels = view === 'all' ? compositeSeparations(sep, engine) : view === 'total' ? totalImage(sep, limit) : plateImage(sep, index[view], engine, true)
    ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), sep.width, sep.height), 0, 0)
  }, [sep, view, limit, chosen, rgb, proof.intent, proof.bpc])

  const views: View[] = ['all', 'c', 'm', 'y', 'k', 'total']
  return (
    <ForgeDialog title={t.sepTitle} onClose={onClose} width="44rem">
      <div className="flex flex-col gap-3">
        <p className="text-[12px] leading-snug text-ink">{t.sepNote}</p>
        {!chosen ? (
          <p className="text-[12px] text-ink">{t.noProfile}</p>
        ) : (
          <>
            <p className="text-[11px] text-muted">{t.banner(chosen.name)}</p>
            <div className="flex flex-wrap items-end gap-3">
              <SelectField label={t.view} value={view} options={views.map((v) => ({ value: v, label: t.plates[v] }))} onChange={(v) => setView(views.find((x) => x === v) ?? 'all')} />
              <SelectField label={t.limit} value={String(limit)} options={LIMITS.map((l) => ({ value: String(l), label: `${l}%` }))} onChange={(v) => setLimit(Number(v))} />
            </div>
            <div className="flex min-h-[8rem] items-center justify-center overflow-auto rounded-md border border-bord bg-panel2 p-2">
              {sep ? <canvas ref={canvas} width={sep.width} height={sep.height} role="img" aria-label={t.plateLabel(t.plates[view])} className="max-h-[22rem] max-w-full" /> : <p className="text-[12px] text-muted">{t.preparing(Math.round(progress * 100))}</p>}
            </div>
            {stats && (
              <p role="status" className="text-[12px] leading-snug text-ink">
                {t.mostInk(Math.round(stats.max * 100), limit, Math.round(stats.overShare * 100))}
              </p>
            )}
          </>
        )}
        <footer className="flex justify-end pt-1">
          <button type="button" className="h-8 cursor-pointer rounded-md px-3 text-[12px] font-medium text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" onClick={onClose}>
            {t.close}
          </button>
        </footer>
      </div>
    </ForgeDialog>
  )
}
