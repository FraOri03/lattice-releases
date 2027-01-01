import { usePhotoStore } from '@/store/photoStore'
import type { PhotoCameraElement, PhotoShot } from '@/types/photo'
import { useStudioWords } from './studioWords'

const DEG = Math.PI / 180
const WIDTH = 640
const HEIGHT = 360

export function PhotoCameraView({ shot }: { shot: PhotoShot }) {
  const t = useStudioWords()
  const selected = usePhotoStore((s) => s.selectedElementId)
  const cameras = shot.elements.filter((el): el is PhotoCameraElement => el.type === 'camera' && !el.hidden)
  const camera = cameras.find((el) => el.id === selected) ?? cameras[0]
  if (!camera) return <p className="grid h-full place-items-center text-xs text-muted">{t.noCamera}</p>

  const heading = camera.rotation * DEG
  const tilt = camera.tilt * DEG
  const focal = WIDTH / (2 * Math.tan(Math.max(1, Math.min(179, camera.fov)) * DEG / 2))
  const subjects = shot.elements.flatMap((element) => {
    if (element.type !== 'person' || element.hidden) return []
    const dx = element.x - camera.x
    const dy = element.y - camera.y
    const horizontal = dx * Math.cos(heading) + dy * Math.sin(heading)
    const forward = dx * Math.sin(heading) - dy * Math.cos(heading)
    const project = (height: number) => {
      const up = height - camera.cameraHeight
      const depth = forward * Math.cos(tilt) + up * Math.sin(tilt)
      if (depth <= 1) return null
      const vertical = up * Math.cos(tilt) - forward * Math.sin(tilt)
      return { x: WIDTH / 2 + focal * horizontal / depth, y: HEIGHT / 2 - focal * vertical / depth }
    }
    const top = project(element.personHeight)
    const base = project(0)
    if (!top || !base || base.y <= top.y) return []
    return [{ element, top, base, depth: forward }]
  }).sort((a, b) => b.depth - a.depth)

  return (
    <section className="flex h-full flex-col items-center justify-center gap-2 overflow-hidden bg-bg p-3">
      <svg role="img" aria-label={t.cameraFraming} viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="aspect-video max-h-[90%] w-full max-w-4xl border border-bord bg-panel">
        <g transform={`rotate(${-camera.roll} ${WIDTH / 2} ${HEIGHT / 2})`}>
          {subjects.map(({ element, top, base }) => (
            <g key={element.id}>
              <line x1={top.x} y1={top.y} x2={base.x} y2={base.y} stroke={element.color} strokeWidth={Math.max(2, (base.y - top.y) / 5)} strokeLinecap="round" />
              <text x={base.x} y={base.y + 17} textAnchor="middle" fill="currentColor" fontSize={12}>{element.name}</text>
            </g>
          ))}
        </g>
        {/* an empty frame is a camera pointed away from the set: say so (#767) */}
        {subjects.length === 0 && (
          <text x={WIDTH / 2} y={HEIGHT / 2} textAnchor="middle" fill="currentColor" opacity={0.6} fontSize={13}>
            {t.nothingInFrame}
          </text>
        )}
      </svg>
      <span className="text-xs text-muted">{camera.name} · {camera.focalLength} mm · {t.cameraFraming}</span>
    </section>
  )
}
