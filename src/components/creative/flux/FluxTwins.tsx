import { useEffect, useState } from 'react'
import { creativeModes } from '@/lib/creative/core/modeRegistry'
import { creativeDocuments } from '@/lib/creative/core/persistence'
import type { SourceDescription } from '@/lib/creative/interop/renderContract'
import type { FluxEditor } from '@/lib/creative/modes/flux/editor/editor'
import { putSource } from '@/lib/creative/modes/flux/editor/ops'
import { sourceOf } from '@/lib/creative/modes/flux/model/document'
import { isTwin, type ClipObject, type TwinObject } from '@/lib/creative/modes/flux/model/types'
import { bringIn, describe, placeable, renew, setFollows, splitLayers, type Placeable } from '@/lib/creative/modes/flux/twins/twins'
import { useStore } from '@/store/useStore'
import { Action, Note, Primary, Section, Select, Toggle } from './fluxFields'
import { useFluxText } from './useFlux'

/** Drawings, pictures and pages of the project, brought in as linked copies (30.11, 30.12). */

/** Open the mother in the environment she was made in. The twin is told when she is saved. */
export function openOriginal(twin: TwinObject): void {
  const owner = creativeModes.ownerOf(twin.domain.documentKind)
  if (owner) useStore.getState().openCreativeDocument(owner.id, twin.domain.documentId)
}

export function BringIn({ editor, readOnly }: { editor: FluxEditor; readOnly: boolean }) {
  const w = useFluxText().twins
  const [list, setList] = useState<Placeable[] | null>(null)
  const [id, setId] = useState<string | null>(null)
  const [of, setOf] = useState<SourceDescription | null>(null)
  const [view, setView] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let there = true
    const look = () => void placeable(editor.projectId).then((all) => there && setList(all)).catch(() => there && setList([]))
    look()
    const off = creativeDocuments.subscribe(look)
    return () => {
      there = false
      off()
    }
  }, [editor.projectId])
  const chosen = list?.find((d) => d.id === id) ?? null
  useEffect(() => {
    setOf(null)
    setView(null)
    if (!chosen) return
    let there = true
    void describe(chosen.kind, chosen.id).then((d) => there && setOf(d))
    return () => {
      there = false
    }
    // the document itself, not the list it is read from again
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chosen?.id, chosen?.modifiedAt])
  const pages = of?.views.filter((v) => v.kind !== 'symbol') ?? []
  return (
    <Section title={w.title}>
      <Note>{list && !list.length ? w.none : w.intro}</Note>
      {!!list?.length && (
        <>
          <Select label={w.title} value={id ?? '-'} options={[{ value: '-', label: '—' }, ...list.map((d) => ({ value: d.id, label: `${d.title} · ${w.kinds[d.kind] ?? d.kind}` }))]} disabled={readOnly || busy} onChange={(v) => setId(v === '-' ? null : v)} />
          {pages.length > 0 && <Select label={w.part} value={view ?? '-'} options={[{ value: '-', label: w.whole }, ...pages.map((v) => ({ value: v.id, label: v.name }))]} disabled={readOnly || busy} onChange={(v) => setView(v === '-' ? null : v)} />}
          {chosen && of && <Note>{[of.vector ? w.vector : w.bitmap, w.layers(of.layers.length)].join(' · ')}</Note>}
          {chosen && (
            <Primary
              wide
              icon="flux.add"
              label={w.bring(chosen.title)}
              disabled={readOnly || busy}
              onClick={() => {
                setBusy(true)
                void bringIn(editor, chosen, { view })
                  .then((twinId) => twinId && putSource(editor, { kind: 'twin', twinId, layers: null }, 'overwrite'))
                  .finally(() => setBusy(false))
              }}
            />
          )}
        </>
      )}
    </Section>
  )
}

/** What a clip that is a linked copy says of its original, and what can be done with it. */
export function TwinFacts({ editor, clip, readOnly }: { editor: FluxEditor; clip: ClipObject; readOnly: boolean }) {
  const text = useFluxText()
  const w = text.twins
  const [busy, setBusy] = useState(false)
  const twin = editor.payload && sourceOf(editor.payload.tree, clip.domain.source)
  if (!isTwin(twin)) return null
  const stale = editor.staleTwins.has(twin.id)
  return (
    <section className="flex flex-col gap-1" aria-label={w.linked(w.kinds[twin.domain.documentKind] ?? '')}>
      <p className="text-[11px] font-medium">{w.linked(w.kinds[twin.domain.documentKind] ?? twin.domain.documentKind)}</p>
      <Note>{stale ? w.stale : w.fresh}</Note>
      {stale && (
        <Action
          icon="flux.loop"
          label={w.update}
          disabled={readOnly || busy}
          onClick={() => {
            setBusy(true)
            void renew(editor, twin.id).finally(() => setBusy(false))
          }}
        />
      )}
      <Action icon="flux.clip" label={text.motion.openSource} onClick={() => openOriginal(twin)} />
      {twin.domain.layers.length > 1 && clip.domain.source.kind === 'twin' && !clip.domain.source.layers && <Action icon="flux.keyframes" label={w.split} disabled={readOnly} onClick={() => void splitLayers(editor, clip)} />}
      <Toggle label={w.follows} on={twin.domain.follows} disabled={readOnly} onChange={(on) => void setFollows(editor, twin.id, on)} />
    </section>
  )
}
