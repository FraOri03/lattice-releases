import { useEffect, useMemo, useRef } from 'react'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { MaterialData } from '@/lib/studio3d/model'
import { cubeFaces, renderSphere, type PreviewParams } from './previewShading'
import type { EditorWords } from './editorWords'

/**
 * The inspector's "Anteprima materiale" (28.16.13): the frames' studio — a
 * graded backdrop, a ground shadow, the "Studio" tag and the sphere/cube
 * switch — around the material drawn from its PBR reduction
 * (`previewShading.ts`). Glass throws a coloured caustic on the floor, as the
 * frames' amber sphere does; nothing else does.
 */

const SPHERE = 160

function paramsOf(material: MaterialData): PreviewParams {
  return {
    color: material.color,
    metalness: material.metalness,
    roughness: material.roughness,
    transmission: material.transmission,
    ior: material.ior,
    opacity: material.opacity,
    emissive: material.emissive,
    emissiveStrength: material.emissiveStrength,
    clearcoat: material.clearcoat,
  }
}

export function MaterialPreview({
  material,
  geometry,
  onGeometry,
  words,
  large = false,
}: {
  material: MaterialData
  geometry: 'sphere' | 'cube'
  onGeometry(geometry: 'sphere' | 'cube'): void
  words: EditorWords
  large?: boolean
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const params = useMemo(() => paramsOf(material), [material])
  const key = JSON.stringify(params)
  const scale = large ? 2 : 1
  const size = SPHERE * scale

  useEffect(() => {
    if (geometry !== 'sphere') return
    const element = canvas.current
    const context = element?.getContext('2d')
    if (!element || !context) return
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    const pixels = Math.round(size * ratio)
    // one frame later, so a scrub through a value draws its last state, not every one
    const frame = requestAnimationFrame(() => {
      element.width = pixels
      element.height = pixels
      const data = renderSphere(params, pixels)
      context.putImageData(new ImageData(data, pixels, pixels), 0, 0)
    })
    return () => cancelAnimationFrame(frame)
    // `params` is followed through its serialised `key`
  }, [key, geometry, size])

  const faces = geometry === 'cube' ? cubeFaces(params) : null
  const caustic = material.transmission > 0.05 && material.metalness < 0.5
  return (
    <div
      className="relative w-full overflow-hidden rounded-[6px] border border-bord"
      style={{ height: large ? '100%' : 227, minHeight: 227, background: 'linear-gradient(180deg, #373238 0%, #282324 58%, #1b1b21 100%)' }}
      title={words.previewNote}
    >
      <div aria-hidden className="absolute left-1/2 -translate-x-1/2" style={{ bottom: `${(227 - 212) * scale}px`, width: 188 * scale, height: 46 * scale, background: 'radial-gradient(closest-side, rgba(16,9,9,0.9), rgba(16,9,9,0.57) 55%, rgba(16,9,9,0) 100%)' }} />
      {caustic && (
        <div
          aria-hidden
          className="absolute left-1/2 -translate-x-1/2"
          style={{ bottom: `${(227 - 204) * scale}px`, width: 145 * scale, height: 28 * scale, opacity: Math.min(1, material.transmission), background: `radial-gradient(closest-side, ${material.color}91, ${material.color}54 50%, ${material.color}00 100%)` }}
        />
      )}
      <div className="absolute left-1/2 -translate-x-1/2" style={{ top: 26 * scale, width: size, height: size }}>
        {geometry === 'sphere' ? (
          <canvas ref={canvas} role="img" aria-label={`${words.previewTitle}: ${material.name}`} style={{ width: size, height: size }} />
        ) : (
          faces && (
            <div role="img" aria-label={`${words.previewTitle}: ${material.name}`} className="relative size-full">
              {/* an isometric cube: three rhombi of one hexagon */}
              <div className="absolute inset-0" style={{ background: faces.top, clipPath: 'polygon(50% 10%, 90% 31%, 50% 52%, 10% 31%)' }} />
              <div className="absolute inset-0" style={{ background: faces.left, clipPath: 'polygon(10% 31%, 50% 52%, 50% 96%, 10% 75%)' }} />
              <div className="absolute inset-0" style={{ background: faces.right, clipPath: 'polygon(50% 52%, 90% 31%, 90% 75%, 50% 96%)' }} />
            </div>
          )
        )}
      </div>
      <span className="absolute top-[10px] left-[10px] flex h-[22px] w-[58px] items-center justify-center rounded-[4px] border border-[#4f4548] bg-[#29252b] text-[10px] leading-[14px] font-medium text-[#dddbe1]">{words.studio}</span>
      <div role="group" aria-label={words.previewTitle} className="absolute right-[10px] bottom-[10px] flex h-[26px] items-center rounded-[4px] border border-[#4b444a] bg-[#252328]">
        {(['sphere', 'cube'] as const).map((shape) => (
          <button
            key={shape}
            type="button"
            aria-pressed={geometry === shape}
            aria-label={shape === 'sphere' ? words.sphere : words.cube}
            title={shape === 'sphere' ? words.sphere : words.cube}
            className={`grid size-[24px] cursor-pointer place-items-center ${geometry === shape ? 'text-[#dddbe1]' : 'text-[#8d8892] hover:text-[#dddbe1]'}`}
            onClick={() => onGeometry(shape)}
          >
            <CreativeIcon id={shape === 'sphere' ? 'studio3d.mat.sphere' : 'studio3d.mat.cube'} size={16} />
          </button>
        ))}
      </div>
    </div>
  )
}
