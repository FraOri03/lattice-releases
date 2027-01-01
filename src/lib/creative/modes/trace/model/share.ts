import type { DocumentShare } from '../../../services/sharedFiles'
import { TraceCrdt } from './crdt'
import { loadTrace, saveTrace } from './serialize'
import { TRACE_PAYLOAD_SCHEMA } from './types'

/** A drawing shared from its stored copy, with no editor on it (45.1): `crdt.ts` is what it is shared as. */
export const traceShare: DocumentShare = {
  isEmpty(doc) {
    const crdt = new TraceCrdt(doc)
    const { isEmpty } = crdt
    crdt.destroy()
    return isEmpty
  },
  seed(doc, raw, schema) {
    const crdt = new TraceCrdt(doc)
    crdt.seed(loadTrace(raw, schema))
    crdt.destroy()
  },
  read(doc) {
    const crdt = new TraceCrdt(doc)
    try {
      return crdt.isEmpty ? null : { raw: saveTrace(crdt.project()), schema: TRACE_PAYLOAD_SCHEMA }
    } finally {
      crdt.destroy()
    }
  },
  // what a drawing holds is geometry; the pictures it places are the project's assets
  files: () => [],
  local: async () => null,
}
