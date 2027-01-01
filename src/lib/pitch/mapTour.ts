import { createStep, type MapComponent, type MapStop, type PitchStep } from './model'
import { frameStop } from './mapEdit'

export function checkpoints(map: MapComponent, overview: string, orbit: string): MapStop[] {
  const opening = { ...frameStop('terrain', map.markers, overview), tilt: 85, heading: 0 }
  opening.zoom = Math.min(1.6, opening.zoom)
  const points = map.markers.map(({ x, y, label }, i) => ({
    x, y, label, zoom: i === map.markers.length - 1 ? 5 : 3, tilt: i === map.markers.length - 1 ? 34 : 50, heading: (i * 32) % 360,
  }))
  const last = points.at(-1)
  return last ? [opening, ...points, { ...last, label: orbit, orbit: true }] : [opening]
}

export function tourSteps(map: MapComponent, auto: boolean, seconds: number): PitchStep[] {
  return map.stops.slice(1).map((s, i) => createStep({
    label: s.label, durationMs: Math.round(1000 * (map.world && s.duration!==undefined ? s.duration : seconds * (s.orbit ? 2 : 1))),
    trigger: auto && i > 0 ? 'after-previous' : 'click', easing: 'ease-in-out',
    patches: { [map.id]: { props: { stop: i + 1, mapTour: true, revealed: !map.world && map.routeFromMarkers ? Math.min(map.markers.length, i + 1) : map.markers.length } } },
  }))
}

/** Regeneration must not delete other components' edits or authored steps. */
export function replaceTour(steps: PitchStep[], id: string, next: PitchStep[]): PitchStep[] {
  const kept = steps.flatMap((step, i) => {
    const patch = step.patches[id]
    if (i === 0 || !patch?.props?.mapTour) return [step]
    const props = { ...patch.props }
    delete props.stop
    delete props.mapTour
    delete props.revealed
    const patches = { ...step.patches }
    const clean = { ...patch }
    if (Object.keys(props).length) clean.props = props
    else delete clean.props
    if (Object.keys(clean).length) patches[id] = clean
    else delete patches[id]
    return Object.keys(patches).length ? [{ ...step, patches }] : []
  })
  return [...kept, ...next]
}
