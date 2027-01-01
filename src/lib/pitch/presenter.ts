import { presentableScenes, type PitchBody, type PitchScene } from './model'

/**
 * What the presenter view reads from a deck (43.5): pace, what comes next,
 * the private cue, and the whole script for printing. Pure, so the session
 * can be tested without windows.
 */

/** 402 → "06:42"; past an hour "1:02:03". Negative counts as zero. */
export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${String(m).padStart(2, '0')}:${ss}`
}

/** The planned length of the decks that present, in seconds; 0 when no scene has one. */
export function plannedSeconds(bodies: PitchBody[]): number {
  let total = 0
  for (const b of bodies) for (const s of presentableScenes(b)) total += s.durationSec ?? 0
  return total
}

export type UpNext =
  | { kind: 'step'; label: string; index: number; of: number; sceneTitle: string }
  | { kind: 'scene'; title: string; index: number }
  | null

/** The next click: a step in this scene, or the next scene's opening. */
export function upNext(body: PitchBody, scene: number, step: number): UpNext {
  const scenes = presentableScenes(body)
  const s = scenes[scene]
  if (!s) return null
  if (step < s.steps.length - 1) {
    const k = step + 1
    return { kind: 'step', label: s.steps[k].label, index: k + 1, of: s.steps.length, sceneTitle: s.title }
  }
  const n = scenes[scene + 1]
  return n ? { kind: 'scene', title: n.title, index: scene + 2 } : null
}

/** The cue for this moment: the step's own, else the scene's. */
export function cueAt(scene: PitchScene | undefined, step: number): string {
  if (!scene) return ''
  return scene.steps[step]?.cue?.trim() || scene.cue?.trim() || ''
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

export interface ScriptLabels {
  title: string
  scene: string
  cue: string
  planned: string
  noScript: string
}

/**
 * Every deck's script as one printable page: each scene's title, planned
 * time, script and cues, in presenting order.
 */
export function scriptDocument(decks: { title: string; body: PitchBody }[], L: ScriptLabels, lang = 'en'): string {
  const parts: string[] = []
  for (const d of decks) {
    parts.push(`<h1>${esc(d.title)}</h1>`)
    presentableScenes(d.body).forEach((s, i) => {
      const cues = [s.cue, ...s.steps.map((st) => st.cue)].filter((c): c is string => !!c?.trim())
      parts.push(
        `<section><h2><span>${L.scene} ${String(i + 1).padStart(2, '0')}</span> ${esc(s.title)}</h2>` +
          (s.durationSec ? `<p class="m">${L.planned} ${formatClock(s.durationSec)}</p>` : '') +
          (s.script.trim() ? s.script.trim().split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('') : `<p class="m">${L.noScript}</p>`) +
          cues.map((c) => `<p class="cue"><b>${L.cue}</b> ${esc(c)}</p>`).join('') +
          '</section>',
      )
    })
  }
  return [
    '<!doctype html>',
    `<html lang="${esc(lang)}"><head><meta charset="utf-8"><title>${esc(L.title)}</title>`,
    '<style>body{font:14px/1.55 Inter,system-ui,sans-serif;color:#111;max-width:720px;margin:32px auto;padding:0 24px}',
    'h1{font-size:22px;margin:32px 0 8px}h2{font-size:16px;margin:24px 0 6px}h2 span{color:#888;font-weight:500;margin-right:6px}',
    'section{break-inside:avoid}.m{color:#777;font-size:12px}.cue{border-left:3px solid #ff9a3c;padding-left:8px;font-size:13px}</style>',
    `</head><body>${parts.join('\n')}</body></html>`,
  ].join('\n')
}
