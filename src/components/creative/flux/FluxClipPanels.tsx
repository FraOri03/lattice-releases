import { prettyCombo } from '@/lib/creative/tools/shortcuts'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { W3C_BLEND_MODES, type RasterBlendMode } from '@/lib/creative/services/blendModes'
import { fluxCommand, runFluxCommand } from '@/lib/creative/modes/flux/editor/commands'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { applyProposed, change, changeMarker, nudge, place, propose, toggleEnabled, toggleLink, trimBy, trimKind } from '@/lib/creative/modes/flux/editor/ops'
import { TOOL_ID, TOOL_KEY, type FluxTool } from '@/lib/creative/modes/flux/editor/tools'
import { allClips, endOf, linkedWith, trackOf } from '@/lib/creative/modes/flux/model/document'
import { scaleTo, sizeOf } from '@/lib/creative/modes/flux/model/evaluate'
import { MARKER_COLORS, isClip, type ClipDomain, type ClipObject, type MarkerColor } from '@/lib/creative/modes/flux/model/types'
import { MARKER_INK } from '@/lib/creative/modes/flux/render/timeline'
import { Action, Entry, FOCUS, Note, Nothing, Pair, Panel, Primary, Section, Select, Time, Toggle } from './fluxFields'
import { ClipPassages } from './FluxEffectsPanel'
import { Keyed } from './fluxKeys'
import { ClipTime, SoundSides } from './FluxShaping'
import { ClipLinks } from './FluxMotionPanels'
import { useFlux, useFluxLive, useFluxText, useTimes } from './useFlux'

/** What a clip says of itself, where its edges are, and the moments that are named (30.4, 30.5). */

/** The one value things share, or null when they differ. */
function shared<T>(clips: readonly ClipObject[], read: (d: ClipDomain) => T): T | null {
  const [first] = clips
  if (!first) return null
  const v = read(first.domain)
  return clips.every((c) => read(c.domain) === v) ? v : null
}

export function FluxClipPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.clip
  const chosen = editor.selection()
  const tree = editor.shown?.tree
  const s = editor.sequence
  if (!tree || !s || !chosen.length) return <Nothing title={w.none} body={w.noneBody} />
  // a picture's sound is selected with it, when they go together
  const all = new Map(chosen.flatMap((c) => [c, ...(editor.preferences.linked ? linkedWith(tree, c) : [])]).map((c) => [c.id, c]))
  const of = (kind: 'video' | 'audio') => [...all.values()].filter((c) => trackOf(tree, c).domain.kind === kind)
  const pictures = of('video')
  const sounds = of('audio')
  const ids = pictures.map((c) => c.id)
  const off = readOnly || chosen.some((c) => editor.isLocked(c.parentId!))
  // a picture and its own sound are one thing to whoever edits them
  const { link } = chosen[0].domain
  const one = chosen.length === 1 ? chosen[0] : link && pictures.length === 1 && chosen.every((c) => c.domain.link === link) ? pictures[0] : null
  const speed = shared(chosen, (d) => (d.speed.num / d.speed.den) * (d.reversed ? -1 : 1))
  const size = one && pictures.length ? sizeOf(tree, pictures[0].domain.source) : null
  const fit = (how: 'contain' | 'cover') => size && void place(editor, { x: 0, y: 0, scale: scaleTo(how, size, s.domain) }, ids)
  const together = pictures.length > 0 && sounds.length > 0 && chosen.some((c) => c.domain.link)
  return (
    <Panel>
      <div>
        <p className="text-[10px] text-muted">{w.selection}</p>
        <p className="truncate text-[13px] font-medium" title={one?.name}>
          {one ? one.name : w.many(chosen.length)}
        </p>
        {together && (
          <button type="button" disabled={off} onClick={() => void toggleLink(editor)} title={text.steps.unlink} className={`mt-1 cursor-pointer rounded-full border border-accent px-2 py-0.5 text-[10px] text-accent disabled:cursor-default ${FOCUS}`}>
            {w.linked}
          </button>
        )}
      </div>
      {pictures.length > 0 && (
        <Section title={w.transform}>
          <Pair>
            <Keyed editor={editor} ids={ids} name="x" label={w.x} suffix="px" disabled={off} />
            <Keyed editor={editor} ids={ids} name="y" label={w.y} suffix="px" disabled={off} />
          </Pair>
          <Pair>
            <Keyed editor={editor} ids={ids} name="scale" label={w.scale} suffix="%" by={100} min={0} max={10000} disabled={off} />
            <Keyed editor={editor} ids={ids} name="rotation" label={w.rotation} suffix="°" disabled={off} />
          </Pair>
          <Pair>
            <Keyed editor={editor} ids={ids} name="anchorX" label={w.anchorX} suffix="px" disabled={off} />
            <Keyed editor={editor} ids={ids} name="anchorY" label={w.anchorY} suffix="px" disabled={off} />
          </Pair>
          <Pair>
            <Keyed editor={editor} ids={ids} name="opacity" label={w.opacity} suffix="%" by={100} min={0} max={100} stepName="opacity" disabled={off} />
            <Select<RasterBlendMode> label={w.blend} value={shared(pictures, (d) => d.blend)} options={W3C_BLEND_MODES.map((m) => ({ value: m, label: w.blends[m] ?? m }))} disabled={off} onChange={(blend) => void change(editor, 'blend', (d) => ({ ...d, blend }), { linked: false, ids })} />
          </Pair>
          <div className="flex gap-1">
            <Action label={w.fit} disabled={off || !size} onClick={() => fit('contain')} />
            <Action label={w.fill} disabled={off || !size} onClick={() => fit('cover')} />
            <Action label={w.reset} disabled={off} onClick={() => void place(editor, { x: 0, y: 0, scale: 1, rotation: 0, anchorX: 0, anchorY: 0 }, ids)} />
          </div>
        </Section>
      )}
      <ClipPassages editor={editor} off={off} />
      {pictures.length > 0 && <ClipLinks editor={editor} off={off} />}
      {sounds.length > 0 && (
        <Section title={w.sound}>
          <Pair>
            <Keyed editor={editor} ids={sounds.map((c) => c.id)} name="gain" label={w.gain} suffix="dB" min={-96} max={24} step={0.5} stepName="gain" disabled={off} />
            <Keyed editor={editor} ids={sounds.map((c) => c.id)} name="pan" label={text.motion.properties.pan} by={100} min={-100} max={100} stepName="gain" disabled={off} />
          </Pair>
          <SoundSides editor={editor} clips={sounds} off={off} />
        </Section>
      )}
      <Section title={w.time}>
        <Pair>
          <Time editor={editor} label={w.start} moment value={one?.domain.start ?? null} disabled={off || !one} onCommit={(f) => one && void nudge(editor, f - one.domain.start)} />
          <Time editor={editor} label={w.duration} min={1} value={one?.domain.duration ?? null} disabled={off || !one} onCommit={(f) => one && editor.edit(trimBy(editor, 'trim', one.id, 'tail', f - one.domain.duration), 'trim')} />
        </Pair>
        <ClipTime editor={editor} clip={one ?? chosen[0]} off={off} />
        <div className="flex items-end justify-between gap-2">
          <span>
            <span className="block text-[10px] text-muted">{w.speed}</span>
            <span className="tabular-nums">{speed === null ? text.common.mixed : `${Math.round(speed * 1000) / 10}%`}</span>
          </span>
          <Action
            label={text.commands.speed}
            disabled={off}
            onClick={() => {
              editor.dialog = { kind: 'speed' }
              editor.touch()
            }}
          />
        </div>
        <Toggle label={w.enabled} on={chosen.every((c) => c.domain.enabled)} disabled={off} onChange={() => void toggleEnabled(editor)} />
      </Section>
    </Panel>
  )
}

/* ------------------------------ the precise edit ------------------------------ */

const MODES: readonly Extract<FluxTool, 'ripple' | 'roll' | 'slip' | 'slide' | 'blade'>[] = ['ripple', 'roll', 'slip', 'slide', 'blade']

export function FluxTrimPanel({ editor, readOnly, setTool }: { editor: FluxEditor; readOnly: boolean; setTool: (id: string) => void }) {
  // what is proposed, and what a gesture shows, are said here as they change
  useFluxLive(editor)
  const text = useFluxText()
  const w = text.trim
  const point = editor.editPoint
  const tree = editor.payload?.tree
  const o = point && tree ? tree.objects[point.clipId] : null
  const clip = isClip(o) ? o : null
  const f = editor.feedback
  const kind = trimKind(editor)
  const at = clip ? (point!.edge === 'head' ? clip.domain.start : endOf(clip)) : null
  const following = clip && tree && editor.sequenceId ? allClips(tree, editor.sequenceId).filter((c) => c.domain.start >= endOf(clip) && c.id !== clip.id).length : 0
  const linked = clip && tree ? linkedWith(tree, clip).length > 1 : false
  const off = readOnly || !clip || editor.isLocked(clip.parentId!)
  const key = (id: string) => prettyCombo(fluxCommand(`flux.${id}`)?.key ?? '')
  return (
    <Panel>
      <Section title={w.mode}>
        <div role="group" aria-label={w.mode} className="flex flex-col gap-1">
          {MODES.map((tool) => {
            const on = editor.tool === tool
            return (
              <button key={tool} type="button" aria-pressed={on} title={text.toolHint[tool]} onClick={() => setTool(TOOL_ID[on ? 'select' : tool])} className={`flex h-8 cursor-pointer items-center gap-2 rounded-md border px-2 text-left ${on ? 'border-accent text-accent' : 'border-bord hover:bg-panel2'} ${FOCUS}`}>
                <CreativeIcon id={`flux.tool.${tool}`} size={14} />
                <span className="flex-1">{text.tool[tool]}</span>
                <kbd className="text-[10px] text-muted">{TOOL_KEY[tool].toUpperCase()}</kbd>
              </button>
            )
          })}
        </div>
      </Section>
      {!clip ? (
        <p className="text-[11px] text-muted">{w.none}</p>
      ) : (
        <>
          <Pair>
            <Time editor={editor} label={w.cut} moment value={at} disabled={off} onCommit={(to) => propose(editor, to - at!)} />
            <Entry label={w.by} suffix={w.frames} disabled={off} shown={String(f?.asked ?? 0)} onText={(s) => /^[+−-]?\d+$/.test(s.trim()) && propose(editor, Number(s.trim().replace('−', '-').replace('+', '')))} onStep={(by) => propose(editor, (f?.asked ?? 0) + by)} />
          </Pair>
          {(kind === 'trim' || kind === 'ripple' || kind === 'roll') && <Select label={w.edge} value={point!.edge} options={(['head', 'tail'] as const).map((e) => ({ value: e, label: w[e] }))} disabled={off} onChange={(edge) => editor.setEditPoint(clip.id, edge)} />}
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[11px]">
            <dt className="text-muted">{w.following}</dt>
            <dd className="text-right">{kind === 'ripple' && following ? w.moved(following) : w.stay}</dd>
            {linked && (
              <>
                <dt className="text-muted">{w.linked}</dt>
                <dd className="text-right">{editor.preferences.linked ? w.sync : w.free}</dd>
              </>
            )}
          </dl>
          <Primary label={text.common.apply} disabled={off || !f?.asked || !!f.refused} onClick={() => void applyProposed(editor)} />
        </>
      )}
      <Note>{w.note([key('shuttleBack'), key('stop'), key('shuttleOn')].join(' '), [key('markIn'), key('markOut')].join(' '))}</Note>
    </Panel>
  )
}

/** Under the monitors, in Editing: what the trim under way does, in frames (30.5). */
export function FluxTrimBar({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFluxLive(editor)
  const text = useFluxText()
  const w = text.trim
  const times = useTimes(editor)
  const f = editor.feedback
  const was = f && editor.payload?.tree.objects[f.clipId]
  const now = f && editor.shown?.tree.objects[f.clipId]
  const kind = f ? text.steps[f.step] : trimKind(editor) === 'trim' ? w.trim : text.tool[trimKind(editor) as 'ripple']
  const short = !!f && f.asked !== f.by && !f.refused
  return (
    <div className="flex h-[74px] flex-none items-center gap-4 border-t border-bord bg-panel2 px-4 text-ink">
      <CreativeIcon id={`flux.tool.${trimKind(editor) === 'trim' ? 'ripple' : trimKind(editor)}`} size={24} className="flex-none" />
      <div className="min-w-0 flex-1" role="status">
        <p className="truncate text-[14px] font-medium tabular-nums">{f ? w.bar(kind, text.time.by(f.by)) : kind}</p>
        <p className="truncate text-[11px] text-muted tabular-nums">
          {f?.refused ? text.refused[f.refused] : f && isClip(was) && isClip(now) ? [w.length(times.lasts(was.domain.duration), times.lasts(now.domain.duration)), ...(short ? [w.limited(text.time.by(f.by))] : []), ...(f.held.length ? [text.notice.held(f.held.map((id) => editor.trackName(id)).join(', '))] : [])].join(' · ') : w.idle}
        </p>
      </div>
      {f && !f.refused && <span className="flex-none text-[11px] text-accent">{w.preview}</span>}
      <Primary label={text.common.apply} disabled={readOnly || !f?.asked || !!f.refused} onClick={() => void applyProposed(editor)} />
    </div>
  )
}

/* ---------------------------------- markers ---------------------------------- */

export function FluxMarkersPanel({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  useFlux(editor)
  const text = useFluxText()
  const w = text.markers
  const times = useTimes(editor)
  const s = editor.sequence
  if (!s) return null
  const list = [...s.domain.markers].sort((a, b) => a.at - b.at)
  return (
    <Panel>
      <Action icon="flux.add" label={text.commands.addMarker} disabled={readOnly} onClick={() => runFluxCommand(editor, 'flux.addMarker', !readOnly)} />
      {!list.length && <Nothing title={w.none} body={w.noneBody} />}
      <ul className="flex flex-col gap-3">
        {list.map((m) => (
          <li key={m.id} className="flex flex-col gap-1">
            <div className="flex items-center gap-2">
              <span aria-hidden className="h-3 w-3 flex-none rounded-full" style={{ background: MARKER_INK[m.color] }} />
              <button
                type="button"
                title={w.goTo(times.at(m.at))}
                onClick={() => {
                  editor.goTo(m.at)
                  editor.reveal(m.at)
                }}
                className={`cursor-pointer rounded text-[11px] text-accent tabular-nums hover:underline ${FOCUS}`}
              >
                {times.at(m.at)}
              </button>
              <span className="flex-1" />
              <Action icon="flux.delete" label={text.common.delete} hideLabel disabled={readOnly} onClick={() => void changeMarker(editor, m.id, null)} />
            </div>
            <Pair>
              <Entry label={w.name} shown={m.name} disabled={readOnly} onText={(name) => void changeMarker(editor, m.id, { name })} />
              <Select<MarkerColor> label={w.color} value={m.color} options={MARKER_COLORS.map((c) => ({ value: c, label: w.colors[c] }))} disabled={readOnly} onChange={(color) => void changeMarker(editor, m.id, { color })} />
            </Pair>
          </li>
        ))}
      </ul>
    </Panel>
  )
}
