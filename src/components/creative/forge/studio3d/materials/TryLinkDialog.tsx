import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { addNode, checkEditorLink, connect, emptyGraph, setValue, socketKind, PORT_COLORS, type MaterialGraph, type PortKind } from '@/lib/studio3d/material'
import { Dialog } from '../Dialogs'
import { CardBody, type PortRender, PortGlyph } from './NodeCard'
import type { MaterialEditorApi } from './editorContext'
import { socketLabel } from './library'
import { Cable, CableLayer, cablePath, REFUSED_COLOR as REFUSED } from './cables'

/**
 * "Collega una texture" (28.16.13): the frames' guided first link, on two
 * cards of its own — nothing here touches the material. Pick the image's
 * Colour output, then an input of the PBR surface: Base colour takes it and
 * the link holds; any other input refuses it and says why, by the same rule
 * the canvas uses (`checkEditorLink`), with the node that would convert it.
 */

type Step = { at: 'output' } | { at: 'input' } | { at: 'linked'; to: string } | { at: 'refused'; to: string }

const FROM = { node: 'image', socket: 'color' }
const TARGET = 'baseColor'

function demoGraph(): MaterialGraph {
  let g = addNode(emptyGraph(), 'imageTexture', [0, 0], 'image').graph
  g = addNode(g, 'pbr', [0, 0], 'pbr').graph
  // the frames' amber glass
  for (const [key, value] of [['baseColor', '#b87538'], ['roughness', 0.12], ['transmission', 1]] as const) g = setValue(g, 'pbr', key, value)
  return g
}

export function TryLinkDialog({ api, onClose }: { api: MaterialEditorApi; onClose(): void }) {
  const { words, editor } = api
  const t = editor.tryDialog
  const [step, setStep] = useState<Step>({ at: 'output' })
  const [hover, setHover] = useState<string | null>(null)
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null)
  const [points, setPoints] = useState<Record<string, { x: number; y: number }>>({})
  const box = useRef<HTMLDivElement>(null)
  const ports = useRef(new Map<string, HTMLButtonElement>())
  const first = useRef<HTMLButtonElement>(null)

  const base = useMemo(demoGraph, [])
  const graph = step.at === 'linked' ? connect(base, FROM, { node: 'pbr', socket: step.to }).graph : base
  // a demo api: the cards' fields show their values and change nothing
  const demo: MaterialEditorApi = useMemo(
    () => ({ ...api, readOnly: false, images: [], currentGraph: () => base, edit: () => false, setValue: () => {}, preview: { start: () => {}, set: () => {}, end: () => {} }, expanded: new Set() }),
    [api, base],
  )

  useLayoutEffect(() => {
    const frame = box.current?.getBoundingClientRect()
    if (!frame) return
    const next: Record<string, { x: number; y: number }> = {}
    for (const [key, element] of ports.current) {
      const r = element.getBoundingClientRect()
      next[key] = { x: r.left + r.width / 2 - frame.left, y: r.top + r.height / 2 - frame.top }
    }
    setPoints(next)
  }, [])

  const outputName = socketLabel('imageTexture', 'color', 'out', words, editor)
  const targetName = socketLabel('pbr', TARGET, 'in', words, editor)
  const kindOfTarget = socketKind('pbr', TARGET, 'input') as PortKind

  const choose = (socket: string) => {
    const check = checkEditorLink(base, FROM, { node: 'pbr', socket })
    setStep(check.error ? { at: 'refused', to: socket } : { at: 'linked', to: socket })
  }

  const port = (node: 'image' | 'pbr'): PortRender => (side, socket, kind) => {
    const key = `${node}.${side}.${socket}`
    const isFrom = node === 'image' && side === 'out' && socket === 'color'
    const pickable = (step.at === 'output' && isFrom) || (step.at === 'input' && node === 'pbr' && side === 'in')
    const accepts = node === 'pbr' && side === 'in' && !checkEditorLink(base, FROM, { node: 'pbr', socket }).error
    const halo = step.at === 'output' && isFrom ? 'accept' : step.at === 'input' && node === 'pbr' && side === 'in' ? (accepts ? 'accept' : hover === socket ? 'try' : null) : null
    const label = socketLabel(node === 'image' ? 'imageTexture' : 'pbr', socket, side, words, editor)
    return (
      <button
        ref={(element) => {
          if (element) ports.current.set(key, element)
          else ports.current.delete(key)
        }}
        type="button"
        tabIndex={pickable ? 0 : -1}
        aria-label={side === 'out' ? t.output(label) : t.input(label)}
        disabled={!pickable}
        className={`absolute top-[2px] grid size-[14px] place-items-center rounded-full ${side === 'out' ? '-right-[8px]' : '-left-[8px]'} ${pickable ? 'cursor-pointer focus-visible:ring-2 focus-visible:ring-accent' : 'cursor-default'}`}
        onPointerEnter={() => side === 'in' && setHover(socket)}
        onPointerLeave={() => side === 'in' && setHover(null)}
        onClick={() => {
          if (step.at === 'output' && isFrom) setStep({ at: 'input' })
          else if (step.at === 'input' && node === 'pbr' && side === 'in') choose(socket)
        }}
      >
        <PortGlyph kind={kind} halo={halo} />
      </button>
    )
  }

  const from = points[`image.out.color`]
  const to = step.at === 'linked' || step.at === 'refused' ? points[`pbr.in.${step.to}`] : null
  const color = PORT_COLORS.color
  const toName = step.at === 'refused' || step.at === 'linked' ? socketLabel('pbr', step.to, 'in', words, editor) : ''
  const refusal = step.at === 'refused' ? checkEditorLink(base, FROM, { node: 'pbr', socket: step.to }) : null

  const subtitle =
    step.at === 'output'
      ? t.pickOutput(outputName, words.nodes.imageTexture)
      : step.at === 'input'
        ? t.pickInput(targetName, words.nodes.pbr)
        : step.at === 'linked'
          ? t.linked
          : refusal?.to
            ? editor.refusedInput(toName, refusal.to)
            : editor.linkErrors[refusal?.error ?? 'kind']

  return (
    <Dialog label={t.title} onClose={onClose} width="w-[776px]" initial={first}>
      <div className="relative px-[16px] pt-[12px] pb-[14px]">
        <h2 className="pr-10 text-[22px] leading-[28px] font-semibold text-ink">{t.title}</h2>
        <button ref={first} type="button" aria-label={editor.close} title={editor.close} className="absolute top-[14px] right-[16px] grid size-[32px] place-items-center rounded-[6px] bg-panel2 text-muted hover:text-ink" onClick={onClose}>
          <CreativeIcon id="studio3d.mat.close" size={16} />
        </button>
        <p aria-live="polite" className="mt-[8px] pl-px text-[12px] leading-[18px] text-muted">
          {subtitle}
        </p>

        <div
          ref={box}
          className="relative mt-[21px] h-[344px] overflow-hidden rounded-[6px] border border-bord bg-bg"
          onPointerMove={(event) => {
            if (step.at !== 'input') return
            const frame = event.currentTarget.getBoundingClientRect()
            setPointer({ x: event.clientX - frame.left, y: event.clientY - frame.top })
          }}
          onPointerLeave={() => setPointer(null)}
        >
          <p className="absolute top-[10px] left-[13px] text-[10px] leading-[14px] font-medium text-muted">{t.crumb}</p>
          <CableLayer>
            {from && step.at === 'input' && <Cable d={pointer ? cablePath(from, pointer) : `M${from.x} ${from.y} H${from.x + 117}`} color={color} />}
            {from && to && step.at === 'linked' && <Cable d={cablePath(from, to)} color={color} />}
            {from && to && step.at === 'refused' && <Cable d={cablePath(from, to)} color={color} refused />}
          </CableLayer>
          <div className="absolute top-[95px] left-[59px] [&_.nodrag]:pointer-events-none">
            <CardBody node={graph.nodes.image} graph={graph} api={demo} linked={new Set(step.at === 'linked' ? ['out.color'] : [])} port={port('image')} />
          </div>
          <div className="absolute top-[30px] left-[515px] [&_.nodrag]:pointer-events-none">
            <CardBody node={graph.nodes.pbr} graph={graph} api={demo} linked={new Set(step.at === 'linked' ? [`in.${step.to}`] : [])} port={port('pbr')} />
          </div>
        </div>

        <div className="mt-[17px] flex min-h-[28px] items-center gap-[19px]">
          {step.at === 'output' || step.at === 'input' ? (
            <span className="flex h-[28px] flex-none items-center gap-[6px] rounded-[6px] bg-panel2 pr-[10px] pl-[8px] text-[12px] leading-[18px] font-medium text-[#9bb6e4]">
              <CreativeIcon id="studio3d.mat.link" size={16} />
              {step.at === 'output' ? t.output(outputName) : t.input(targetName)}
            </span>
          ) : step.at === 'linked' ? (
            <span className="flex h-[28px] flex-none items-center gap-[6px] rounded-[6px] bg-panel2 pr-[10px] pl-[8px] text-[12px] leading-[18px] font-medium text-ok">
              <CreativeIcon id="studio3d.mat.check" size={16} />
              {t.active}
            </span>
          ) : (
            <span className="flex h-[28px] flex-none items-center gap-[6px] rounded-[6px] bg-panel2 pr-[10px] pl-[8px] text-[12px] leading-[18px] font-medium" style={{ color: REFUSED }}>
              <CreativeIcon id="studio3d.mat.info" size={15} />
              {t.incompatible}
            </span>
          )}
          <span className="min-w-0 flex-1 truncate text-[12px] leading-[18px] text-muted">
            {step.at === 'output'
              ? t.startHint
              : step.at === 'input'
                ? t.takesKind(editor.kinds[kindOfTarget])
                : step.at === 'linked'
                  ? t.route(outputName, toName)
                  : refusal?.convert && refusal.from && refusal.to
                    ? editor.convertHint(refusal.from, refusal.to, words.nodes[refusal.convert])
                    : ''}
          </span>
          {step.at === 'linked' && (
            <button type="button" className="h-[28px] flex-none rounded-[6px] border border-bord bg-panel2 px-[18px] text-[12px] leading-[18px] font-medium text-ink hover:border-muted" onClick={() => setStep({ at: 'output' })}>
              {t.restart}
            </button>
          )}
          {step.at === 'refused' && (
            <button type="button" className="h-[28px] flex-none rounded-[6px] bg-[var(--tool-active)] px-[22px] text-[12px] leading-[18px] font-semibold text-[var(--on-tool-active)] hover:brightness-110" onClick={() => setStep({ at: 'input' })}>
              {t.retry}
            </button>
          )}
        </div>
      </div>
    </Dialog>
  )
}
