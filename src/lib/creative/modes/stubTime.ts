import { createObject, firstOrder } from '../object/node'
import { createStubRuntime } from './stubRuntime'
import { measureTime, MS_PER_UNIT, type StubTimeDomain } from './stubPayload'

/**
 * `stub.time` — the time-based stub environment (25.1).
 *
 * Clips on tracks. It exists because a Core validated only against a
 * geometric stub is a Core that will quietly assume every document is a
 * plane, and `docs/architecture/creative-suite.md` is explicit that Flux
 * "must not be forced into a spatial-only object model".
 *
 * It is not DOM-backed: its surface is a canvas the shell drives through the
 * same viewport contract as the geometric one, which is what proves the
 * contract is not secretly about CSS transforms.
 */
export const runtime = createStubRuntime<StubTimeDomain>({
  modeId: 'stub-time',
  payloadSchema: 1,
  measure: measureTime,
  seedObjects: () => [
    createObject<StubTimeDomain>({
      name: 'Track 1',
      order: firstOrder(),
      domain: { type: 'stub.track', height: 48 },
    }),
  ],
  extra: {
    timeline: {
      durationMs: (payload) =>
        Object.values(payload.tree.objects).reduce((max, o) => {
          if (o.domain.type !== 'stub.clip') return max
          return Math.max(max, o.domain.startMs + o.domain.durationMs)
        }, 0),
      frameRate: () => 1000 / MS_PER_UNIT,
    },
  },
})

export default runtime
