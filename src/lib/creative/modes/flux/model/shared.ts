import type * as Y from 'yjs'
import type { DocumentShare } from '../../../services/sharedFiles.js'
import { SharedRecords, type Records } from '../../../services/sharedRecords.js'
import { loadFlux, readObject, saveFlux, storedObject, treeOf } from './serialize.js'
import { FLUX_PAYLOAD_SCHEMA, type FluxObject, type FluxPayload } from './types.js'

/**
 * A project as records (30.1): one for every field of every object, so that one
 * person can trim a clip while another renames it. What a project is made of goes
 * to everybody; a film never does — a file is named by its hash, and is offline
 * where it is not, until it is found there or imported.
 *
 * A clip's place is one record, not three: where it starts, how long it is and
 * where in its source it begins are one decision, and half of one person's with
 * half of another's would be a clip nobody made.
 */
export const FLUX_RECORDS = 'flux.project'

type Json = Record<string, unknown>
const PLACE = ['start', 'duration', 'in', 'speed', 'reversed'] as const

const known = new WeakMap<FluxObject, readonly [string, unknown][]>()
function recordsOf(o: FluxObject): readonly [string, unknown][] {
  let out = known.get(o)
  if (out) return out
  const { id, domain, ...own } = storedObject(o) as { id: string; domain: Json }
  const list: [string, unknown][] = Object.entries(own).map(([k, v]) => [`o|${id}|${k}`, v])
  const place: Json = {}
  for (const [k, v] of Object.entries(domain)) {
    if (o.domain.type === 'clip' && (PLACE as readonly string[]).includes(k)) place[k] = v
    // a property's keys are its own: one person fades a clip while another moves it
    else if (k === 'keys') for (const [name, keys] of Object.entries(v as Json)) list.push([`d|${id}|keys.${name}`, keys])
    else list.push([`d|${id}|${k}`, v])
  }
  if (o.domain.type === 'clip') list.push([`d|${id}|@place`, place])
  known.set(o, (out = list))
  return out
}

/** The object a record is of. */
export const objectOfRecord = (key: string): string => key.split('|')[1] ?? key

export function flattenFlux(payload: FluxPayload): Records {
  const out = new Map<string, unknown>()
  for (const o of Object.values(payload.tree.objects)) for (const [k, v] of recordsOf(o)) out.set(k, v)
  for (const [k, v] of Object.entries(payload.extra)) out.set(`x|${k}`, v)
  return out
}

/** The project these records are. What nothing changed in is the object it was. */
export function buildFlux(records: Records, before: FluxPayload | null = null, changed?: ReadonlySet<string>): FluxPayload {
  const raw = new Map<string, { own: Json; domain: Json }>()
  const extra: Json = {}
  for (const [key, value] of records) {
    const [kind, id, field] = key.split('|')
    if (kind === 'x') {
      extra[id] = value
      continue
    }
    let at = raw.get(id)
    if (!at) raw.set(id, (at = { own: { id }, domain: {} }))
    if (kind === 'o') at.own[field] = value
    else if (field === '@place') Object.assign(at.domain, value)
    else if (field.startsWith('keys.')) at.domain.keys = { ...(at.domain.keys as Json | undefined), [field.slice(5)]: value }
    else at.domain[field] = value
  }
  const touched = changed && new Set([...changed].map((k) => k.split('|')[1]))
  const objects: FluxObject[] = []
  // by id, so that what a repair makes of them is the same for everybody
  for (const id of [...raw.keys()].sort()) {
    const was = before?.tree.objects[id]
    const o = was && touched && !touched.has(id) ? was : readObject({ ...raw.get(id)!.own, domain: raw.get(id)!.domain })
    if (o) objects.push(o)
  }
  return { tree: treeOf(objects), extra }
}

export const fluxShare: DocumentShare = {
  isEmpty: (doc: Y.Doc) => doc.getMap(FLUX_RECORDS).size === 0,
  seed(doc, raw, schema) {
    const records = new SharedRecords(doc, FLUX_RECORDS, {})
    records.write(null, flattenFlux(loadFlux(raw, schema)))
    records.destroy()
  },
  read(doc) {
    const records = new Map(doc.getMap(FLUX_RECORDS).entries())
    return records.size ? { raw: saveFlux(buildFlux(records)), schema: FLUX_PAYLOAD_SCHEMA } : null
  },
  // media stays where it was imported: see the head of this file
  files: () => [],
  local: async () => null,
}
