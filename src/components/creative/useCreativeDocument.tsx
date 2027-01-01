import { useEffect, useMemo, useState } from 'react'
import { creativeModes } from '@/lib/creative/core/modeRegistry'
import { CreativeSession } from '@/lib/creative/core/session'
import { EMPTY_RECT, type Rect } from '@/lib/creative/object/bounds'
import { decompose, type Matrix } from '@/lib/creative/object/transform'
import { childrenOf, effectiveFlags, hitTest, subtreeBounds, walk } from '@/lib/creative/object/tree'
import type { CreativeObject, DomainPayload } from '@/lib/creative/object/node'
import { coreSections, type InspectorSchema } from '@/lib/creative/shell/inspectorSchema'
import type { HistoryEntry } from '@/lib/creative/services/history'
import type { LinkRow } from '@/lib/creative/services/links'
import type { StatusSnapshot } from '@/lib/creative/shell/statusBar'
import type { MeasureUnit } from '@/lib/creative/services/rulers'
import type { CanvasContent } from './CreativeCanvas'
import { measureGeo, measureTime, type StubPayload } from '@/lib/creative/modes/stubPayload'

/**
 * What the shell needs from whatever document is open (25.2).
 *
 * The shell renders registries; this is where it gets *facts*. It is
 * deliberately the one place in the component tree that touches the Core's
 * session, so the components above it stay declarative and the Core stays
 * unaware that React exists.
 *
 * ## What it does for an environment with no engine
 *
 * Returns an honest empty document: no layers, no history, a status bar that
 * says the truth, and a canvas that draws nothing. Not a spinner and not a
 * placeholder illustration — the four environments have no engine until phases
 * 26 and 28–30, and the shell's job until then is to say so rather than to look
 * busy.
 */

export interface CreativeDocumentView {
  /** Which canvas surface the environment wants (25.2's two-surface proof). */
  surface: 'dom' | 'immediate'
  content: CanvasContent
  bounds: Rect
  layers: { id: string; name: string; depth: number; hidden: boolean; locked: boolean }[]
  history: HistoryEntry[]
  links: LinkRow[]
  origin: string
  unit: MeasureUnit
  health: { errors: number; warnings: number }
  persistence: StatusSnapshot['persistence']
  inspect(objectId: string): InspectorSchema | null
  hitTest(point: { x: number; y: number }): string[]
}

const EMPTY_VIEW: CreativeDocumentView = {
  surface: 'dom',
  content: { bounds: EMPTY_RECT, dom: null },
  bounds: EMPTY_RECT,
  layers: [],
  history: [],
  links: [],
  origin: 'local',
  unit: 'px',
  health: { errors: 0, warnings: 0 },
  persistence: { state: 'saved', version: 0 },
  inspect: () => null,
  hitTest: () => [],
}

/**
 * Open (or create) the environment's document.
 *
 * One document per environment per project for now, created on entry. Phase 25
 * has no document browser and no New menu entry for a creative document —
 * those belong to the environments — so the shell opens the one it can, which
 * is enough to exercise every Core path it depends on.
 */
export function useCreativeDocument(
  modeId: string,
  projectId: string,
  available: boolean,
): CreativeDocumentView {
  const [session, setSession] = useState<CreativeSession | null>(null)
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!available) {
      setSession(null)
      return
    }
    const definition = creativeModes.get(modeId)
    if (!definition || definition.kind !== 'implemented') {
      setSession(null)
      return
    }
    let cancelled = false
    void CreativeSession.create({
      kind: definition.documentKind,
      modeId,
      projectId,
      title: modeId,
      payloadSchema: 1,
    }).then((result) => {
      if (cancelled || !result.ok) return
      result.session.activate()
      setSession(result.session)
      setRevision((r) => r + 1)
    })
    return () => {
      cancelled = true
      // leaving the environment deactivates rather than closes: #98 requires
      // the state to survive a switch, and the payload is what survives
      setSession((current) => {
        if (current && current.state === 'active') current.deactivate()
        return null
      })
    }
  }, [available, modeId, projectId])

  return useMemo(() => {
    if (!session) return EMPTY_VIEW
    const payload = session.payload as StubPayload<DomainPayload>
    if (!payload || typeof payload !== 'object' || !('tree' in payload)) return EMPTY_VIEW

    const measure = (o: CreativeObject<DomainPayload>) =>
      o.domain.type.startsWith('stub.clip') || o.domain.type.startsWith('stub.track')
        ? measureTime(o as never)
        : measureGeo(o as never)

    const layers: CreativeDocumentView['layers'] = []
    walk(payload.tree, (object, depth) => {
      const flags = effectiveFlags(payload.tree, object.id)
      layers.push({
        id: object.id,
        name: object.name,
        depth,
        hidden: flags.hidden,
        locked: flags.locked,
      })
    })

    const roots = childrenOf(payload.tree, null)
    const bounds = roots.length
      ? roots
          .map((root) => subtreeBounds(payload.tree, root.id, measure).rendered)
          .reduce((acc, rect) => ({
            x: Math.min(acc.x, rect.x),
            y: Math.min(acc.y, rect.y),
            width: Math.max(acc.x + acc.width, rect.x + rect.width) - Math.min(acc.x, rect.x),
            height: Math.max(acc.y + acc.height, rect.y + rect.height) - Math.min(acc.y, rect.y),
          }))
      : EMPTY_RECT

    const isTimeDomain = Object.values(payload.tree.objects).some((o) =>
      o.domain.type.startsWith('stub.clip'),
    )

    return {
      // the two stub environments deliberately take different surfaces, which
      // is what makes the viewport contract's claim checkable rather than
      // asserted — see `CreativeCanvas`
      surface: isTimeDomain ? 'immediate' : 'dom',
      bounds,
      content: {
        bounds,
        draw: (ctx) => {
          for (const object of Object.values(payload.tree.objects)) {
            const box = measure(object).geometric
            ctx.fillStyle = '#6b7280'
            ctx.fillRect(box.x, box.y, box.width, Math.max(box.height, 1))
          }
        },
        dom: Object.values(payload.tree.objects).map((object) => {
          const box = measure(object).geometric
          return (
            <div
              key={object.id}
              aria-hidden
              style={{
                position: 'absolute',
                left: box.x,
                top: box.y,
                width: box.width,
                height: box.height,
                border: '1px solid currentColor',
              }}
            />
          )
        }),
      },
      layers,
      history: [],
      links: [],
      origin: 'local',
      unit: isTimeDomain ? 'timecode' : 'px',
      health: { errors: 0, warnings: 0 },
      persistence: session.dirty
        ? { state: 'saving' as const }
        : { state: 'saved' as const, version: revision },
      inspect(objectId) {
        const object = payload.tree.objects[objectId]
        if (!object) return null
        const box = measure(object).geometric
        const readout = decompose(object.transform as Matrix)
        const flags = effectiveFlags(payload.tree, objectId)
        return {
          subjectKey: 'creative.panel.properties',
          sections: coreSections({
            name: object.name,
            x: readout.x,
            y: readout.y,
            width: box.width,
            height: box.height,
            rotation: (readout.rotation * 180) / Math.PI,
            hidden: flags.hidden,
            locked: flags.locked,
            excludeFromExport: flags.excludeFromExport,
            hitTestable: flags.hitTestable,
          }),
        }
      },
      hitTest(point) {
        return hitTest(payload.tree, point, measure)
      },
    }
  }, [revision, session])
}
