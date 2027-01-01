import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { IcX } from '@/components/Icons'
import { useFocusTrap } from '@/lib/ui/focusTrap'
import { MAX_CANVAS_SIDE } from '@/lib/creative/modes/forge/model/types'
import { checkWorkingSpace, validSide, type BackgroundFill, type NewDocumentOptions } from '@/lib/creative/modes/forge/model/document'
import { RGB_WORKING_SPACES, type RgbWorkingSpace } from '@/lib/creative/services/colorManagement'
import { RESAMPLINGS, DEFAULT_RESAMPLING, type Resampling } from '@/lib/creative/modes/forge/raster/resample'
import type { CanvasAnchor, ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { creativeJobs } from '@/lib/creative/perf/jobs'
import { contentAwareFillSelection } from '@/lib/creative/modes/forge/editor/retouching'
import { listLinkables, placeLinked, resolverFor, type Linkable, type LinkTarget } from '@/lib/creative/modes/forge/editor/linkedObjects'
import { placementCycle } from '@/lib/creative/modes/forge/interop/projectLinks'
import { publishToLibrary } from '@/lib/creative/modes/forge/interop/publish'
import { kindWords, linkWords } from './ForgeLayerKindPanels'
import { finishPlacement, PLACE_HOWS, readPlaceHow, writePlaceHow, type PlaceHow } from '@/lib/creative/modes/forge/editor/placement'
import { useForgeText } from './useForgeText'
import { NumberField, Row, SelectField, ToggleRow } from './forgeControls'

/**
 * Forge's dialogues (28.1): a new image, the canvas's size and the image's
 * size — the last two separate on purpose, each saying what it does to the
 * pixels before it is run (#159: "Canvas size versus image size is never
 * confused in the UI").
 */

const BUTTON = 'h-8 cursor-pointer rounded-md px-3 text-[12px] font-medium focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50'

export function ForgeDialog({ title, onClose, children, width = '24rem' }: { title: string; onClose: () => void; children: ReactNode; width?: string }) {
  const text = useForgeText()
  const titleId = useId()
  const surface = useRef<HTMLDivElement>(null)
  useFocusTrap({ open: true, surface })
  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-black/30 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        ref={surface}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{ width }}
        className="flex max-w-full flex-col gap-3 rounded-lg border border-bord bg-panel p-4 shadow-xl"
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation()
            onClose()
          }
        }}
      >
        <header className="flex items-center gap-2">
          <h2 id={titleId} className="min-w-0 flex-1 truncate text-[14px] font-semibold text-ink">
            {title}
          </h2>
          <button type="button" className="cursor-pointer rounded p-1 text-muted hover:text-ink focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none" aria-label={text.newImage.cancel} onClick={onClose}>
            <IcX size={13} />
          </button>
        </header>
        {children}
      </div>
    </div>,
    document.body,
  )
}

export function Footer({ cancel, apply, onCancel, onApply, disabled }: { cancel: string; apply: string; onCancel: () => void; onApply: () => void; disabled?: boolean }) {
  return (
    <footer className="flex justify-end gap-2 pt-1">
      <button type="button" className={`${BUTTON} text-ink hover:bg-panel2`} onClick={onCancel}>
        {cancel}
      </button>
      <button type="submit" className={`${BUTTON} bg-[var(--active-fill)] text-[var(--on-active-fill)] hover:opacity-90`} disabled={disabled} onClick={onApply}>
        {apply}
      </button>
    </footer>
  )
}

/* ------------------------------------------------------------------ */
/* New image                                                           */
/* ------------------------------------------------------------------ */

const PRESETS = {
  hd: { width: 1920, height: 1080, ppi: 72 },
  uhd: { width: 3840, height: 2160, ppi: 72 },
  a4: { width: 2480, height: 3508, ppi: 300 },
  square: { width: 2048, height: 2048, ppi: 72 },
  poster: { width: 8000, height: 8000, ppi: 300 },
} as const

export function NewImageDialog({ onCreate, onClose }: { onCreate: (options: Partial<NewDocumentOptions>) => void; onClose: () => void }) {
  const text = useForgeText()
  const n = text.newImage
  const [width, setWidth] = useState(1920)
  const [height, setHeight] = useState(1080)
  const [ppi, setPpi] = useState(72)
  const [depth, setDepth] = useState<8 | 16>(8)
  const [rgb, setRgb] = useState<RgbWorkingSpace>('srgb')
  const [background, setBackground] = useState<Exclude<BackgroundFill, readonly [number, number, number]>>('white')
  const valid = validSide(width) && validSide(height)
  const mb = Math.round((width * height * 4 * (depth === 16 ? 2 : 1)) / (1024 * 1024))
  return (
    <ForgeDialog title={n.title} onClose={onClose}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) onCreate({ width, height, ppi, depth, rgb, background })
        }}
      >
        <SelectField
          label={n.presets}
          value=""
          options={[{ value: '', label: '—' }, ...Object.keys(PRESETS).map((k) => ({ value: k, label: n.preset[k as keyof typeof PRESETS] }))]}
          onChange={(k) => {
            const pr = PRESETS[k as keyof typeof PRESETS]
            if (!pr) return
            setWidth(pr.width)
            setHeight(pr.height)
            setPpi(pr.ppi)
          }}
        />
        <Row>
          <NumberField label={n.width} value={width} unit={n.px} min={1} max={MAX_CANVAS_SIDE} onChange={(v) => setWidth(Math.round(v))} />
          <NumberField label={n.height} value={height} unit={n.px} min={1} max={MAX_CANVAS_SIDE} onChange={(v) => setHeight(Math.round(v))} />
        </Row>
        <Row>
          <NumberField label={n.resolution} value={ppi} unit={n.ppi} min={1} max={2400} onChange={(v) => setPpi(Math.max(1, Math.round(v)))} />
          <SelectField label={n.depth} value={String(depth)} options={[{ value: '8', label: n.depth8 }, { value: '16', label: n.depth16 }]} onChange={(v) => setDepth(v === '16' ? 16 : 8)} />
        </Row>
        <Row>
          <SelectField label={n.space} value={rgb} options={RGB_WORKING_SPACES.map((s) => ({ value: s, label: text.spaces[s] }))} onChange={(v) => setRgb(checkWorkingSpace(v))} />
          <SelectField
            label={n.background}
            value={background}
            options={[
              { value: 'white', label: n.white },
              { value: 'black', label: n.black },
              { value: 'transparent', label: n.transparent },
            ]}
            onChange={(v) => setBackground(v === 'black' ? 'black' : v === 'transparent' ? 'transparent' : 'white')}
          />
        </Row>
        <p className={`text-[11px] ${valid ? 'text-muted' : 'font-medium text-ink'}`} role={valid ? undefined : 'alert'}>
          {valid ? n.memory(mb) : n.tooLarge(MAX_CANVAS_SIDE)}
        </p>
        <Footer cancel={n.cancel} apply={n.create} onCancel={onClose} onApply={() => undefined} disabled={!valid} />
      </form>
    </ForgeDialog>
  )
}

/* ------------------------------------------------------------------ */
/* Canvas size                                                         */
/* ------------------------------------------------------------------ */

const ANCHORS: readonly CanvasAnchor[] = [
  [0, 0],
  [0.5, 0],
  [1, 0],
  [0, 0.5],
  [0.5, 0.5],
  [1, 0.5],
  [0, 1],
  [0.5, 1],
  [1, 1],
]

/* ------------------------------------------------------------------ */
/* Place linked                                                        */
/* ------------------------------------------------------------------ */

/**
 * Choose what a linked smart object shows (28.3): another document of the
 * project, or an image file in its library. Drawn once, here, through the
 * owner's render provider; the layer is placed and the dialogue closes, or says
 * why it could not and stays.
 */
export function PlaceLinkedDialog({ editor, onClose }: { editor: ForgeEditor; onClose: () => void }) {
  const text = useForgeText()
  const d = text.layerKinds.link
  const [items, setItems] = useState<Linkable[] | null>(null)
  const [choice, setChoice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  // how it arrives: asked every time, and what was chosen last is what is offered first (28.11)
  const [how, setHow] = useState<PlaceHow>(() => readPlaceHow(editor.projectId))
  const pl = text.vector.place
  useEffect(() => {
    let alive = true
    void listLinkables(editor.projectId, editor.documentId).then((list) => alive && setItems(list))
    return () => {
      alive = false
    }
  }, [editor])
  const picked = items?.find((i) => `${i.type}:${i.id}` === choice)
  const group = (type: Linkable['type'], title: string) => {
    const list = (items ?? []).filter((i) => i.type === type)
    if (!list.length) return null
    return (
      <fieldset className="flex flex-col gap-1">
        <legend className="text-[10px] font-medium text-muted">{title}</legend>
        {list.map((i) => (
          <label key={`${i.type}:${i.id}`} className="flex cursor-pointer items-center gap-2 rounded-md px-1 py-1 text-[12px] text-ink hover:bg-panel2">
            <input type="radio" name="linkable" checked={choice === `${i.type}:${i.id}`} onChange={() => setChoice(`${i.type}:${i.id}`)} className="accent-accent" />
            <span className="min-w-0 flex-1 truncate">{i.name}</span>
            <span className="text-[10px] text-muted">{i.kind}</span>
          </label>
        ))}
      </fieldset>
    )
  }
  return (
    <ForgeDialog title={d.title} onClose={onClose}>
      <p className="text-[11px] leading-snug text-muted">{d.explain}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (!picked || busy) return
          setBusy(true)
          setError('')
          const target: LinkTarget = picked.type === 'asset' ? { type: 'asset', assetId: picked.id, title: picked.name } : { type: 'document', documentId: picked.id, documentKind: picked.kind, title: picked.name }
          // a loop is refused here, with the chain it would make: by the time it is a render it is a document somebody has saved (25.6)
          // (a project that cannot be read does not stop a placement: there is nothing to say a loop from)
          void placementCycle(editor.projectId, editor.documentId, target)
            .catch(() => null)
            .then(async (chain) => {
              if (chain) {
                setBusy(false)
                setError(d.cycle(picked.name, chain.join(' → ')))
                return
              }
              const r = await resolverFor()(target, 1)
              if (r.status !== 'ok') {
                setBusy(false)
                setError(d.couldNot[r.status])
                return
              }
              const id = await placeLinked(editor, target, r.rendition, linkWords(text))
              if (id) {
                writePlaceHow(editor.projectId, how)
                await finishPlacement(editor, id, how, linkWords(text), kindWords(text))
                onClose()
              } else {
                setBusy(false)
                setError(d.couldNot.failed)
              }
            })
        }}
      >
        <div className="flex max-h-64 flex-col gap-3 overflow-y-auto">
          {items === null ? <p className="text-[11px] text-muted">{d.loading}</p> : items.length === 0 ? <p className="text-[11px] text-muted">{d.none}</p> : null}
          {group('document', d.documents)}
          {group('asset', d.files)}
        </div>
        <fieldset className="flex flex-col gap-1">
          <legend className="text-[10px] font-medium text-muted">{pl.how}</legend>
          {PLACE_HOWS.map((h) => (
            <label key={h} className="flex cursor-pointer items-start gap-2 rounded-md px-1 py-1 text-[12px] text-ink hover:bg-panel2">
              <input type="radio" name="placeHow" checked={how === h} onChange={() => setHow(h)} className="mt-0.5 accent-accent" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span>{pl[h]}</span>
                <span className="text-[10px] leading-snug text-muted">{pl[`${h}Hint` as 'linkHint' | 'embedHint' | 'rasterizeHint']}</span>
              </span>
            </label>
          ))}
          <p className="px-1 text-[10px] text-muted">{pl.remembered}</p>
        </fieldset>
        {busy && (
          <p role="status" className="text-[11px] text-muted">
            {d.placing}
          </p>
        )}
        {error && (
          <p role="alert" className="text-[11px] text-ink">
            {error}
          </p>
        )}
        <Footer cancel={d.cancel} apply={d.place} onCancel={onClose} onApply={() => undefined} disabled={!picked || busy} />
      </form>
    </ForgeDialog>
  )
}

/**
 * Publish the picture to the project's library (28.14): the one place it is explained what that does —
 * a PNG at the picture's own depth, profile and resolution, a new version each time it has changed —
 * and the one place the result is said, with the version it made.
 */
export function PublishDialog({ editor, onClose }: { editor: ForgeEditor; onClose: () => void }) {
  const text = useForgeText()
  const d = text.interop.publish
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState('')
  const [error, setError] = useState('')
  return (
    <ForgeDialog title={d.title} onClose={onClose}>
      <p className="text-[11px] leading-snug text-muted">{d.explain}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (busy) return
          setBusy(true)
          setDone('')
          setError('')
          void publishToLibrary(editor).then((r) => {
            setBusy(false)
            if (r.status === 'ok') setDone((r.changed ? d.done : d.unchanged)(r.name, r.version))
            else setError(r.status === 'too-large' ? d.tooLarge : d.failed)
          })
        }}
      >
        {busy && (
          <p role="status" className="text-[11px] text-muted">
            {d.working}
          </p>
        )}
        {done && (
          <p role="status" className="text-[11px] text-ink">
            {done}
          </p>
        )}
        {error && (
          <p role="alert" className="text-[11px] text-ink">
            {error}
          </p>
        )}
        <Footer cancel={d.close} apply={d.publish} onCancel={onClose} onApply={() => undefined} disabled={busy} />
      </form>
    </ForgeDialog>
  )
}

export function CanvasSizeDialog({ editor, onClose }: { editor: ForgeEditor; onClose: () => void }) {
  const text = useForgeText()
  const c = text.canvasSize
  const p = editor.payload
  const [width, setWidth] = useState(p?.canvas.width ?? 1)
  const [height, setHeight] = useState(p?.canvas.height ?? 1)
  const [relative, setRelative] = useState(false)
  const [anchor, setAnchor] = useState(4)
  const [busy, setBusy] = useState(false)
  if (!p) return null
  const w = relative ? p.canvas.width + width : width
  const h = relative ? p.canvas.height + height : height
  const valid = validSide(w) && validSide(h)
  return (
    <ForgeDialog title={c.title} onClose={onClose}>
      <p className="text-[11px] leading-snug text-muted">{c.explain}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid || busy) return
          setBusy(true)
          void editor.resizeCanvas(w, h, ANCHORS[anchor]).finally(onClose)
        }}
      >
        <ToggleRow
          label={c.relative}
          on={relative}
          onChange={(on) => {
            setRelative(on)
            setWidth(on ? 0 : p.canvas.width)
            setHeight(on ? 0 : p.canvas.height)
          }}
        />
        <Row>
          <NumberField label={c.width} value={width} unit="px" onChange={(v) => setWidth(Math.round(v))} />
          <NumberField label={c.height} value={height} unit="px" onChange={(v) => setHeight(Math.round(v))} />
        </Row>
        <fieldset className="flex flex-col gap-1">
          <legend className="text-[10px] font-medium text-muted">{c.anchor}</legend>
          <div className="grid w-fit grid-cols-3 gap-1" role="radiogroup" aria-label={c.anchor}>
            {ANCHORS.map((_, i) => (
              <button
                key={i}
                type="button"
                role="radio"
                aria-checked={anchor === i}
                aria-label={c.anchorAt(c.anchors[i])}
                onClick={() => setAnchor(i)}
                className={`h-6 w-6 cursor-pointer rounded border focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${anchor === i ? 'border-accent bg-accent' : 'border-bord bg-panel2 hover:bg-bord'}`}
              />
            ))}
          </div>
        </fieldset>
        <p className="text-[11px] text-muted tabular-nums" aria-live="polite">
          {w} × {h} px
        </p>
        <Footer cancel={c.cancel} apply={c.apply} onCancel={onClose} onApply={() => undefined} disabled={!valid || busy} />
      </form>
    </ForgeDialog>
  )
}

/* ------------------------------------------------------------------ */
/* Image size                                                          */
/* ------------------------------------------------------------------ */

export function ImageSizeDialog({ editor, onClose }: { editor: ForgeEditor; onClose: () => void }) {
  const text = useForgeText()
  const s = text.imageSize
  const p = editor.payload
  const [width, setWidth] = useState(p?.canvas.width ?? 1)
  const [height, setHeight] = useState(p?.canvas.height ?? 1)
  const [ppi, setPpi] = useState(p?.canvas.ppi ?? 72)
  const [keep, setKeep] = useState(true)
  const [method, setMethod] = useState<Resampling>(DEFAULT_RESAMPLING.imageSize)
  const [progress, setProgress] = useState<number | null>(null)
  if (!p) return null
  const ratio = p.canvas.width / p.canvas.height
  const valid = validSide(width) && validSide(height)
  return (
    <ForgeDialog title={s.title} onClose={onClose}>
      <p className="text-[11px] leading-snug text-muted">{s.explain}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (!valid || progress !== null) return
          setProgress(0)
          void editor.resizeImage(width, height, method, ppi, (f) => setProgress(f)).finally(onClose)
        }}
      >
        <Row>
          <NumberField
            label={s.width}
            value={width}
            unit="px"
            onChange={(v) => {
              const w = Math.round(v)
              setWidth(w)
              if (keep) setHeight(Math.max(1, Math.round(w / ratio)))
            }}
          />
          <NumberField
            label={s.height}
            value={height}
            unit="px"
            onChange={(v) => {
              const h = Math.round(v)
              setHeight(h)
              if (keep) setWidth(Math.max(1, Math.round(h * ratio)))
            }}
          />
        </Row>
        <ToggleRow label={s.keep} on={keep} onChange={setKeep} />
        <Row>
          <NumberField label={s.resolution} value={ppi} unit="ppi" min={1} max={2400} onChange={(v) => setPpi(Math.max(1, Math.round(v)))} />
          <SelectField label={s.resample} value={method} options={RESAMPLINGS.map((m) => ({ value: m, label: s.methods[m] }))} onChange={(v) => setMethod(v as Resampling)} />
        </Row>
        {progress !== null && (
          <div className="flex flex-col gap-1" role="status">
            <span className="text-[11px] text-muted">{s.working}</span>
            <progress className="h-1 w-full" value={progress} max={1} />
          </div>
        )}
        <Footer cancel={s.cancel} apply={s.apply} onCancel={onClose} onApply={() => undefined} disabled={!valid || progress !== null} />
      </form>
    </ForgeDialog>
  )
}

/* ------------------------------------------------------------------ */
/* Select › Modify, Colour range (28.2)                                */
/* ------------------------------------------------------------------ */

/** One number for a selection command: a radius in pixels, or a border's width. */
export function ModifySelectionDialog({ title, label, initial, onApply, onClose }: { title: string; label: string; initial: number; onApply: (value: number) => void; onClose: () => void }) {
  const text = useForgeText()
  const [value, setValue] = useState(initial)
  const valid = Number.isFinite(value) && value > 0 && value <= 500
  return (
    <ForgeDialog title={title} onClose={onClose} width="18rem">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) onApply(value)
        }}
      >
        <NumberField label={label} value={value} unit="px" min={1} max={500} onChange={setValue} />
        <Footer cancel={text.modify.cancel} apply={text.modify.apply} onCancel={onClose} onApply={() => undefined} disabled={!valid} />
      </form>
    </ForgeDialog>
  )
}

/** Select › Colour range: pixels near the foreground colour, by a fuzziness in levels. */
export function ColorRangeDialog({ onApply, onClose }: { onApply: (fuzziness: number) => void; onClose: () => void }) {
  const text = useForgeText()
  const c = text.colorRange
  const [fuzz, setFuzz] = useState(40)
  return (
    <ForgeDialog title={c.title} onClose={onClose} width="20rem">
      <p className="text-[11px] leading-snug text-muted">{c.explain}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          onApply(fuzz)
        }}
      >
        <NumberField label={c.fuzziness} value={fuzz} min={1} max={255} onChange={(v) => setFuzz(Math.min(255, Math.max(1, Math.round(v))))} />
        <Footer cancel={c.cancel} apply={c.apply} onCancel={onClose} onApply={() => undefined} />
      </form>
    </ForgeDialog>
  )
}

/* ------------------------------------------------------------------ */
/* Content-aware fill, frequency separation (28.7)                     */
/* ------------------------------------------------------------------ */

/**
 * Edit › Content-aware fill: the sampling area and where the result goes,
 * then the fill as a background job — progress shown, cancellable, nothing
 * written if cancelled (#165).
 */
export function ContentAwareFillDialog({ editor, onClose }: { editor: ForgeEditor; onClose: () => void }) {
  const text = useForgeText()
  const f = text.retouch.fill
  const [band, setBand] = useState(editor.retouch.fillBand)
  const [output, setOutput] = useState(editor.retouch.fillOutput)
  const [state, setState] = useState<{ kind: 'idle' } | { kind: 'running'; fraction: number } | { kind: 'failed' | 'cancelled' }>({ kind: 'idle' })
  const running = state.kind === 'running'
  const label = 'forge.retouch.fill.title'
  const run = async () => {
    editor.setRetouch({ fillBand: band, fillOutput: output })
    setState({ kind: 'running', fraction: 0 })
    const done = await creativeJobs.run({ labelKey: label, modeId: 'forge', documentId: editor.documentId }, async ({ report, signal }) => {
      await contentAwareFillSelection(
        editor,
        text.retouch.history,
        (fraction) => {
          report({ fraction })
          setState({ kind: 'running', fraction })
        },
        signal,
      )
    })
    if (done.state === 'done') onClose()
    else setState({ kind: done.state === 'cancelled' ? 'cancelled' : 'failed' })
  }
  const cancel = () => {
    if (!running) return onClose()
    for (const j of creativeJobs.active()) if (j.labelKey === label && j.documentId === editor.documentId) creativeJobs.cancel(j.id)
  }
  return (
    <ForgeDialog title={f.title} onClose={cancel} width="22rem">
      <p className="text-[11px] leading-snug text-muted">{f.explain}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (!running) void run()
        }}
      >
        <NumberField label={f.band} value={band} unit="px" min={8} max={1000} onChange={(v) => setBand(Math.min(1000, Math.max(8, Math.round(v) || 8)))} />
        <SelectField label={f.output} value={output} options={(['newLayer', 'current'] as const).map((o) => ({ value: o, label: f.outputs[o] }))} onChange={(v) => setOutput(v === 'current' ? 'current' : 'newLayer')} />
        {running && (
          <div className="flex flex-col gap-1" role="status" aria-live="polite">
            <div className="flex justify-between text-[11px] text-muted">
              <span>{f.working}</span>
              <span className="tabular-nums">{Math.round(state.fraction * 100)} %</span>
            </div>
            <progress className="h-1.5 w-full accent-accent" max={1} value={state.fraction} aria-label={f.working} />
          </div>
        )}
        {(state.kind === 'failed' || state.kind === 'cancelled') && (
          <p role="alert" className="text-[11px] text-muted">
            {state.kind === 'failed' ? f.failed : f.cancelled}
          </p>
        )}
        <Footer cancel={f.cancel} apply={f.run} onCancel={cancel} onApply={() => undefined} disabled={running} />
      </form>
    </ForgeDialog>
  )
}

/** Layer › Separate frequencies: the blur radius that divides tone from texture. */
export function FrequencyDialog({ onApply, onClose }: { onApply: (radius: number) => void; onClose: () => void }) {
  const text = useForgeText()
  const f = text.retouch.frequency
  const [radius, setRadius] = useState(6)
  const valid = Number.isFinite(radius) && radius > 0 && radius <= 200
  return (
    <ForgeDialog title={f.title} onClose={onClose} width="22rem">
      <p className="text-[11px] leading-snug text-muted">{f.explain}</p>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault()
          if (valid) onApply(radius)
        }}
      >
        <NumberField label={f.radius} value={radius} unit="px" min={1} max={200} onChange={setRadius} />
        <Footer cancel={f.cancel} apply={f.run} onCancel={onClose} onApply={() => undefined} disabled={!valid} />
      </form>
    </ForgeDialog>
  )
}
