import { useEffect, useState } from 'react'
import { useStore } from '@/store/useStore'
import { useLocale } from '@/lib/i18n'
import { useStorageCopy } from '@/lib/i18n/storageMessages'
import { useAdminAction } from '@/components/admin/StepUpGate'
import { askAdmin } from '@/lib/admin/adminClient'
import { previewKind, usesSeen, type FileUse, type LibraryPreview } from '@/lib/infra/libraryFiles'
import { entryName, type LibraryEntry } from '@/lib/infra/resourceLibrary'
import { downloadObject, removeStored, usesOfStored } from '@/lib/storage/objectTransfer'
import { Button, Caption, KeyValue } from './ui'
import { formatWhen } from './format'

/** One file of the library: what it looks like, and removing it once what uses it has been seen (41.12). */

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

type Shown = { readonly preview: LibraryPreview | null } | { readonly error: string }

async function preview(entry: LibraryEntry): Promise<Shown> {
  if (!entry.projectId) {
    const reply = await askAdmin<{ preview: LibraryPreview | null }>({ action: 'library-preview', key: entry.key })
    return reply.ok ? reply.data : { error: reply.refused ? '' : reply.error }
  }
  // The project's own copy, checked against the digest on record like any other read of it.
  const blob = await downloadObject({ projectId: entry.projectId, key: entry.key })
  const kind = /^(image|video)\//.exec(blob.type)?.[1] as 'image' | 'video' | undefined
  return { preview: kind ? { kind, url: URL.createObjectURL(blob) } : null }
}

export function mayPreview(entry: LibraryEntry, member: boolean): boolean {
  if (entry.state === 'missing') return false
  if (entry.projectId) return member && entry.state === 'registered'
  return entry.area === 'models' || (entry.area === 'library' && previewKind(entry.key) !== null)
}

/** Shown when it is asked for: each look is a download, which is counted. */
export function FilePreview({ entry }: { entry: LibraryEntry }) {
  const c = useStorageCopy()
  const locale = useLocale()
  const [shown, setShown] = useState<Shown | null>(null)
  const [busy, setBusy] = useState(false)
  const url = shown && 'preview' in shown && shown.preview && 'url' in shown.preview ? shown.preview.url : ''

  useEffect(
    () => () => {
      if (url.startsWith('blob:')) URL.revokeObjectURL(url)
    },
    [url],
  )

  const look = async () => {
    setBusy(true)
    setShown(await preview(entry).catch((err: unknown) => ({ error: message(err) })))
    setBusy(false)
  }

  if (!shown) {
    return (
      <div>
        <Button disabled={busy} onClick={() => void look()}>
          {c.libraryFile.preview}
        </Button>
      </div>
    )
  }
  if ('error' in shown) return <Caption>{shown.error || c.libraryFile.noPreview}</Caption>
  const { preview: seen } = shown
  if (!seen) return <Caption>{c.libraryFile.noPreview}</Caption>
  if (seen.kind === 'image') return <img src={url} alt={entryName(entry)} className="max-h-64 w-full rounded-md object-contain" />
  if (seen.kind === 'video') return <video src={url} controls aria-label={entryName(entry)} className="max-h-64 w-full rounded-md" />
  return (
    <div className="flex flex-col gap-1">
      <KeyValue label={c.libraryFile.tensors} value={seen.tensors.toLocaleString(locale)} />
      <KeyValue label={c.libraryFile.parameters} value={seen.parameters.toLocaleString(locale)} />
      <KeyValue label={c.libraryFile.dtypes} value={seen.dtypes.join(', ')} />
      {seen.metadata.map(([key, value]) => (
        <p key={key} className="font-mono text-[11px] leading-4 break-all text-muted">
          <span className="text-ink">{key}</span> {value}
        </p>
      ))}
    </div>
  )
}

export function mayRemove(entry: LibraryEntry, member: boolean): boolean {
  if (entry.state === 'missing') return false
  return entry.projectId ? member && entry.state === 'registered' : entry.area === 'library'
}

interface Found {
  readonly uses: readonly FileUse[]
  /** A job may still read it until then. */
  readonly keptUntil?: number | null
}

export function RemoveFile({ entry, onRemoved }: { entry: LibraryEntry; onRemoved: () => void }) {
  const c = useStorageCopy()
  const locale = useLocale()
  const assets = useStore((s) => s.assets)
  const act = useAdminAction()
  const [found, setFound] = useState<Found | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const { projectId, key } = entry

  const run = async (step: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try {
      await step()
    } catch (err) {
      setError(message(err))
    }
    setBusy(false)
  }

  const admin = async <T,>(body: Record<string, unknown>): Promise<T> => {
    const reply = await act<T>(body)
    if (reply.ok) return reply.data
    throw new Error(reply.refused ? c.operator.notAdmin : reply.error)
  }

  const look = () => run(async () => setFound(projectId ? await usesOfStored(projectId, key) : await admin<Found>({ action: 'library-uses', key })))

  const remove = (uses: readonly FileUse[]) =>
    run(async () => {
      try {
        if (projectId) await removeStored(projectId, key, usesSeen(uses))
        else await admin({ action: 'library-delete', key, seen: usesSeen(uses) })
      } catch (err) {
        // Refused because the list is no longer what it was: the next look is at the new one.
        setFound(null)
        throw err
      }
      // Their copy is gone, so nothing sends anybody there for it.
      if (projectId) {
        const { assets: now, patchAsset } = useStore.getState()
        for (const use of uses) if (now[use.id]?.remote?.objectKey === key) patchAsset(use.id, { remote: undefined })
      }
      onRemoved()
    })

  const blocked = found?.uses.some((use) => use.kind === 'intake') || Boolean(found?.keptUntil)
  return (
    <div className="flex flex-col gap-2">
      {!found ? (
        <div>
          <Button disabled={busy} onClick={() => void look()}>
            {c.libraryFile.remove}
          </Button>
        </div>
      ) : (
        <div role="group" aria-label={c.libraryFile.remove} className="flex flex-col gap-2 rounded-md border border-bord p-3">
          <p className="text-[13px] leading-5 text-ink">{found.uses.length > 0 ? c.libraryFile.usedBy : c.libraryFile.unused}</p>
          {found.uses.length > 0 && (
            <ul className="list-disc pl-5 text-[12px] leading-[18px] text-muted">
              {found.uses.map((use) => (
                <li key={`${use.kind}:${use.id}`} className="break-words">
                  {c.libraryFile.use[use.kind]} {use.kind === 'asset' ? (assets[use.id]?.name ?? use.id) : use.id}
                </li>
              ))}
            </ul>
          )}
          {found.keptUntil ? <Caption>{c.libraryFile.kept(formatWhen(found.keptUntil, locale, c.files))}</Caption> : null}
          {!blocked && <Caption>{found.uses.some((use) => use.kind === 'asset') ? c.libraryFile.warnAssets : c.libraryFile.warn}</Caption>}
          <div className="flex gap-2">
            {!blocked && (
              <Button disabled={busy} onClick={() => void remove(found.uses)}>
                {c.libraryFile.confirm}
              </Button>
            )}
            <Button onClick={() => setFound(null)}>{c.library.cancel}</Button>
          </div>
        </div>
      )}
      {error && (
        <p role="alert" className="text-[12px] text-[var(--kind-present)]">
          {error}
        </p>
      )}
    </div>
  )
}
