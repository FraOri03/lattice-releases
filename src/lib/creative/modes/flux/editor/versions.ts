import { provideVersionSource } from '../../../services/versions'
import { allClips, sequencesOf } from '../model/document'
import { patchBetween } from '../model/patch'
import { loadFlux, saveFlux } from '../model/serialize'
import { FLUX_PAYLOAD_SCHEMA } from '../model/types'
import type { FluxEditor } from './editor'

interface Kept {
  schema: number
  raw: unknown
}
const read = (data: unknown) => loadFlux((data as Kept).raw, (data as Kept).schema)

/** The project open offers itself to the version history: what an agent found when it began is one of its versions (30.15). */
export function offerVersions(e: FluxEditor): () => void {
  const id = e.documentId
  if (!id) return () => {}
  return provideVersionSource(id, {
    capture: async () => (e.payload ? { data: { schema: FLUX_PAYLOAD_SCHEMA, raw: saveFlux(e.payload) } satisfies Kept, title: e.title } : null),
    async restore(data) {
      const p = e.payload
      if (!p || !e.canEdit) return false
      e.agent.skip()
      e.apply(patchBetween(p.tree, read(data).tree), 'restore')
      return true
    },
    text(data) {
      const { tree } = read(data)
      return sequencesOf(tree).flatMap((s) => [s.name, ...allClips(tree, s.id).map((c) => `  ${c.name} · ${c.domain.start}–${c.domain.start + c.domain.duration}`)]).join('\n')
    },
  })
}
