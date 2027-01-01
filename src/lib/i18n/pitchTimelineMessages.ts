/** Lattice Pitch, the step timeline and state graph (43.7). Fetched with the editor. */

import type { ChangeKind } from '@/lib/pitch/timeline'
import type { StepTrigger } from '@/lib/pitch/model'

const seconds = (ms: number) => `${(ms / 1000).toFixed(ms % 100 ? 2 : 1)} s`
const pad = (n: number) => String(n).padStart(2, '0')
/** a clock reading, minutes:seconds.tenths, as the map studio's timeline shows it */
const stamp = (ms: number) => {
  const tenths = Math.round(ms / 100)
  return `${pad(Math.floor(tenths / 600))}:${pad(Math.floor(tenths / 10) % 60)}.${tenths % 10}`
}

const en = {
  timeline: 'Timeline',
  stateGraph: 'State graph',
  close: 'Close timeline',
  where: (scene: number, step: number) => `Scene ${pad(scene)} · Step ${pad(step)}`,
  stepsInScene: (n: number) => `${n} ${n === 1 ? 'step' : 'steps'}`,
  seconds,
  length: (ms: number) => `Step length ${seconds(ms)}`,
  zoomIn: 'Zoom the timeline in',
  zoomOut: 'Zoom the timeline out',
  preview: 'Preview',
  entry: 'Entry state',
  noTracks: 'No step changes anything yet. Pick a later step, then move, hide or show a component on the stage.',
  bar: (name: string, step: number, delay: number, duration: number) =>
    `${name}, step ${step}: starts at ${seconds(delay)}, lasts ${seconds(duration)}. Arrows move it, Alt+arrows change its length.`,
  trigger: {
    click: 'Advance on click',
    'after-previous': 'Plays after the previous step',
    'with-previous': 'Plays with the previous step',
  } satisfies Record<StepTrigger, string>,
  change: {
    shown: 'reveal',
    hidden: 'hide',
    moved: 'move',
    resized: 'resize',
    faded: 'fade',
    rotated: 'rotate',
    camera: 'camera',
    emphasis: 'emphasis',
    changed: 'change',
  } satisfies Record<ChangeKind, string>,
  graphHint: 'Each step is a state of the scene. Going forward plays the change; going back restores the saved state.',
  unchanged: 'No change',
  // the scene as one run of time, as in a video editor (after 43)
  stamp,
  play: 'Play',
  pause: 'Pause',
  toStart: 'Back to the start',
  prevStep: 'Previous step',
  nextStep: 'Next step',
  playhead: 'Playhead',
  steps: 'Steps',
  sceneTime: 'Scene time',
  waits: 'The presentation waits for a click here',
  onSlide: (name: string) => `${name} on the slide`,
  openMap: 'Open this map’s own timeline in the map studio',
  mapStop: (label: string, ms: number) => `${label} · ${seconds(ms)}`,
  /** the label of a step a movement makes after the entry */
  motionStep: 'Motion',
  opening: 'Opening view',
  firstStep: 'Entry',
  playKey: 'Play or pause (Space)',
  stepLength: (step: number, ms: number) => `Step ${step} lasts ${seconds(ms)}. Drag its end or use the arrows to change it.`,
  clockHelp:
    'Space plays · drag the playhead to preview the slide at that moment · drag a bar to delay it, its end to change its length (Alt: no snapping) · drag a step’s end to trim it · Ctrl+wheel zooms · double-click a map’s row for its own timeline',
}

const it: typeof en = {
  timeline: 'Timeline',
  stateGraph: 'Grafo degli stati',
  close: 'Chiudi la timeline',
  where: (scene, step) => `Scena ${pad(scene)} · Passo ${pad(step)}`,
  stepsInScene: (n) => `${n} ${n === 1 ? 'passo' : 'passi'}`,
  seconds,
  length: (ms) => `Durata del passo ${seconds(ms)}`,
  zoomIn: 'Ingrandisci la timeline',
  zoomOut: 'Riduci la timeline',
  preview: 'Anteprima',
  entry: 'Stato d’ingresso',
  noTracks: 'Nessun passo cambia ancora qualcosa. Scegli un passo successivo, poi sposta, nascondi o mostra un componente sul palco.',
  bar: (name, step, delay, duration) =>
    `${name}, passo ${step}: parte a ${seconds(delay)}, dura ${seconds(duration)}. Le frecce lo spostano, Alt+frecce ne cambiano la durata.`,
  trigger: {
    click: 'Avanza al clic',
    'after-previous': 'Parte dopo il passo precedente',
    'with-previous': 'Parte con il passo precedente',
  },
  change: {
    shown: 'mostra',
    hidden: 'nascondi',
    moved: 'sposta',
    resized: 'ridimensiona',
    faded: 'dissolvi',
    rotated: 'ruota',
    camera: 'camera',
    emphasis: 'enfasi',
    changed: 'cambia',
  },
  graphHint: 'Ogni passo è uno stato della scena. Andando avanti la modifica si anima; tornando indietro si ripristina lo stato salvato.',
  unchanged: 'Nessuna modifica',
  stamp,
  play: 'Riproduci',
  pause: 'Pausa',
  toStart: 'Torna all’inizio',
  prevStep: 'Passo precedente',
  nextStep: 'Passo successivo',
  playhead: 'Testina',
  steps: 'Passi',
  sceneTime: 'Tempo della scena',
  waits: 'Qui la presentazione aspetta un clic',
  onSlide: (name) => `${name} sulla slide`,
  openMap: 'Apri la timeline di questa mappa nello studio mappe',
  mapStop: (label, ms) => `${label} · ${seconds(ms)}`,
  motionStep: 'Movimento',
  opening: 'Vista d’apertura',
  firstStep: 'Ingresso',
  playKey: 'Riproduci o metti in pausa (Spazio)',
  stepLength: (step, ms) => `Il passo ${step} dura ${seconds(ms)}. Trascinane la fine o usa le frecce per cambiarlo.`,
  clockHelp:
    'Spazio riproduce · trascina la testina per vedere la slide in quell’istante · trascina una barra per ritardarla, la sua fine per cambiarne la durata (Alt: senza aggancio) · trascina la fine di un passo per accorciarlo · Ctrl+rotella ingrandisce · doppio clic sulla riga di una mappa per la sua timeline',
}

export const timelineCopy = { en, it }
export type TimelineCopy = typeof en
