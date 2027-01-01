import { useMemo } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { effectTargets, setFact, setMask, setParent } from '@/lib/creative/modes/flux/editor/motion'
import { maskToPath } from '@/lib/creative/modes/flux/editor/shaping'
import { toggleEnabled } from '@/lib/creative/modes/flux/editor/ops'
import { clipsOf, tracksOfKind } from '@/lib/creative/modes/flux/model/document'
import { sizeOf } from '@/lib/creative/modes/flux/model/evaluate'
import { rateLabel } from '@/lib/creative/modes/flux/model/time'
import { type ClipObject, type FluxTree } from '@/lib/creative/modes/flux/model/types'
import type { FluxIcon } from '@/lib/creative/modes/flux/icons'
import { FOCUS, Glyph, Nothing, Pair, Panel, Section, Select, Toggle } from './fluxFields'
import { Keyed } from './fluxKeys'
import { ClipMovement, MaskByHand, startPen } from './FluxShaping'
import { TwinFacts } from './FluxTwins'
import { useFlux, useFluxText, useTimes } from './useFlux'

/** The layers of a composition, and what one is fixed to, cut by and shown through (30.6, 30.7). */

/** The pictures of a sequence, the one over the others first. */
const layersOf = (tree: FluxTree, sequenceId: string): ClipObject[] => tracksOfKind(tree, sequenceId, 'video').reverse().flatMap((t) => clipsOf(tree, t.id))

const iconOf = (c: ClipObject): FluxIcon => {
  const { source } = c.domain
  if (source.kind === 'graphic') return source.graphic.type === 'text' ? 'flux.title' : source.graphic.type === 'null' ? 'flux.path' : source.graphic.type === 'adjustment' ? 'flux.effect' : 'flux.mask'
  return source.kind === 'sequence' ? 'flux.sequence' : 'flux.clip'
}

export function FluxLayersPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.motion
  const times = useTimes(editor)
  const tree = editor.shown?.tree
  const s = editor.sequence
  const layers = useMemo(() => (tree && editor.sequenceId ? layersOf(tree, editor.sequenceId) : []), [tree, editor.sequenceId])
  if (!tree || !s) return null
  const [only] = editor.selection()
  return (
    <Panel>
      <ul className="flex flex-col gap-0.5" aria-label={w.layers}>
        {layers.map((c) => {
          const chosen = editor.selected.has(c.id)
          return (
            <li key={c.id} className={`flex h-[29px] items-center gap-1 rounded-md px-1 [contain-intrinsic-size:29px] [content-visibility:auto] ${chosen ? 'bg-panel2' : 'hover:bg-panel2'}`}>
              <Glyph
                small
                icon={c.domain.enabled ? 'flux.visible' : 'flux.hidden'}
                label={(c.domain.enabled ? text.timeline.hide : text.timeline.show)(c.name)}
                disabled={readOnly || editor.isLocked(c.parentId!)}
                onClick={() => {
                  editor.select([c.id])
                  toggleEnabled(editor)
                }}
              />
              <button
                type="button"
                aria-pressed={chosen}
                className={`flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded text-left ${FOCUS}`}
                onClick={(e) => {
                  const next = new Set(e.ctrlKey || e.metaKey ? editor.selected : [])
                  if (!next.delete(c.id)) next.add(c.id)
                  editor.select(next)
                }}
                onDoubleClick={() => {
                  editor.goTo(c.domain.start)
                  editor.reveal(c.domain.start)
                }}
              >
                <CreativeIcon id={iconOf(c)} size={14} className="flex-none text-muted" />
                <span className={`min-w-0 flex-1 truncate ${c.domain.enabled ? '' : 'text-muted'}`} title={c.name}>
                  {c.name}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      {!layers.length && <Nothing title={text.monitor.empty} body={text.monitor.emptyBody} />}
      <Section title={w.composition}>
        <Facts
          rows={[
            [w.size, `${s.domain.width} × ${s.domain.height}`],
            [w.lasts, times.lasts(editor.length)],
            [w.rate, `${rateLabel(s.domain.rate)} ${text.time.fps} · ${s.domain.dropFrame ? text.time.drop : text.time.nonDrop}`],
            [text.sequence.color, text.sequence.colorSpace],
          ]}
        />
      </Section>
      {only && <TwinFacts editor={editor} clip={only} readOnly={readOnly} />}
    </Panel>
  )
}

export const Facts = ({ rows }: { rows: readonly (readonly [string, string])[] }) => (
  <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2 text-[11px]">
    {rows.map(([name, value]) => (
      <div key={name} className="contents">
        <dt className="text-muted">{name}</dt>
        <dd className="truncate text-right tabular-nums" title={value}>
          {value}
        </dd>
      </div>
    ))}
  </dl>
)

const one = <T,>(clips: readonly ClipObject[], read: (c: ClipObject) => T): T | null => (clips.length && clips.every((c) => read(c) === read(clips[0])) ? read(clips[0]) : null)

/** Under a picture's place: what it follows, what cuts it, and whether it blurs as it goes. */
export function ClipLinks({ editor, off }: { editor: FluxEditor; off: boolean }) {
  const text = useFluxText()
  const w = text.motion
  const tree = editor.shown?.tree
  const ids = effectTargets(editor, 'video')
  if (!tree || !editor.sequenceId || !ids.length) return null
  const clips = ids.map((id) => tree.objects[id] as ClipObject)
  const others = layersOf(tree, editor.sequenceId).filter((c) => !ids.includes(c.id))
  const mask = one(clips, (c) => c.domain.mask?.shape ?? 'none')
  const size = sizeOf(tree, clips[0].domain.source, editor.sequence?.domain)
  return (
    <>
      <Section title={w.mask}>
        <Select<'none' | 'rect' | 'ellipse' | 'path'>
          label={w.mask}
          value={mask}
          options={(['none', 'rect', 'ellipse', 'path'] as const).map((v) => ({ value: v, label: w.masks[v] }))}
          disabled={off}
          onChange={(v) => {
            if (v !== 'path') return void setMask(editor, v === 'none' ? null : { shape: v }, size ?? undefined)
            // from a shape one goes on by hand; from nothing one draws
            if (mask && mask !== 'none') maskToPath(editor)
            else startPen(editor, clips[0])
          }}
        />
        <MaskByHand editor={editor} clip={clips.length === 1 ? clips[0] : null} off={off} />
        {mask && mask !== 'none' && (
          <>
            <Pair>
              <Keyed editor={editor} ids={ids} name="mask.x" label={w.properties['mask.x']} suffix="px" stepName="mask" disabled={off} />
              <Keyed editor={editor} ids={ids} name="mask.y" label={w.properties['mask.y']} suffix="px" stepName="mask" disabled={off} />
            </Pair>
            {mask !== 'path' && <Pair>
              <Keyed editor={editor} ids={ids} name="mask.width" label={w.properties['mask.width']} suffix="px" min={0} stepName="mask" disabled={off} />
              <Keyed editor={editor} ids={ids} name="mask.height" label={w.properties['mask.height']} suffix="px" min={0} stepName="mask" disabled={off} />
            </Pair>}
            <Pair>
              <Keyed editor={editor} ids={ids} name="mask.feather" label={w.properties['mask.feather']} suffix="px" min={0} stepName="mask" disabled={off} />
              {mask === 'rect' ? <Keyed editor={editor} ids={ids} name="mask.radius" label={w.properties['mask.radius']} suffix="px" min={0} stepName="mask" disabled={off} /> : <span />}
            </Pair>
            <Toggle label={w.inverted} on={clips.every((c) => c.domain.mask?.inverted)} disabled={off} onChange={(inverted) => void setMask(editor, { inverted })} />
          </>
        )}
        <Select<'none' | 'alpha' | 'inverted'> label={w.matte} value={one(clips, (c) => c.domain.matte ?? 'none')} options={(['none', 'alpha', 'inverted'] as const).map((v) => ({ value: v, label: w.mattes[v] }))} disabled={off} onChange={(v) => void setFact(editor, 'matte', v === 'none' ? null : v)} />
      </Section>
      <Section title={text.workspace.motion}>
        <Select label={w.parent} value={one(clips, (c) => c.domain.parent ?? '-')} options={[{ value: '-', label: w.noParent }, ...others.map((c) => ({ value: c.id, label: c.name }))]} disabled={off} onChange={(v) => void setParent(editor, v === '-' ? null : v)} />
        <Toggle label={w.motionBlur} on={clips.every((c) => !!c.domain.motionBlur)} disabled={off} onChange={(on) => void setFact(editor, 'motionBlur', on || null)} />
        <ClipMovement editor={editor} clips={clips} off={off} />
      </Section>
    </>
  )
}

