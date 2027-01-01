import { requestPanel } from '../../../shell/panelRequests'
import { endOf, sourceFrame } from '../model/document'
import { secondsToFrame } from '../model/time'
import { isMedia } from '../model/types'
import type { FluxPlayer } from '../playback/player'
import type { Stretch } from '../playback/rendered'
import type { FluxEditor } from './editor'
import { EASES } from '../model/animate'
import * as motion from './motion'
import * as ops from './ops'
import * as shaping from './shaping'
import { toolOf } from './tools'

/** The transport of the monitors, given by whoever has a screen and a loudspeaker. */
export interface Transport {
  toggle(name?: 'source' | 'program'): void
  stop(): void
  shuttle(direction: 1 | -1): void
  playRange(): void
  playAround?(): void
  /** What of the sequence is worth drawing ahead, and what is drawn. */
  readonly stretches?: readonly Stretch[]
}

export interface FluxHost {
  /** The program monitor's player, for what measures its picture and its sound. */
  program?: FluxPlayer
  transport: Transport | null
  /** Ask for files, to import or for one source to be found again. */
  pickFiles(relink?: string): void
  /** Import files dropped somewhere; the sources they are now. */
  takeFiles(files: readonly File[]): Promise<readonly string[]>
  saveFrame(): void
  /** Hand the frame to Forge as an image, to Folio on a page, or to Forge and back over the film. */
  sendFrame?(to: 'forge' | 'folio' | 'retouch'): void
  /** Ask for the numbered pictures of a film. */
  pickNumbered?(): void
  /** Put a file that was made here in the project's library, as one taken in is; its id there. */
  register?(name: string, m: { hash: string; mimeType: string; bytes: number }): string
}

/** Who shows an editor, by editor: a command run from a menu finds its window. */
const hosts = new WeakMap<FluxEditor, FluxHost>()
export const setHost = (e: FluxEditor, host: FluxHost | null): void => void (host ? hosts.set(e, host) : hosts.delete(e))
export const hostOf = (e: FluxEditor): FluxHost | null => hosts.get(e) ?? null

export interface FluxCommandSpec {
  id: string
  name: string
  mutates: boolean
  key?: string
  /** Another key for it, not in the reference. */
  also?: string
  run(editor: FluxEditor): unknown
}

const cmd = <N extends string>(name: N, mutates: boolean, run: (e: FluxEditor) => unknown, key?: string, also?: string) => ({ id: `flux.${name}`, name, mutates, run, key, also }) as const
const panel = (name: string) => () => requestPanel({ panelId: `flux.${name}` })

/** Step the monitor looked at. */
const by = (e: FluxEditor, frames: number) => {
  hostOf(e)?.transport?.stop()
  if (e.focus === 'source' && e.source) return e.goTo(e.source.frame + frames, 'source', true)
  e.goTo(e.frame + frames, 'program', true)
  e.reveal(e.frame)
}
const to = (e: FluxEditor, where: 'start' | 'end') => {
  hostOf(e)?.transport?.stop()
  if (e.focus === 'source' && e.source) return e.goTo(where === 'start' ? 0 : Number.isFinite(e.sourceSpan) ? e.sourceSpan : 0, 'source')
  e.goTo(where === 'start' ? 0 : e.length)
  e.reveal(e.frame)
}
const toMark = (e: FluxEditor, which: 'in' | 'out') => {
  const at = e.focus === 'source' && e.source ? ops.sourceMarks(e)[which] : e.sequence?.domain.range[which]
  if (at != null) by(e, (which === 'out' ? at - 1 : at) - (e.focus === 'source' && e.source ? e.source.frame : e.frame))
}
/** What was copied last: keys, or clips. */
let keysHeld = false
/** A key where the playhead is, for each. */
const keyed = (e: FluxEditor, names: readonly string[]) => names.forEach((name) => motion.toggleKey(e, name, motion.effectTargets(e, 'video')))
/** The precise trims, on the edge chosen: with nothing chosen, the tool. */
const nudgeEdge = (e: FluxEditor, frames: number) => {
  const kind = e.tool === 'ripple' || e.tool === 'roll' || e.tool === 'slip' || e.tool === 'slide' ? e.tool : null
  if (kind && e.editPoint) return e.edit(ops.trimBy(e, kind, e.editPoint.clipId, e.editPoint.edge, frames), kind)
  return ops.nudge(e, frames)
}

const TABLE = [
  /* playing */
  cmd('play', false, (e) => hostOf(e)?.transport?.toggle(), ' '),
  cmd('shuttleBack', false, (e) => hostOf(e)?.transport?.shuttle(-1), 'j'),
  cmd('stop', false, (e) => hostOf(e)?.transport?.stop(), 'k'),
  cmd('shuttleOn', false, (e) => hostOf(e)?.transport?.shuttle(1), 'l'),
  cmd('playRange', false, (e) => hostOf(e)?.transport?.playRange(), 'shift+ '),
  cmd('playAround', false, (e) => hostOf(e)?.transport?.playAround?.(), 'shift+k'),
  cmd('loop', false, (e) => e.prefer({ loop: !e.preferences.loop })),
  cmd('nextFrame', false, (e) => by(e, 1), 'ArrowRight'),
  cmd('previousFrame', false, (e) => by(e, -1), 'ArrowLeft'),
  cmd('forward', false, (e) => by(e, ops.bigStep(e)), 'shift+ArrowRight'),
  cmd('back', false, (e) => by(e, -ops.bigStep(e)), 'shift+ArrowLeft'),
  cmd('toStart', false, (e) => to(e, 'start'), 'Home'),
  cmd('toEnd', false, (e) => to(e, 'end'), 'End'),
  cmd('nextCut', false, (e) => ops.toCut(e, 1), 'ArrowDown'),
  cmd('previousCut', false, (e) => ops.toCut(e, -1), 'ArrowUp'),
  cmd('nextMarker', false, (e) => ops.toMarker(e, 1), 'shift+m'),
  cmd('previousMarker', false, (e) => ops.toMarker(e, -1), 'mod+shift+m'),
  cmd('otherMonitor', false, (e) => {
    e.focus = e.focus === 'source' || !e.source ? 'program' : 'source'
    e.touch()
  }, 'shift+q'),
  /* marking */
  cmd('markIn', true, (e) => ops.mark(e, 'in'), 'i'),
  cmd('markOut', true, (e) => ops.mark(e, 'out'), 'o'),
  cmd('markClip', true, (e) => ops.markClip(e), 'x'),
  cmd('clearMarks', true, (e) => ops.mark(e, 'clear'), 'mod+shift+x'),
  cmd('toIn', false, (e) => toMark(e, 'in'), 'shift+i'),
  cmd('toOut', false, (e) => toMark(e, 'out'), 'shift+o'),
  cmd('addMarker', true, (e) => ops.addMarker(e), 'm'),
  /* putting sources in */
  cmd('insert', true, (e) => ops.putFromMonitor(e, 'insert'), ','),
  cmd('overwrite', true, (e) => ops.putFromMonitor(e, 'overwrite'), '.'),
  cmd('fitToFill', true, (e) => ops.putFromMonitor(e, 'overwrite', true)),
  cmd('lift', true, (e) => ops.liftMarked(e, false), 'g'),
  cmd('extract', true, (e) => ops.liftMarked(e, true), 'shift+g'),
  cmd('matchFrame', false, (e) => {
    const [c] = e.selection().filter((x) => x.domain.start <= e.frame && endOf(x) > e.frame)
    if (c && c.domain.source.kind !== 'graphic') e.openSource(c.domain.source, Math.floor(sourceFrame(c.domain, e.frame - c.domain.start)))
  }, 'f'),
  /* cutting */
  cmd('split', true, (e) => ops.splitAtPlayhead(e), 'mod+b'),
  cmd('splitAll', true, (e) => ops.splitAtPlayhead(e, true), 'mod+shift+b'),
  cmd('trimStart', true, (e) => ops.trimHere(e, 'head'), 'q'),
  cmd('trimEnd', true, (e) => ops.trimHere(e, 'tail'), 'w'),
  cmd('nudgeBack', true, (e) => nudgeEdge(e, -1), 'alt+ArrowLeft'),
  cmd('nudgeOn', true, (e) => nudgeEdge(e, 1), 'alt+ArrowRight'),
  cmd('nudgeFarBack', true, (e) => nudgeEdge(e, -ops.bigStep(e)), 'alt+shift+ArrowLeft'),
  cmd('nudgeFarOn', true, (e) => nudgeEdge(e, ops.bigStep(e)), 'alt+shift+ArrowRight'),
  // with keys chosen, they are what is deleted
  cmd('delete', true, (e) => (e.keys.length ? motion.deleteChosenKeys(e) : ops.deleteSelection(e)), 'Delete', 'Backspace'),
  cmd('rippleDelete', true, (e) => ops.deleteSelection(e, true), 'shift+Delete', 'shift+Backspace'),
  cmd('closeGap', true, (e) => ops.closeGapHere(e)),
  /* clips */
  cmd('copy', false, (e) => (keysHeld = e.keys.length > 0) ? motion.copyKeys(e) : ops.copy(e), 'mod+c'),
  cmd('cut', true, (e) => ops.copy(e) && ops.deleteSelection(e), 'mod+x'),
  cmd('paste', true, (e) => (keysHeld && motion.hasCopiedKeys() && e.selected.size ? motion.pasteKeys(e) : ops.paste(e)), 'mod+v'),
  cmd('pasteInsert', true, (e) => ops.paste(e, 'insert'), 'mod+shift+v'),
  cmd('duplicate', true, (e) => ops.duplicate(e), 'mod+d'),
  cmd('selectAll', false, (e) => e.selectAll(), 'mod+a'),
  cmd('nextClip', false, (e) => ops.selectBeside(e, 1), 'mod+ArrowRight'),
  cmd('previousClip', false, (e) => ops.selectBeside(e, -1), 'mod+ArrowLeft'),
  cmd('clipAbove', false, (e) => ops.selectAcross(e, 1), 'mod+ArrowUp'),
  cmd('clipBelow', false, (e) => ops.selectAcross(e, -1), 'mod+ArrowDown'),
  cmd('deselect', false, (e) => e.select([]), 'mod+shift+a'),
  cmd('link', true, (e) => ops.toggleLink(e), 'mod+l'),
  cmd('enable', true, (e) => ops.toggleEnabled(e), 'shift+e'),
  cmd('speed', true, (e) => {
    if (e.selected.size) (e.dialog = { kind: 'speed' }), e.touch()
  }, 'shift+r'),
  cmd('reverse', true, (e) => {
    const [first] = e.selection()
    return !!first && ops.retime(e, first.domain.speed, { reversed: !first.domain.reversed })
  }),
  /* what is done to them */
  cmd('copyLook', false, (e) => motion.copyLook(e), 'mod+alt+c'),
  cmd('pasteLook', true, (e) => motion.pasteLook(e), 'mod+alt+v'),
  cmd('addTransition', true, (e) => motion.addTransition(e), 'shift+d'),
  cmd('nest', true, (e) => motion.nestSelection(e), 'mod+alt+g'),
  cmd('keyPosition', true, (e) => keyed(e, ['x', 'y']), 'alt+p'),
  cmd('keyScale', true, (e) => keyed(e, ['scale']), 'alt+s'),
  cmd('keyRotation', true, (e) => keyed(e, ['rotation']), 'alt+r'),
  cmd('keyOpacity', true, (e) => keyed(e, ['opacity']), 'alt+t'),
  cmd('nextKey', false, (e) => motion.toKey(e, 1), 'alt+k'),
  cmd('previousKey', false, (e) => motion.toKey(e, -1), 'alt+j'),
  cmd('reverseKeys', true, (e) => shaping.reverseChosenKeys(e)),
  cmd('smoothPath', true, (e) => shaping.bendWay(e, 'smooth', motion.effectTargets(e, 'video'))),
  cmd('straightPath', true, (e) => shaping.bendWay(e, 'straight', motion.effectTargets(e, 'video'))),
  cmd('remapTime', true, (e) => shaping.toggleRemap(e), 'mod+alt+t'),
  cmd('freezeFrame', true, (e) => {
    const [c] = e.selection()
    if (c && e.sequence) shaping.freezeHere(e, c, secondsToFrame(1, e.sequence.domain.rate))
    else e.say('refused.nothing')
  }),
  cmd('easyEase', true, (e) => motion.easeChosenKeys(e, EASES.easeInOut), 'F9'),
  /* how one works */
  cmd('snapping', false, (e) => e.prefer({ snapping: !e.preferences.snapping }), 's'),
  cmd('linkedSelection', false, (e) => e.prefer({ linked: !e.preferences.linked }), 'shift+l'),
  /* the project */
  cmd('import', true, (e) => hostOf(e)?.pickFiles(), 'mod+i'),
  // finding a film again changes nothing in the project: who only looks at it needs that too
  cmd('relink', false, (e) => {
    const chosen = [...e.chosen].map((id) => e.payload?.tree.objects[id]).find((o) => isMedia(o)) ?? e.offline()[0]
    if (chosen) hostOf(e)?.pickFiles(chosen.id)
    else e.say('nothingOffline')
  }),
  cmd('newSequence', true, (e) => {
    e.dialog = { kind: 'sequence', id: null }
    e.touch()
  }, 'mod+alt+s'),
  cmd('sequenceSettings', true, (e) => {
    e.dialog = e.sequenceId ? { kind: 'sequence', id: e.sequenceId } : null
    e.touch()
  }),
  cmd('newBin', true, (e) => ops.newBin(e), 'mod+alt+b'),
  cmd('addVideoTrack', true, (e) => ops.addTrack(e, 'video')),
  cmd('addAudioTrack', true, (e) => ops.addTrack(e, 'audio')),
  cmd('saveFrame', false, (e) => hostOf(e)?.saveFrame(), 'mod+shift+f'),
  cmd('frameToForge', false, (e) => hostOf(e)?.sendFrame?.('forge')),
  cmd('retouchFrame', true, (e) => hostOf(e)?.sendFrame?.('retouch')),
  cmd('frameToFolio', false, (e) => hostOf(e)?.sendFrame?.('folio')),
  cmd('importNumbered', true, (e) => hostOf(e)?.pickNumbered?.()),
  /* panels */
  cmd('openMedia', false, panel('media')),
  cmd('openSequences', false, panel('sequences')),
  cmd('openClip', false, panel('clip')),
  cmd('openTrim', false, panel('trim')),
  cmd('openMarkers', false, panel('markers')),
  cmd('openCurves', false, panel('curves')),
  cmd('openEffects', false, panel('effects')),
  cmd('openTitles', false, panel('titles')),
  cmd('openMixer', false, panel('mixer')),
  cmd('openExport', false, panel('export'), 'mod+m'),
  cmd('openGenerate', false, panel('generate')),
] as const satisfies readonly FluxCommandSpec[]

export type FluxCommandName = (typeof TABLE)[number]['name']
export const FLUX_COMMANDS: readonly (FluxCommandSpec & { name: FluxCommandName })[] = TABLE

const BY_ID = new Map(FLUX_COMMANDS.map((c) => [c.id, c]))
export const fluxCommand = (id: string): FluxCommandSpec | undefined => BY_ID.get(id)

/** Run a command of the shell's or of Flux's; `false` when it is neither. */
export function runFluxCommand(editor: FluxEditor, id: string, canEdit: boolean): boolean {
  if (id === 'history.undo') return canEdit && editor.undo(), true
  if (id === 'history.redo') return canEdit && editor.redo(), true
  if (id === 'shell.fit' || id === 'shell.zoomToSelection') return editor.fit(), true
  if (id === 'shell.zoomIn') return editor.zoomBy(1.5), true
  if (id === 'shell.zoomOut') return editor.zoomBy(1 / 1.5), true
  // the tool in hand is the shell's to say as well: it goes on to choose it
  const tool = toolOf(id)
  if (tool) return editor.setTool(tool), false
  const c = BY_ID.get(id)
  if (!c) return false
  if (c.mutates && !canEdit) return true
  c.run(editor)
  return true
}
