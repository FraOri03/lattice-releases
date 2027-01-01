import { useEffect, useMemo, useRef, useState } from 'react'
import type { JSONContent } from '@tiptap/core'
import type { HotspotComponent, ImageComponent, MapComponent, PitchBody, PitchScene, TextComponent } from '@/lib/pitch/model'
import { sceneStateAt, type ResolvedComponent } from '@/lib/pitch/steps'
import { renderScene } from '@/lib/pitch/runtime/render'
import type { LiveNode } from '@/lib/pitch/runtime/maps'
import { entryState, scrubScene, type Scrub } from '@/lib/pitch/scrub'
import { sceneClock } from '@/lib/pitch/timeline'
import { timelineCopy } from '@/lib/i18n/pitchTimelineMessages'
import { provideLand } from '@/lib/pitch/runtime/world'
import { LAND_110M } from '@/lib/pitch/runtime/worldLand'
import { loadDeckFonts } from '@/lib/pitch/runtime/fonts'
import { STAGE_CSS } from '@/lib/pitch/runtime/styles'
import { resolveAppAsset } from '@/lib/pitch/appAssets'
import type { PitchCopy } from '@/lib/i18n/pitchMessages'
import { editCopy } from '@/lib/i18n/pitchEditMessages'
import { useLocale } from '@/lib/i18n'
import { StageTextEditor } from './StageTextEditor'
import { HotspotOverlay, MapOverlay, type StagePatch } from './StageOverlays'
import { CropOverlay } from './CropOverlay'

/**
 * The editing stage (43.6).
 *
 * The scene is drawn by the runtime's own renderer — the very code that plays
 * the exported file — inside a shadow root, so the deck's CSS and the app's
 * never meet. Over it sits a React layer of boxes, one per component at the
 * current step, that does selection, dragging and resizing in stage pixels.
 * Components hidden at this step stay selectable as dashed outlines: the
 * editor shows what is there, the runtime what is shown.
 *
 * After 43 a double-click edits a component where it stands: a text's words
 * (`StageTextEditor`), a map's markers and camera, a picture's hotspots
 * (`StageOverlays`), a picture's crop (`CropOverlay`). The workspace holds
 * which one, as `editing`.
 */

// the stage draws globes with their continents (a deck's page carries them only when it needs them)
provideLand(LAND_110M)

/** The component types a double-click edits on the stage. */
export const STAGE_EDITABLE = new Set(['text', 'map', 'hotspot', 'image'])

export interface StageRect {
  x: number
  y: number
  w: number
  h: number
}

type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']
const SNAP = 8

interface Drag {
  kind: 'move' | 'resize' | 'marquee'
  handle?: Handle
  startX: number
  startY: number
  ids: string[]
  origin?: StageRect
  moved: boolean
}

export interface PitchStageProps {
  body: PitchBody
  scene: PitchScene
  step: number
  scale: number
  selected: Set<string>
  readOnly: boolean
  tx: PitchCopy
  onSelect: (ids: string[], additive: boolean) => void
  /** a drag in progress (`final` false) or ended */
  onMove: (ids: string[], dx: number, dy: number, final: boolean) => void
  onResize: (id: string, rect: StageRect, final: boolean) => void
  /** the component edited on the stage, if any (after 43) */
  editing: string | null
  /** start editing a component on the stage, from a double-click at `at` (client pixels) */
  onEdit: (id: string, at?: { x: number; y: number }) => void
  onEndEdit: () => void
  /** a change made on the stage: a map's or a hotspot's points */
  onPatch: (id: string, ...args: Parameters<StagePatch>) => void
  onSeal: () => void
  /** a text's words, edited on the stage */
  onText: (id: string, doc: JSONContent) => void
  /** where the double-click that started a text edit landed */
  editAt?: { x: number; y: number }
  /** the timeline's playhead, when it is previewing a moment between steps (after 43) */
  frame?: { ms: number; playing: boolean } | null
  /** leave the preview for editing */
  onExitFrame?: () => void
}

export function PitchStage({ body, scene, step, scale, selected, readOnly, tx, onSelect, onMove, onResize, editing, onEdit, onEndEdit, onPatch, onSeal, onText, editAt, frame, onExitFrame }: PitchStageProps) {
  const locale = useLocale()
  const etx = editCopy[locale]
  const previewing = frame != null
  const scrub = useRef<Scrub | null>(null)
  const host = useRef<HTMLDivElement>(null)
  const mount = useRef<HTMLDivElement | null>(null)
  const layer = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [marquee, setMarquee] = useState<StageRect | null>(null)
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({})

  const state = useMemo(() => sceneStateAt(scene, step), [scene, step])
  const edited = editing ? state.find((c) => c.id === editing) : undefined
  const editingText = edited?.type === 'text' ? edited.id : null
  const { w: W, h: H } = body.stage

  // one shadow root per stage, holding the runtime's CSS and the scene
  useEffect(() => {
    const el = host.current
    if (!el || mount.current) return
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = `${STAGE_CSS}:host{all:initial;display:block;position:absolute;inset:0}.pscene{pointer-events:none}`
    const box = document.createElement('div')
    box.style.cssText = 'position:absolute;inset:0;overflow:hidden'
    root.replaceChildren(style, box)
    mount.current = box
  }, [])

  useEffect(() => {
    const box = mount.current
    if (!box || previewing) return
    const ctx = {
      doc: document,
      body,
      resolveAsset: (id: string) => resolveAppAsset(body.assets[id]),
      still: false,
      // a redraw per edit: no GL map that would never be released
      live: false,
    }
    void loadDeckFonts(document, body, ctx.resolveAsset)
    // the editor shows every component; the boxes above say which are hidden at this step;
    // a text being typed into on the stage is drawn by its editor instead
    const shown = state.map((c) => (c.id === editingText ? { ...c, hidden: false, opacity: 0 } : c.hidden ? { ...c, hidden: false, opacity: 0.18 } : c))
    const el = renderScene(scene, shown, ctx)
    for (const media of el.querySelectorAll<HTMLMediaElement>('video[data-asset],audio[data-asset]')) {
      const id = media.dataset.asset
      if (id) void resolveAppAsset(body.assets[id]).then((u) => u && media.isConnected && (media.src = u))
    }
    box.replaceChildren(el)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, scene, state, editingText, previewing])

  // the playhead's preview: the scene as it enters, with every step's frames laid on its clock
  const shownFrame = useRef(frame)
  shownFrame.current = frame
  const engineIn = useRef(false)
  useEffect(() => {
    const box = mount.current
    if (!box || !previewing) return
    let drawn: HTMLElement | null = null
    let gone = false
    const release = () => {
      scrub.current?.dispose()
      scrub.current = null
      for (const map of drawn?.querySelectorAll<LiveNode>('.pmap') ?? []) map.pitchDispose?.()
    }
    const draw = (live: false | 'world') => {
      release()
      const ctx = { doc: document, body, resolveAsset: (id: string) => resolveAppAsset(body.assets[id]), still: false, live }
      const el = renderScene(scene, entryState(scene), ctx)
      box.replaceChildren(el)
      drawn = el
      const boxes = new Map([...el.querySelectorAll<HTMLElement>('[data-cid]')].map((b) => [b.dataset.cid!, b]))
      scrub.current = scrubScene(scene, sceneClock(scene).spans, (id) => boxes.get(id) ?? null, body.theme.accent)
      if (shownFrame.current) scrub.current.seek(shownFrame.current.ms)
    }
    draw(false)
    /*
     * A streamed world map is only a poster until its runtime runs here, and
     * a poster cannot fly: the preview loads the world player, as presenting
     * does, and draws the scene again with the live map — once the edits
     * rest, so a dragged bar does not start a map per move.
     */
    const streams = scene.components.some((c) => c.type === 'map' && !!c.world && !!c.worldLive)
    const timer = streams
      ? window.setTimeout(() => {
          import('@/lib/pitch/appMapRuntime').then((m) => m.loadAppMapRuntimes(body, true)).then(({ engineCss }) => {
            if (gone) return
            const root = host.current?.shadowRoot
            if (engineCss && root && !engineIn.current) {
              const sheet = document.createElement('style')
              sheet.textContent = engineCss
              root.prepend(sheet)
              engineIn.current = true
            }
            draw('world')
          })
          // a runtime that does not load leaves the poster, as presenting does without WebGL
          .catch(() => undefined)
        }, 300)
      : 0
    return () => {
      gone = true
      window.clearTimeout(timer)
      release()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body, scene, previewing])
  useEffect(() => {
    if (frame) scrub.current?.seek(frame.ms)
  }, [frame, body, scene])

  const toStage = (e: { clientX: number; clientY: number }) => {
    const r = layer.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }
  }

  /** Snap a moving box's edges and centre to the stage's and the others'. */
  const snap = (rect: StageRect, ignore: Set<string>): { dx: number; dy: number; gx?: number; gy?: number } => {
    const xs = [0, W / 2, W]
    const ys = [0, H / 2, H]
    for (const c of state) {
      if (ignore.has(c.id)) continue
      xs.push(c.x, c.x + c.w / 2, c.x + c.w)
      ys.push(c.y, c.y + c.h / 2, c.y + c.h)
    }
    const best = (edges: number[], targets: number[]) => {
      let out: { d: number; at: number } | null = null
      for (const e of edges) for (const t of targets) {
        const d = t - e
        if (Math.abs(d) <= SNAP / scale && (!out || Math.abs(d) < Math.abs(out.d))) out = { d, at: t }
      }
      return out
    }
    const bx = best([rect.x, rect.x + rect.w / 2, rect.x + rect.w], xs)
    const by = best([rect.y, rect.y + rect.h / 2, rect.y + rect.h], ys)
    return { dx: bx?.d ?? 0, dy: by?.d ?? 0, gx: bx?.at, gy: by?.at }
  }

  const onPointerDown = (e: React.PointerEvent, id?: string, handle?: Handle) => {
    if (e.button !== 0) return
    e.stopPropagation()
    const p = toStage(e)
    if (!id) {
      onSelect([], e.shiftKey)
      drag.current = { kind: 'marquee', startX: p.x, startY: p.y, ids: [], moved: false }
    } else {
      const additive = e.shiftKey || e.metaKey || e.ctrlKey
      if (!selected.has(id) || additive) onSelect([id], additive)
      const ids = selected.has(id) && !additive ? [...selected] : additive ? [...selected, id] : [id]
      const c = state.find((s) => s.id === id)
      if (readOnly || c?.locked) {
        drag.current = null
        return
      }
      drag.current = {
        kind: handle ? 'resize' : 'move',
        handle,
        startX: p.x,
        startY: p.y,
        ids,
        origin: c ? { x: c.x, y: c.y, w: c.w, h: c.h } : undefined,
        moved: false,
      }
    }
    ;(e.currentTarget as Element).setPointerCapture?.(e.pointerId)
  }

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const p = toStage(e)
    let dx = p.x - d.startX
    let dy = p.y - d.startY
    if (!d.moved && Math.hypot(dx, dy) * scale < 3) return
    d.moved = true
    if (d.kind === 'marquee') {
      setMarquee({ x: Math.min(d.startX, p.x), y: Math.min(d.startY, p.y), w: Math.abs(dx), h: Math.abs(dy) })
      return
    }
    if (d.kind === 'move') {
      const moving = state.filter((c) => d.ids.includes(c.id))
      if (moving.length && !e.altKey) {
        const x = Math.min(...moving.map((c) => c.x)) + dx
        const y = Math.min(...moving.map((c) => c.y)) + dy
        const r = Math.max(...moving.map((c) => c.x + c.w)) + dx
        const b = Math.max(...moving.map((c) => c.y + c.h)) + dy
        const s = snap({ x, y, w: r - x, h: b - y }, new Set(d.ids))
        dx += s.dx
        dy += s.dy
        setGuides({ x: s.gx, y: s.gy })
      }
      if (e.shiftKey) Math.abs(dx) > Math.abs(dy) ? (dy = 0) : (dx = 0)
      onMove(d.ids, Math.round(dx), Math.round(dy), false)
      return
    }
    const o = d.origin!
    const h = d.handle!
    let { x, y, w, h: ht } = o
    if (h.includes('e')) w = Math.max(8, o.w + dx)
    if (h.includes('s')) ht = Math.max(8, o.h + dy)
    if (h.includes('w')) {
      w = Math.max(8, o.w - dx)
      x = o.x + o.w - w
    }
    if (h.includes('n')) {
      ht = Math.max(8, o.h - dy)
      y = o.y + o.h - ht
    }
    if (e.shiftKey && o.w && o.h) {
      // keep the proportions from the dragged corner
      const k = Math.max(w / o.w, ht / o.h)
      w = Math.round(o.w * k)
      ht = Math.round(o.h * k)
      if (h.includes('w')) x = o.x + o.w - w
      if (h.includes('n')) y = o.y + o.h - ht
    }
    onResize(d.ids[0], { x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(ht) }, false)
  }

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current
    drag.current = null
    setGuides({})
    if (!d) return
    if (d.kind === 'marquee') {
      if (marquee) {
        const hit = state
          .filter((c) => c.x < marquee.x + marquee.w && c.x + c.w > marquee.x && c.y < marquee.y + marquee.h && c.y + c.h > marquee.y)
          .map((c) => c.id)
        onSelect(hit, e.shiftKey)
      }
      setMarquee(null)
      return
    }
    if (!d.moved) return
    if (d.kind === 'move') onMove(d.ids, 0, 0, true)
    else onResize(d.ids[0], { x: 0, y: 0, w: 0, h: 0 }, true)
  }

  const single = selected.size === 1 ? state.find((c) => selected.has(c.id)) : undefined

  return (
    <div
      className="relative flex-none shadow-[0_8px_40px_rgba(0,0,0,0.35)]"
      style={{ width: W * scale, height: H * scale }}
      role="region"
      aria-label={tx.stage}
    >
      {frame && (
        // the playhead's moment: nothing to select or drag until a click brings the step back
        <button
          type="button"
          className="absolute inset-0 z-20 cursor-default outline outline-1 -outline-offset-1 outline-[#ff9a3c]/70"
          aria-label={etx.frameExit}
          title={etx.frameExit}
          onPointerDown={(e) => {
            e.stopPropagation()
            onExitFrame?.()
          }}
        >
          <span className="absolute top-2 left-2 rounded bg-[#1b1b1f]/85 px-2 py-1 font-mono text-[11px] text-[#ffab56] tabular-nums">
            {etx.frame(timelineCopy[locale].stamp(frame.ms))}
          </span>
        </button>
      )}
      <div className="absolute top-0 left-0 origin-top-left" style={{ width: W, height: H, transform: `scale(${scale})` }}>
        <div ref={host} className="absolute inset-0" />
        <div
          hidden={previewing}
          ref={layer}
          className="absolute inset-0"
          onPointerDown={(e) => onPointerDown(e)}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
        >
          {[...state].sort((a, b) => a.z - b.z).map((c) => (
            <ComponentBox
              key={c.id}
              c={c}
              scale={scale}
              selected={selected.has(c.id)}
              hiddenLabel={tx.hiddenAtStep}
              onPointerDown={(e) => onPointerDown(e, c.id)}
              onDoubleClick={(e) => !readOnly && !c.locked && STAGE_EDITABLE.has(c.type) && onEdit(c.id, { x: e.clientX, y: e.clientY })}
            />
          ))}
          {single && !readOnly && !single.locked && single.id !== editing &&
            HANDLES.map((h) => (
              <div
                key={h}
                data-handle={h}
                className="absolute rounded-[2px] border border-[#ff9a3c] bg-white"
                style={{
                  width: 9 / scale,
                  height: 9 / scale,
                  left: single.x + (h.includes('e') ? single.w : h.includes('w') ? 0 : single.w / 2) - 4.5 / scale,
                  top: single.y + (h.includes('s') ? single.h : h.includes('n') ? 0 : single.h / 2) - 4.5 / scale,
                  cursor: `${h}-resize`,
                }}
                onPointerDown={(e) => onPointerDown(e, single.id, h)}
              />
            ))}
          {edited?.type === 'text' && (
            <StageTextEditor
              c={edited as typeof edited & TextComponent}
              body={body}
              at={editAt}
              label={etx.textEditor}
              hint={etx.textEditorHint}
              onCommit={(doc) => onText(edited.id, doc)}
              onExit={onEndEdit}
            />
          )}
          {edited?.type === 'map' && (
            <MapOverlay c={edited as typeof edited & MapComponent} scale={scale} onPatch={(p, m) => onPatch(edited.id, p, m)} onSeal={onSeal} onExit={onEndEdit} />
          )}
          {edited?.type === 'image' && (
            <CropOverlay c={edited as typeof edited & ImageComponent} body={body} scale={scale} onPatch={(p, m) => onPatch(edited.id, p, m)} onSeal={onSeal} onExit={onEndEdit} />
          )}
          {edited?.type === 'hotspot' && (
            <HotspotOverlay c={edited as typeof edited & HotspotComponent} scale={scale} onPatch={(p, m) => onPatch(edited.id, p, m)} onSeal={onSeal} onExit={onEndEdit} />
          )}
          {marquee && (
            <div
              className="pointer-events-none absolute border border-[#ff9a3c] bg-[#ff9a3c]/10"
              style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h, borderWidth: 1 / scale }}
            />
          )}
          {guides.x !== undefined && (
            <div className="pointer-events-none absolute top-0 bottom-0 bg-[#f24ec1]" style={{ left: guides.x, width: 1 / scale }} />
          )}
          {guides.y !== undefined && (
            <div className="pointer-events-none absolute right-0 left-0 bg-[#f24ec1]" style={{ top: guides.y, height: 1 / scale }} />
          )}
        </div>
      </div>
    </div>
  )
}

function ComponentBox({
  c,
  scale,
  selected,
  hiddenLabel,
  onPointerDown,
  onDoubleClick,
}: {
  c: ResolvedComponent
  scale: number
  selected: boolean
  hiddenLabel: string
  onPointerDown: (e: React.PointerEvent) => void
  onDoubleClick: (e: React.MouseEvent) => void
}) {
  const line = 1.5 / scale
  return (
    <div
      data-cid={c.id}
      title={c.hidden ? hiddenLabel : undefined}
      className={`group absolute ${c.locked ? 'cursor-default' : 'cursor-move'}`}
      style={{
        left: c.x,
        top: c.y,
        width: c.w,
        height: c.h,
        transform: c.rotation ? `rotate(${c.rotation}deg)` : undefined,
        outline: selected
          ? `${line}px solid #ff9a3c`
          : c.hidden
            ? `${line}px dashed rgba(160,160,170,0.7)`
            : undefined,
      }}
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
    >
      {!selected && <div className="absolute inset-0 hidden outline-[#ff9a3c]/60 group-hover:block" style={{ outlineWidth: line, outlineStyle: 'solid' }} />}
    </div>
  )
}
