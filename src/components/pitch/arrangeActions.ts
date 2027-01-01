import type { ComponentPatch, ImageComponent, PitchBody, PitchComponent } from '@/lib/pitch/model'
import type { ResolvedComponent } from '@/lib/pitch/steps'
import { updateComponent } from '@/lib/pitch/edit'
import { resolveAppAsset } from '@/lib/pitch/appAssets'
import { alignRects, alignReference, cropToAspect, distributeRects, fitRect, matchSize, startCrop, type Rect } from '@/lib/pitch/arrange'
import type { ArrangeProps } from './ArrangeFields'
import type { PitchPatch } from './usePitchDeck'
import { naturalSize } from './CropOverlay'

/**
 * The inspector's Arrange section, wired to the deck (after 43).
 *
 * Positions are read at the step on screen and written back through `atStep`
 * — the component itself at a scene's first step, that step's patch after —
 * so an arrange is what a drag would have been, in one undo step. Locked
 * objects count for the selection's bounds and are not moved.
 */
export function arrangeActions({
  body,
  sceneId,
  state,
  selected,
  apply,
  atStep,
  onCrop,
}: {
  body: PitchBody
  sceneId: string
  state: ResolvedComponent[]
  selected: Set<string>
  apply: (patch: PitchPatch) => void
  atStep: (b: PitchBody, id: string, patch: ComponentPatch) => PitchBody
  onCrop: (id: string) => void
}): Omit<ArrangeProps, 'count' | 'readOnly'> | undefined {
  const chosen = state.filter((c) => selected.has(c.id))
  if (!chosen.length) return undefined
  const rects = new Map<string, Rect>(chosen.filter((c) => !c.locked).map((c) => [c.id, { x: c.x, y: c.y, w: c.w, h: c.h }]))
  // every selected box, locked ones included: they bound the selection and may be the key, without moving
  const all = new Map<string, Rect>(chosen.map((c) => [c.id, { x: c.x, y: c.y, w: c.w, h: c.h }]))
  const slide = { x: 0, y: 0, w: body.stage.w, h: body.stage.h }
  // a button that changes nothing leaves no undo step behind
  const write = (changes: Map<string, Partial<Rect>>) => {
    const real = [...changes].filter(([id, r]) => (Object.keys(r) as (keyof Rect)[]).some((k) => r[k] !== rects.get(id)?.[k]))
    if (real.length) apply((b) => real.reduce((acc, [id, r]) => atStep(acc, id, r), b))
  }

  const single = chosen.length === 1 ? chosen[0] : null
  const image = single?.type === 'image' && !single.locked ? (single as ResolvedComponent & ImageComponent) : null
  /** crop and box together: the crop is the picture's own, the box is the step's */
  const writeCrop = (id: string, box: Rect, crop: ImageComponent['crop']) =>
    apply((b) => atStep(updateComponent(b, sceneId, id, { crop } as Partial<PitchComponent>), id, box))

  return {
    objects: chosen.map((c) => ({ id: c.id, name: c.name || c.type })),
    onAlign: (edge, to, keyId) => write(alignRects(rects, edge, alignReference(all, body.stage, to, keyId))),
    onDistribute: (kind, to, spacing, keyId) => write(distributeRects(rects, kind, { frame: to === 'slide' ? slide : undefined, spacing, keyId })),
    onMatch: (dim, keyId) => {
      // the key's size, even when the key itself is locked
      const key = keyId ? all.get(keyId) : undefined
      const sized = key ? new Map([...rects, [keyId!, key]]) : rects
      write(new Map([...matchSize(sized, dim, keyId)].filter(([id]) => rects.has(id))))
    },
    onFit: (mode) => write(new Map([...rects].map(([id, r]) => [id, fitRect(r, body.stage, mode)]))),
    crop: image
      ? {
          cropped: !!image.crop,
          slideAspect: body.stage.w / body.stage.h,
          onCrop: () => onCrop(image.id),
          onReset: () => apply((b) => updateComponent(b, sceneId, image.id, { crop: undefined } as Partial<PitchComponent>)),
          onRatio: (aspect) => {
            const box = { x: image.x, y: image.y, w: image.w, h: image.h }
            if (image.crop) {
              const r = cropToAspect(box, image.crop, aspect)
              writeCrop(image.id, r.box, r.crop)
              return
            }
            // before a first crop, what the box shows needs the picture's own size
            void resolveAppAsset(body.assets[image.assetId]).then(async (url) => {
              const natural = url ? await naturalSize(url) : null
              if (!natural) return
              const first = startCrop(box, natural, image.fit, image.focal)
              const r = cropToAspect(first.box, first.crop, aspect)
              writeCrop(image.id, r.box, r.crop)
            })
          },
        }
      : undefined,
  }
}
