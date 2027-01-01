import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { PitchBody, PitchScene, PitchSection } from '@/lib/pitch/model'
import { sceneStateAt } from '@/lib/pitch/steps'
import { renderScene } from '@/lib/pitch/runtime/render'
import { provideLand } from '@/lib/pitch/runtime/world'
import { LAND_110M } from '@/lib/pitch/runtime/worldLand'
import { STAGE_CSS } from '@/lib/pitch/runtime/styles'
import { resolveAppAsset } from '@/lib/pitch/appAssets'
import { railRuns, type SceneDrop } from '@/lib/pitch/sections'
import type { PitchCopy } from '@/lib/i18n/pitchMessages'
import { editCopy } from '@/lib/i18n/pitchEditMessages'
import { useLocale } from '@/lib/i18n'
import { IcChevronDown, IcChevronRight, IcChevronUp, IcCopy, IcEdit, IcEye, IcEyeOff, IcPlus, IcSection, IcTrash, IcX } from '@/components/Icons'

/**
 * The scene rail (43.6): every scene with its number, title and a picture of
 * it, the open one with its steps beneath. A thumbnail is the runtime's own
 * drawing of the scene at its last step, so the rail never disagrees with
 * what plays.
 *
 * After 43: a thumbnail fills its card instead of overflowing it, and scenes
 * are dragged — between two scenes to reorder, onto a scene to group the two
 * into a section, onto a section's header to join it — as frames are in
 * Figma. Sections fold, rename and dissolve from their header.
 */

const THUMB_W = 192

// the editor draws globes with their continents; a deck's page carries them only when it needs them
provideLand(LAND_110M)

export const SceneThumb = memo(function SceneThumb({ body, scene, width }: { body: PitchBody; scene: PitchScene; width?: number }) {
  const host = useRef<HTMLDivElement>(null)
  // without a width the thumbnail takes its container's, so it always fits the card
  const [measured, setMeasured] = useState(width ?? 0)
  useLayoutEffect(() => {
    if (width !== undefined) return
    const el = host.current
    if (!el) return
    const read = () => setMeasured(el.clientWidth || THUMB_W)
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [width])
  const w = width ?? measured
  const scale = w / body.stage.w
  useEffect(() => {
    const el = host.current
    if (!el || !w) return
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
    const style = document.createElement('style')
    style.textContent = `${STAGE_CSS}:host{all:initial;display:block}`
    const frame = document.createElement('div')
    frame.style.cssText = `position:relative;width:${body.stage.w}px;height:${body.stage.h}px;transform:scale(${scale});transform-origin:0 0;pointer-events:none`
    const last = scene.steps.length - 1
    // still mode: posters and fallbacks, no frames running in forty thumbnails
    frame.append(renderScene(scene, sceneStateAt(scene, last), { doc: document, body, resolveAsset: (id) => resolveAppAsset(body.assets[id]), still: true }))
    root.replaceChildren(style, frame)
  }, [body.stage.w, body.stage.h, body.theme, body.assets, body, scene, scale, w])
  return (
    <div
      ref={host}
      aria-hidden
      className="relative overflow-hidden rounded-[4px]"
      style={width !== undefined ? { width, height: body.stage.h * scale } : { width: '100%', aspectRatio: `${body.stage.w} / ${body.stage.h}` }}
    />
  )
})

type Over = { sceneId: string; zone: 'before' | 'after' | 'onto' } | { sectionId: string } | { end: true } | null

export function SceneRail({
  body,
  sceneId,
  step,
  tx,
  readOnly,
  onPick,
  onPickStep,
  onAdd,
  onDuplicate,
  onDelete,
  onToggleHidden,
  onMove,
  onDrop,
  onNewSection,
  onRenameSection,
  onToggleSection,
  onRemoveSection,
}: {
  body: PitchBody
  sceneId: string
  step: number
  tx: PitchCopy
  readOnly: boolean
  onPick: (id: string) => void
  onPickStep: (index: number) => void
  onAdd: () => void
  onDuplicate: (id: string) => void
  onDelete: (id: string) => void
  onToggleHidden: (id: string) => void
  onMove: (id: string, to: number) => void
  /** a scene dropped somewhere in the rail (after 43) */
  onDrop: (id: string, drop: SceneDrop) => void
  /** a new section holding the open scene */
  onNewSection: (sceneId: string) => void
  onRenameSection: (id: string, title: string) => void
  onToggleSection: (id: string) => void
  onRemoveSection: (id: string) => void
}) {
  const etx = editCopy[useLocale()]
  const active = useRef<HTMLLIElement>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<Over>(null)
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null)
  const press = useRef<{ id: string; x: number; y: number } | null>(null)
  const swallowClick = useRef(false)
  const scroller = useRef<HTMLDivElement>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  useEffect(() => {
    // a block body: newer engines make scroll methods return a Promise, which React takes for a broken clean-up
    active.current?.scrollIntoView({ block: 'nearest' })
  }, [sceneId])

  const end = () => {
    press.current = null
    setDragging(null)
    setOver(null)
    setGhost(null)
  }
  const titleOf = (id: string) => body.scenes.find((s) => s.id === id)?.title || tx.untitledScene

  // pointer dragging rather than HTML drag and drop: it works with a pen, a finger and a test alike
  const hit = (x: number, y: number, from: string): Over => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null
    const card = el?.closest<HTMLElement>('[data-rail-scene]')
    if (card) {
      const id = card.dataset.railScene!
      if (id === from) return null
      const r = card.getBoundingClientRect()
      const t = (y - r.top) / r.height
      return { sceneId: id, zone: t < 0.28 ? 'before' : t > 0.72 ? 'after' : 'onto' }
    }
    const section = el?.closest<HTMLElement>('[data-rail-section]')
    if (section) return { sectionId: section.dataset.railSection! }
    if (el?.closest('[data-rail-end]')) return { end: true }
    return null
  }
  const dragHandlers = (id: string) =>
    readOnly
      ? {}
      : {
          onPointerDown: (e: React.PointerEvent) => {
            if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return
            press.current = { id, x: e.clientX, y: e.clientY }
          },
          onPointerMove: (e: React.PointerEvent) => {
            const p = press.current
            if (!p || p.id !== id) return
            if (!dragging) {
              if (Math.hypot(e.clientX - p.x, e.clientY - p.y) < 6) return
              e.currentTarget.setPointerCapture?.(e.pointerId)
              setDragging(id)
            }
            setGhost({ x: e.clientX, y: e.clientY })
            setOver(hit(e.clientX, e.clientY, id))
            // near the rail's top or bottom edge, scroll it
            const box = scroller.current?.getBoundingClientRect()
            if (box && scroller.current) {
              if (e.clientY < box.top + 32) scroller.current.scrollBy(0, -12)
              else if (e.clientY > box.bottom - 32) scroller.current.scrollBy(0, 12)
            }
          },
          onPointerUp: () => {
            if (dragging) {
              // the click this release may fire is the drag's, not a pick; it fires in this task or not at all
              swallowClick.current = true
              window.setTimeout(() => (swallowClick.current = false), 0)
              const o = over
              if (o && 'sceneId' in o) onDrop(dragging, { kind: o.zone, sceneId: o.sceneId })
              else if (o && 'sectionId' in o) onDrop(dragging, { kind: 'section', sectionId: o.sectionId })
              else if (o && 'end' in o) onDrop(dragging, { kind: 'end' })
            }
            end()
          },
          onPointerCancel: end,
        }
  useEffect(() => {
    if (!dragging) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && end()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [dragging])

  const card = (scene: PitchScene, i: number) => {
    const open = scene.id === sceneId
    const here = over && 'sceneId' in over && over.sceneId === scene.id ? over.zone : null
    return (
      <li key={scene.id} ref={open ? active : undefined} className="relative">
        {here === 'before' && <span aria-hidden className="absolute -top-1 right-1 left-1 h-0.5 rounded bg-[#ff9a3c]" />}
        <div
          role="button"
          tabIndex={0}
          aria-current={open ? 'true' : undefined}
          data-rail-scene={scene.id}
          {...dragHandlers(scene.id)}
          onClick={() => {
            // the click that ends a drag is not a pick
            if (swallowClick.current) {
              swallowClick.current = false
              return
            }
            onPick(scene.id)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              onPick(scene.id)
            } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && !readOnly) {
              e.preventDefault()
              onMove(scene.id, i + (e.key === 'ArrowUp' ? -1 : 1))
            }
          }}
          className={`group relative cursor-pointer touch-none rounded-lg border p-1.5 transition-colors ${open ? 'border-[#ff9a3c] bg-panel2' : 'border-transparent hover:bg-panel2'} ${scene.hidden ? 'opacity-55' : ''} ${dragging === scene.id ? 'opacity-40' : ''} ${here === 'onto' ? 'ring-2 ring-[#ff9a3c] ring-offset-1 ring-offset-panel' : ''}`}
        >
          <div className="relative">
            <SceneThumb body={body} scene={scene} />
            <div className="absolute top-1.5 left-1.5 flex max-w-[85%] items-start gap-1.5 rounded bg-black/80 px-1.5 py-0.5 text-[10.5px] leading-tight text-white">
              <span className="font-semibold text-[#ff9a3c] tabular-nums">{String(i + 1).padStart(2, '0')}</span>
              <span className="line-clamp-2">{scene.title || tx.untitledScene}</span>
            </div>
            {scene.hidden && <span className="absolute right-1.5 bottom-1.5 rounded bg-black/60 px-1.5 text-[10px] text-white">{tx.hiddenScene}</span>}
            {here === 'onto' && dragging && (
              <span className="absolute inset-x-1.5 bottom-1.5 truncate rounded bg-[#ff9a3c] px-1.5 py-0.5 text-center text-[10.5px] font-semibold text-black">
                {etx.groupWith(titleOf(dragging), scene.title || tx.untitledScene)}
              </span>
            )}
          </div>
          {!readOnly && !dragging && (
            <div className="absolute top-2 right-2 hidden gap-0.5 rounded bg-panel/95 p-0.5 shadow group-focus-within:flex group-hover:flex" role="toolbar" aria-label={tx.sceneMenu}>
              <RailButton label={tx.moveUp} disabled={i === 0} onClick={() => onMove(scene.id, i - 1)}><IcChevronUp size={12} /></RailButton>
              <RailButton label={tx.moveDown} disabled={i === body.scenes.length - 1} onClick={() => onMove(scene.id, i + 1)}><IcChevronDown size={12} /></RailButton>
              <RailButton label={scene.hidden ? tx.showScene : tx.hideScene} onClick={() => onToggleHidden(scene.id)}>
                {scene.hidden ? <IcEye size={12} /> : <IcEyeOff size={12} />}
              </RailButton>
              <RailButton label={tx.duplicateScene} onClick={() => onDuplicate(scene.id)}><IcCopy size={12} /></RailButton>
              <RailButton label={tx.deleteScene} disabled={body.scenes.length <= 1} onClick={() => onDelete(scene.id)}><IcTrash size={12} /></RailButton>
            </div>
          )}
        </div>
        {here === 'after' && <span aria-hidden className="absolute right-1 -bottom-1 left-1 h-0.5 rounded bg-[#ff9a3c]" />}
        {open && scene.steps.length > 1 && (
          <ol className="mt-1 mb-1 ml-2 space-y-0.5 border-l border-bord pl-2" aria-label={tx.steps}>
            {scene.steps.map((s, k) => (
              <li key={s.id}>
                <button
                  className={`flex w-full gap-2 rounded px-1.5 py-1 text-left text-[11px] ${k === step ? 'bg-panel2 text-pitch' : 'text-muted hover:text-ink'}`}
                  aria-current={k === step ? 'step' : undefined}
                  onClick={() => onPickStep(k)}
                >
                  <span className="tabular-nums">{String(k + 1).padStart(2, '0')}</span>
                  <span className="truncate">{s.label}</span>
                </button>
              </li>
            ))}
          </ol>
        )}
      </li>
    )
  }

  const header = (section: PitchSection, count: number) => {
    const target = over && 'sectionId' in over && over.sectionId === section.id
    return (
      <div
        className={`group/sec flex items-center gap-1 rounded-md px-1 py-1 text-[11.5px] ${target ? 'bg-[#ff9a3c]/15 ring-1 ring-[#ff9a3c]' : ''}`}
        data-rail-section={section.id}
      >
        <button
          className="icon-btn !h-6 !w-6"
          aria-expanded={!section.collapsed}
          aria-label={section.collapsed ? etx.expand : etx.collapse}
          title={section.collapsed ? etx.expand : etx.collapse}
          onClick={() => onToggleSection(section.id)}
        >
          {section.collapsed ? <IcChevronRight size={12} /> : <IcChevronDown size={12} />}
        </button>
        {renaming === section.id ? (
          <input
            className="field min-w-0 flex-1 !py-0 text-[11.5px]"
            aria-label={etx.sectionName}
            defaultValue={section.title}
            autoFocus
            onFocus={(e) => e.currentTarget.select()}
            onBlur={(e) => {
              const v = e.currentTarget.value.trim()
              if (v && v !== section.title) onRenameSection(section.id, v)
              setRenaming(null)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') setRenaming(null)
            }}
          />
        ) : (
          <button
            className="min-w-0 flex-1 truncate text-left font-semibold"
            title={readOnly ? section.title : etx.renameSection}
            onDoubleClick={() => !readOnly && setRenaming(section.id)}
            onClick={() => onToggleSection(section.id)}
          >
            {section.title}
          </button>
        )}
        <span className="flex-none text-[10.5px] text-muted tabular-nums">{etx.scenesIn(count)}</span>
        {!readOnly && renaming !== section.id && (
          <span className="hidden gap-0.5 group-focus-within/sec:flex group-hover/sec:flex">
            <RailButton label={etx.renameSection} onClick={() => setRenaming(section.id)}>
              <IcEdit size={11} />
            </RailButton>
            <RailButton label={etx.deleteSection} onClick={() => onRemoveSection(section.id)}>
              <IcX size={11} />
            </RailButton>
          </span>
        )}
      </div>
    )
  }

  const runs = railRuns(body)
  return (
    <aside className="flex w-[244px] flex-none flex-col border-r border-bord bg-panel" aria-label={tx.scenes}>
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <h2 className="flex-1 text-[12px] font-semibold">{tx.scenes}</h2>
        <span className="rounded-md bg-panel2 px-2 py-0.5 text-[11px] text-muted tabular-nums">{body.scenes.length}</span>
      </div>
      {!readOnly && (
        <div className="flex gap-1.5 px-3 pb-2">
          <button className="btn flex-1 justify-center" onClick={onAdd}>
            <IcPlus size={13} /> {tx.addScene}
          </button>
          <button className="btn flex-none !px-2" title={etx.newSection} aria-label={etx.newSection} onClick={() => onNewSection(sceneId)}>
            <IcSection size={13} />
          </button>
        </div>
      )}
      <div ref={scroller} className="flex-1 overflow-y-auto px-3 pb-3" title={readOnly ? undefined : etx.dragHint}>
        {runs.map((run) => {
          const key = run.section ? `${run.section.id}-${run.scenes[0].index}` : `free-${run.scenes[0].index}`
          const list = (
            <ol className="space-y-1.5">
              {run.scenes.filter(({ scene }) => !run.section?.collapsed || scene.id === sceneId).map(({ scene, index }) => card(scene, index))}
            </ol>
          )
          if (!run.section) return <div key={key} className="mb-1.5">{list}</div>
          return (
            <section key={key} className="mb-1.5" aria-label={run.section.title}>
              {header(run.section, run.scenes.length)}
              <div className="ml-1.5 border-l-2 border-[#ff9a3c]/35 pl-1.5">{list}</div>
            </section>
          )
        })}
        {!readOnly && dragging && (
          <div
            className={`grid h-10 place-items-center rounded-lg border border-dashed text-[10.5px] text-muted ${over && 'end' in over ? 'border-[#ff9a3c] text-ink' : 'border-bord'}`}
            data-rail-end
          >
            {etx.ungrouped}
          </div>
        )}
      </div>
      <div className="border-t border-bord px-3 py-2 text-[10.5px] text-muted">{tx.showingScenes(body.scenes.length)}</div>
      {dragging && ghost && (
        <div
          aria-hidden
          className="pointer-events-none fixed z-50 max-w-[200px] truncate rounded-md bg-[#ff9a3c] px-2 py-1 text-[11px] font-semibold text-black shadow-lg"
          style={{ left: ghost.x + 12, top: ghost.y + 8 }}
        >
          {titleOf(dragging)}
        </div>
      )}
    </aside>
  )
}

function RailButton({ label, disabled, onClick, children }: { label: string; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      className="icon-btn !h-6 !w-6"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
    >
      {children}
    </button>
  )
}
