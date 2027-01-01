import { DocumentInspector } from '@/components/DocumentInspector'
import { DocumentView } from '@/components/DocumentView'

/** The document section, whole, so that it is one lazy chunk (40.14). */
export default function DocumentSection({ inspector }: { inspector: boolean }) {
  return (
    <>
      <DocumentView />
      {inspector && <DocumentInspector />}
    </>
  )
}
