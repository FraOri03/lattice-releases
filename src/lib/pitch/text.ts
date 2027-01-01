import type { PitchBody, PitchComponent } from './model.js'

/**
 * A deck as text (43.17): what the editor's AI actions read, and the line
 * inventory version history compares. Both used to read the slide body;
 * every deck is a Pitch deck now.
 */

/** The words a viewer reads in one component, in reading order. */
export function componentWords(c: PitchComponent): string[] {
  switch (c.type) {
    case 'text':
      return [c.text, c.citation ?? '']
    case 'table':
      return c.cells.map((row) => row.join('\t'))
    case 'chart':
      return [c.title ?? '']
    case 'metric':
      return [[c.label, c.value, c.context].filter(Boolean).join(' '), c.source ?? '']
    case 'image':
    case 'gallery':
      return c.type === 'image' ? [c.alt] : c.items.map((i) => [i.alt, i.caption].filter(Boolean).join(' — '))
    case 'panels':
      return c.panels.flatMap((p) => [p.title, p.body])
    case 'hotspot':
      return [c.alt, ...c.spots.flatMap((s) => [s.label, s.body])]
    case 'control':
      return c.options.map((o) => o.label)
    default:
      return []
  }
}

const clean = (s: string) => s.replace(/\s+\n/g, '\n').trim()

/** Each scene's title, words and script, numbered; hidden components, a heading that repeats the title and empty scenes are left out. */
export function pitchText(body: PitchBody): string {
  return body.scenes
    .map((scene, i) => {
      const title = clean(scene.title ?? '')
      // a scene is often named after its heading (a migrated deck always is): say it once
      const words = scene.components.flatMap((c) => (c.hidden ? [] : componentWords(c))).map(clean).filter((w) => w && w !== title)
      const lines = [title, ...words, clean(scene.script ?? '')].filter(Boolean)
      return lines.length ? [`# ${i + 1}`, ...lines].join('\n') : ''
    })
    .filter(Boolean)
    .join('\n\n')
}

/** A stable line per component (type, position, words) and per scene script: what a version diff compares. */
export function pitchInventory(body: PitchBody): string {
  return body.scenes
    .map((scene, i) => {
      const lines = scene.components.map((c) => {
        const words = componentWords(c).filter(Boolean).join(' / ').replace(/\n/g, ' ⏎ ')
        return `  ${c.type} @ ${Math.round(c.x)},${Math.round(c.y)}${words ? `: ${words}` : ''}`
      })
      const script = scene.script?.trim() ? `\n  script: ${scene.script.replace(/\n/g, ' ⏎ ')}` : ''
      return `scene ${i + 1} ${scene.title}\n${lines.join('\n')}${script}`
    })
    .join('\n')
}
