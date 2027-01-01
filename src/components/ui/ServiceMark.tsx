import type { Service } from '@/lib/services/services'
import { GoogleGlyph } from './GoogleGlyph'

/**
 * The mark of an outside service, as its maker draws it: a service is known by
 * its own mark, so these are not icons of Lattice's. It says nothing to a screen
 * reader: the name is beside it.
 */
export function ServiceMark({ service }: { service: Service }) {
  return (
    <span data-mark={service.id} className="grid size-5 flex-none place-items-center [&>svg]:size-4.5" aria-hidden>
      {service.id === 'google' ? (
        <GoogleGlyph />
      ) : (
        <svg viewBox="0 0 24 24" fill={service.fill ?? 'currentColor'} fillRule={service.evenOdd && 'evenodd'}>
          <path d={service.d} />
        </svg>
      )}
    </span>
  )
}
