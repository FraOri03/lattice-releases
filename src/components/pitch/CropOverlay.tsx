import { useEffect, useRef, useState } from 'react'
import type { ImageComponent, PitchBody, PitchComponent } from '@/lib/pitch/model'
import type { ResolvedComponent } from '@/lib/pitch/steps'
import { resolveAppAsset } from '@/lib/pitch/appAssets'
import { cropTo, panCrop, pictureRect, startCrop, type Crop, type Rect } from '@/lib/pitch/arrange'
import { arrangeCopy } from '@/lib/i18n/pitchArrangeMessages'
import { useLocale } from '@/lib/i18n'
import { Hint, type StagePatch } from './StageOverlays'

/**
 * Cropping a picture on the stage (after 43), as Figma does: the whole picture
 * shows faintly around the frame, an edge or a corner moves the frame — the
 * box — over a picture that stays where it is, and a drag inside slides the
 * picture under the frame. Entered by double-clicking a picture or from its
 * inspector; Enter, "Done" or a click outside leaves.
 *
 * The crop is the component's own (`ImageComponent.crop`); the frame is its
 * box, written at the step on screen like any resize.
 */

type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw'
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w']

/** A picture's own size, once its file has loaded. */
export function naturalSize(url: string): Promise<{ w: number; h: number } | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => resolve(img.naturalWidth && img.naturalHeight ? { w: img.naturalWidth, h: img.naturalHeight } : null)
    img.onerror = () => resolve(null)
    img.src = url
  })
}

const RULE = 'rgba(255,255,255,.45)'
const thirds = (side: string) =>
  `linear-gradient(to ${side}, transparent calc(33.33% - .5px), ${RULE} 0 calc(33.33% + .5px), transparent 0 calc(66.66% - .5px), ${RULE} 0 calc(66.66% + .5px), transparent 0)`
const THIRDS = `${thirds('right')}, ${thirds('bottom')}`

const rectOf = (c: { x: number; y: number; w: number; h: number }): Rect => ({ x: c.x, y: c.y, w: c.w, h: c.h })

interface Drag {
  handle?: Handle
  x: number
  y: number
  box: Rect
  crop: Crop
  picture: Rect
  moved: boolean
}

export function CropOverlay({
  c,
  body,
  scale,
  onPatch,
  onSeal,
  onExit,
}: {
  c: ResolvedComponent & ImageComponent
  body: PitchBody
  scale: number
  onPatch: StagePatch
  onSeal: () => void
  onExit: () => void
}) {
  const t = arrangeCopy[useLocale()]
  const layer = useRef<HTMLDivElement>(null)
  const drag = useRef<Drag | null>(null)
  const [url, setUrl] = useState<string>()
  // before the first crop, what the box shows now: needs the picture's own size
  const [initial, setInitial] = useState<{ box: Rect; crop: Crop } | null>(null)

  useEffect(() => {
    let alive = true
    void resolveAppAsset(body.assets[c.assetId]).then(async (u) => {
      if (!alive || !u) return
      setUrl(u)
      if (c.crop) return
      const natural = await naturalSize(u)
      if (alive && natural) setInitial(startCrop(rectOf(c), natural, c.fit, c.focal))
    })
    return () => {
      alive = false
    }
    // the picture is read once per crop session
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.assetId])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Enter' && !(e.target as HTMLElement | null)?.closest?.('input,textarea,select,[contenteditable="true"]')) {
        e.preventDefault()
        onExit()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onExit])

  const current = c.crop ? { box: rectOf(c), crop: c.crop } : initial
  const picture = current ? pictureRect(current.box, current.crop) : null

  const point = (e: { clientX: number; clientY: number }) => {
    const r = layer.current!.getBoundingClientRect()
    return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale }
  }
  const write = (box: Rect, crop: Crop) => onPatch({ crop, ...box } as Partial<PitchComponent>, 'live')

  const down = (e: React.PointerEvent, handle?: Handle) => {
    if (e.button !== 0 || !current || !picture) return
    e.stopPropagation()
    onSeal()
    const p = point(e)
    drag.current = { handle, x: p.x, y: p.y, box: current.box, crop: current.crop, picture, moved: false }
    try {
      layer.current!.setPointerCapture?.(e.pointerId)
    } catch {
      // a pointer the browser no longer tracks: the drag still follows the layer
    }
  }
  const move = (e: React.PointerEvent) => {
    const d = drag.current
    if (!d) return
    const p = point(e)
    const dx = p.x - d.x
    const dy = p.y - d.y
    if (!d.moved && Math.hypot(dx, dy) * scale < 2) return
    d.moved = true
    if (!d.handle) {
      // the picture slides under a frame that stays
      write(d.box, panCrop(d.crop, -dx / d.picture.w, -dy / d.picture.h))
      return
    }
    const h = d.handle
    const b = d.box
    const left = h.includes('w') ? b.x + dx : b.x
    const top = h.includes('n') ? b.y + dy : b.y
    const right = h.includes('e') ? b.x + b.w + dx : b.x + b.w
    const bottom = h.includes('s') ? b.y + b.h + dy : b.y + b.h
    const next = cropTo(d.picture, { x: Math.min(left, right), y: Math.min(top, bottom), w: Math.abs(right - left), h: Math.abs(bottom - top) })
    write(next.box, next.crop)
  }
  const up = () => {
    const d = drag.current
    drag.current = null
    if (d?.moved) onSeal()
  }

  const line = 1.5 / scale
  const size = 10 / scale
  return (
    <div
      ref={layer}
      className="absolute inset-0 z-10 touch-none"
      onPointerDown={(e) => {
        // a click outside the picture ends the crop, as in Figma
        if (e.target === e.currentTarget) {
          e.stopPropagation()
          onExit()
        }
      }}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => (drag.current = null)}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {picture && url && (
        <img
          src={url}
          alt=""
          draggable={false}
          className="pointer-events-none absolute max-w-none opacity-35"
          style={{ left: picture.x, top: picture.y, width: picture.w, height: picture.h, outline: `${line}px dashed rgba(255,255,255,.6)` }}
        />
      )}
      {current && (
        <div
          className="absolute cursor-move"
          style={{ left: current.box.x, top: current.box.y, width: current.box.w, height: current.box.h, outline: `${line}px solid #ff9a3c` }}
          onPointerDown={(e) => down(e)}
        >
          <Hint text={t.cropHint} done={t.cropDone} onDone={onExit} scale={scale} />
          {/* thirds, to compose by */}
          <div className="pointer-events-none absolute inset-0" style={{ backgroundImage: THIRDS }} />
          {HANDLES.map((h) => {
            // corners square, edges a bar along their side
            const [hw, hh] = h.length === 2 ? [size, size] : h === 'n' || h === 's' ? [size * 2, size / 2.5] : [size / 2.5, size * 2]
            return (
              <div
                key={h}
                data-crop-handle={h}
                className="absolute bg-[#ff9a3c]"
                style={{
                  width: hw,
                  height: hh,
                  left: (h.includes('e') ? current.box.w : h.includes('w') ? 0 : current.box.w / 2) - hw / 2,
                  top: (h.includes('s') ? current.box.h : h.includes('n') ? 0 : current.box.h / 2) - hh / 2,
                  cursor: `${h}-resize`,
                }}
                onPointerDown={(e) => down(e, h)}
              />
            )
          })}
          <span
            className="pointer-events-none absolute right-0 bottom-0 rounded bg-black/70 px-1.5 py-0.5 text-white tabular-nums"
            style={{ fontSize: 10 / scale, transform: `translateY(calc(100% + ${4 / scale}px))` }}
          >
            {t.cropped(Math.round(current.crop.w * 100), Math.round(current.crop.h * 100))}
          </span>
        </div>
      )}
    </div>
  )
}
