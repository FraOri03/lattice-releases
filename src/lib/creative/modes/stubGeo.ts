import { createObject, firstOrder } from '../object/node'
import { createStubRuntime } from './stubRuntime'
import { measureGeo, type StubGeoDomain } from './stubPayload'

/**
 * `stub.geo` — the geometric stub environment (25.1).
 *
 * Rectangles in a plane, nested in groups, one of which paints outside its own
 * geometry so the geometric/rendered bounds distinction has something to be
 * true about. Its surface is DOM-backed, which is the half of the 25.2
 * acceptance criterion that pan/zoom must work identically on a DOM and a
 * non-DOM canvas.
 *
 * Its own module because the registry loads environments lazily and a stub
 * that is statically imported is a stub that ships in the main bundle.
 */
export const runtime = createStubRuntime<StubGeoDomain>({
  modeId: 'stub-geo',
  payloadSchema: 1,
  measure: measureGeo,
  seedObjects: () => [
    createObject<StubGeoDomain>({
      name: 'Artboard',
      order: firstOrder(),
      domain: { type: 'stub.group' },
    }),
  ],
})

export default runtime
