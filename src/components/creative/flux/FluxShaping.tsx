import { useState, useSyncExternalStore } from 'react'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { easeChosenKeys, setFact } from '@/lib/creative/modes/flux/editor/motion'
import { bendWay, editPoints, forgetEase, freezeHere, keepEase, maskNames, ownEases, paceHere, reverseChosenKeys, scaleChosenKeys, sectionAt, toggleRemap, turnsOf, watchEases } from '@/lib/creative/modes/flux/editor/shaping'
import type { Ease } from '@/lib/creative/modes/flux/model/animate'
import { SHUTTER_ANGLE } from '@/lib/creative/modes/flux/model/evaluate'
import { isCorner, roundedAt, withPoint } from '@/lib/creative/modes/flux/model/maskPath'
import { isRemapped, propertyOf } from '@/lib/creative/modes/flux/model/properties'
import { secondsToFrame } from '@/lib/creative/modes/flux/model/time'
import { CHANNEL_MAPS, CHANNEL_PICKS, type ChannelMap } from '@/lib/creative/modes/flux/model/channels'
import { sourceOf } from '@/lib/creative/modes/flux/model/document'
import { isMedia, type ClipObject } from '@/lib/creative/modes/flux/model/types'
import { Action, FOCUS, Glyph, Note, Num, Pair, Section, Select, Toggle, Words } from './fluxFields'
import { KeyButtons, Keyed, useProperty } from './fluxKeys'
import { useFluxLive, useFluxText } from './useFlux'

/** Variable speed, motion paths, masks by hand and one's own curves, in numbers and buttons (30.6–30.9): all that a hand does on the monitor and the graph is here too. */

const same = <T,>(clips: readonly ClipObject[], read: (c: ClipObject) => T): T | null => (clips.length && clips.every((c) => read(c) === read(clips[0])) ? read(clips[0]) : null)

/** How a clip's film goes by. */
export function ClipTime({ editor, clip, off }: { editor: FluxEditor; clip: ClipObject; off: boolean }) {
  const w = useFluxText().shaping
  const [ripple, setRipple] = useState(true)
  const tree = editor.payload?.tree
  const source = clip.domain.source.kind === 'media' ? tree?.objects[clip.domain.source.mediaId] : null
  if (!propertyOf(clip.domain, 'time') || (isMedia(source) && source.domain.kind === 'image')) return null
  const on = isRemapped(clip.domain)
  const film = isMedia(source) && source.domain.kind === 'video'
  return (
    <>
      <Toggle label={w.remap} on={on} disabled={off} onChange={() => void toggleRemap(editor)} />
      {on && (
        <>
          <Note>{w.remapNote}</Note>
          <Pace editor={editor} clip={clip} off={off} ripple={ripple} />
          <Toggle label={w.ripple} on={ripple} disabled={off} onChange={setRipple} />
        </>
      )}
      {film && <Select<'repeat' | 'blend'> label={w.between} value={clip.domain.between ?? 'repeat'} options={(['repeat', 'blend'] as const).map((v) => ({ value: v, label: w.betweens[v] }))} disabled={off} onChange={(v) => void setFact(editor, 'between', v === 'blend' ? v : null)} />}
    </>
  )
}

/** The stretch the playhead is in. */
function Pace({ editor, clip, off, ripple }: { editor: FluxEditor; clip: ClipObject; off: boolean; ripple: boolean }) {
  useFluxLive(editor)
  const w = useFluxText().shaping
  const section = sectionAt(clip.domain, editor.frame - clip.domain.start)
  const inside = editor.frame >= clip.domain.start && editor.frame < clip.domain.start + clip.domain.duration
  const rate = editor.sequence?.domain.rate
  return (
    <>
      <Pair>
        <Num label={w.section} suffix="%" min={1} max={10000} value={section ? section.speed * 100 : null} disabled={off || !section?.speed} onCommit={(v) => void paceHere(editor, clip, Math.abs(v) / 100, ripple)} />
        <Action icon="flux.duration" label={w.freeze} disabled={off || !inside || !rate} onClick={() => rate && void freezeHere(editor, clip, secondsToFrame(1, rate), ripple)} />
      </Pair>
      <Keyed editor={editor} ids={[clip.id]} name="time" label={w.moment} min={0} stepName="speed" disabled={off || !inside} />
      {section?.eased && <Note>{w.average}</Note>}
    </>
  )
}

const pickedOne = (c: ClipObject) => (CHANNEL_PICKS as readonly (string | undefined)[]).includes(c.domain.channels)

export function SoundSides({ editor, clips, off }: { editor: FluxEditor; clips: readonly ClipObject[]; off: boolean }) {
  const w = useFluxText().shaping
  const tree = editor.payload?.tree
  // as many as the one of them with the fewest has
  const count = Math.min(...clips.map((c) => {
    const source = tree && sourceOf(tree, c.domain.source)
    return (isMedia(source) && source.domain.file.audio?.channels) || 2
  }))
  const picks = count > 2 ? CHANNEL_PICKS.slice(0, count) : []
  return (
    <>
      <Select<ChannelMap | 'own'>
        label={w.sides}
        value={same(clips, (c) => c.domain.channels ?? 'own')}
        options={[...(['own', ...CHANNEL_MAPS] as const).map((v) => ({ value: v, label: w.side[v] })), ...picks.map((v, i) => ({ value: v, label: w.channel(i + 1) }))]}
        disabled={off}
        onChange={(v) => void setFact(editor, 'channels', v === 'own' ? null : v)}
      />
      {count > 2 && clips.every((c) => !pickedOne(c)) && <Note>{w.downmix(count)}</Note>}
    </>
  )
}

/** The way clips go, and how long the shutter is open while they do. */
export function ClipMovement({ editor, clips, off }: { editor: FluxEditor; clips: readonly ClipObject[]; off: boolean }) {
  const w = useFluxText().shaping
  const goes = clips.some((c) => turnsOf(c.domain).length > 1)
  const ids = clips.map((c) => c.id)
  return (
    <>
      {clips.some((c) => c.domain.motionBlur) && <Num label={w.shutter} suffix="°" min={1} max={720} step={10} value={same(clips, (c) => c.domain.shutter ?? SHUTTER_ANGLE)} disabled={off} onCommit={(v) => void setFact(editor, 'shutter', v === SHUTTER_ANGLE ? null : v)} />}
      {goes && (
        <div role="group" aria-label={w.path}>
          <p className="text-[10px] text-muted">{w.path}</p>
          <div className="flex gap-1">
            <Action icon="flux.path" label={w.smooth} disabled={off} onClick={() => void bendWay(editor, 'smooth', ids)} />
            <Action icon="flux.path" label={w.straight} disabled={off} onClick={() => void bendWay(editor, 'straight', ids)} />
          </div>
          <Note>{w.pathNote}</Note>
        </div>
      )}
    </>
  )
}

/** Draw on the program monitor from now on. */
export function startPen(editor: FluxEditor, clip: ClipObject): void {
  const { start, duration } = clip.domain
  if (editor.frame < start || editor.frame >= start + duration) editor.goTo(start), editor.reveal(start)
  editor.select([clip.id])
  editor.drawing = clip.id
  editor.touch()
}

export function MaskByHand({ editor, clip, off }: { editor: FluxEditor; clip: ClipObject | null; off: boolean }) {
  const w = useFluxText().shaping
  const [at, setAt] = useState(0)
  const points = clip?.domain.mask?.shape === 'path' ? (clip.domain.mask.points ?? []) : []
  const state = useProperty(editor, clip ? [clip.id] : [], 'mask.p0.x')
  if (!clip) return null
  const i = Math.min(at, Math.max(0, points.length - 1))
  const p = points[i]
  return (
    <>
      {editor.drawing === clip.id && (
        <div role="status">
          <Note>{w.drawing}</Note>
        </div>
      )}
      <Action icon="flux.mask" label={w.draw} disabled={off} onClick={() => startPen(editor, clip)} />
      {p && (
        <>
          <div className="flex items-end gap-1">
            <span className="min-w-0 flex-1">
              <Num label={`${w.point} · ${w.points(points.length)}`} whole min={1} max={points.length} value={i + 1} onCommit={(v) => setAt(v - 1)} />
            </span>
            <span className="flex h-8 items-center">
              <KeyButtons editor={editor} ids={[clip.id]} name={maskNames(clip)} label={w.animatePath} disabled={off} state={state} />
            </span>
          </div>
          <Pair>
            <Keyed editor={editor} ids={[clip.id]} name={`mask.p${i}.x`} label={`${w.point} X`} suffix="px" stepName="mask" disabled={off} />
            <Keyed editor={editor} ids={[clip.id]} name={`mask.p${i}.y`} label={`${w.point} Y`} suffix="px" stepName="mask" disabled={off} />
          </Pair>
          <div className="flex flex-wrap gap-1">
            <Action label={isCorner(p) ? w.round : w.corner} disabled={off} onClick={() => void editPoints(editor, clip.id, (all) => roundedAt(all, i, isCorner(all[i])))} />
            <Action icon="flux.add" label={w.addPoint} hideLabel disabled={off} onClick={() => editPoints(editor, clip.id, (all) => withPoint(all, i, 0.5)) && setAt(i + 1)} />
            <Action icon="flux.delete" label={w.removePoint} hideLabel disabled={off || points.length <= 3} onClick={() => void editPoints(editor, clip.id, (all) => all.filter((_, j) => j !== i))} />
          </div>
        </>
      )}
    </>
  )
}

/** Several keys at once: closer, further apart, or the other way round. */
export function KeySpacing({ editor, off }: { editor: FluxEditor; off: boolean }) {
  const w = useFluxText().shaping
  if (editor.keys.length < 2) return null
  return (
    <Section title={w.spacing(editor.keys.length)}>
      <Pair>
        <Num label={w.stretch} suffix="%" min={1} max={10000} value={100} disabled={off} onCommit={(v) => void scaleChosenKeys(editor, v / 100)} />
        <Action icon="flux.loop" label={w.reverse} disabled={off} onClick={() => void reverseChosenKeys(editor)} />
      </Pair>
    </Section>
  )
}

export function OwnEases({ editor, ease, off }: { editor: FluxEditor; ease: Ease; off: boolean }) {
  const w = useFluxText().shaping
  const [name, setName] = useState('')
  const own = useSyncExternalStore(watchEases, ownEases)
  return (
    <div role="group" aria-label={w.own} className="flex flex-col gap-1">
      {own.map((o) => (
        <span key={o.name} className="flex items-center">
          <button type="button" disabled={off} onClick={() => void easeChosenKeys(editor, o.ease)} className={`h-7 min-w-0 flex-1 cursor-pointer truncate rounded-md px-2 text-left text-[11px] hover:bg-panel2 disabled:opacity-40 ${FOCUS}`}>
            {o.name}
          </button>
          <Glyph small icon="flux.delete" label={w.forget(o.name)} onClick={() => void forgetEase(o.name)} />
        </span>
      ))}
      {typeof ease !== 'string' && (
        <div className="flex items-end gap-1">
          <span className="min-w-0 flex-1">
            <Words label={w.name} value={name} onCommit={setName} />
          </span>
          <Action icon="flux.add" label={w.keep} disabled={!name.trim()} onClick={() => keepEase(name, ease) && setName('')} />
        </div>
      )}
    </div>
  )
}

