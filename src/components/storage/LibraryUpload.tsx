import { useEffect, useRef, useState } from 'react'
import { useLocale } from '@/lib/i18n'
import { useStorageCopy } from '@/lib/i18n/storageMessages'
import { MODEL_FOLDERS, WEIGHT_KINDS } from '@/lib/ai/modelFolders'
import { libraryFileName } from '@/lib/infra/libraryFiles'
import { LIBRARY_PREFIX } from '@/lib/infra/objectKeys'
import { dropUpload, isFileOf, pendingUploads, sentOf, uploadToLibrary, type PendingUpload } from '@/lib/storage/libraryUpload'
import { stayOpen } from '@/lib/storage/stayOpen'
import { Button, Caption, Card, Meter, SelectField } from './ui'
import { formatSize } from './format'

/** Putting a file on the library's shelf, and going on with one that was interrupted (41.12). */

const FOLDERS = ['', ...WEIGHT_KINDS.map((kind) => MODEL_FOLDERS[kind])]

export function LibraryUpload({ onDone }: { onDone: () => void }) {
  const c = useStorageCopy()
  const locale = useLocale()
  const [folder, setFolder] = useState('loras')
  const [pending, setPending] = useState<readonly PendingUpload[]>(pendingUploads)
  const [running, setRunning] = useState<{ readonly key: string; readonly sent: number; readonly total: number } | null>(null)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  /** The upload the file being chosen has to be the file of. */
  const resuming = useRef<PendingUpload | null>(null)
  const stop = useRef<AbortController | null>(null)

  useEffect(() => () => stop.current?.abort(), [])

  // The page would take the upload with it.
  const busy = running !== null
  useEffect(() => {
    if (!busy) return
    const ask = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', ask)
    const over = stayOpen()
    return () => {
      over()
      window.removeEventListener('beforeunload', ask)
    }
  }, [busy])

  const choose = (upload: PendingUpload | null) => {
    resuming.current = upload
    input.current?.click()
  }

  const start = async (file: File) => {
    const again = resuming.current
    setError('')
    if (again && !isFileOf(again, file)) {
      setError(c.libraryUpload.otherFile(again.name))
      return
    }
    const name = libraryFileName(file.name)
    if (!name || file.size === 0) {
      setError(c.libraryUpload.badFile)
      return
    }
    const key = again?.key ?? `${LIBRARY_PREFIX}${folder ? `${folder}/` : ''}${name}`
    const control = new AbortController()
    stop.current = control
    setRunning({ key, sent: 0, total: file.size })
    try {
      await uploadToLibrary(file, key, { signal: control.signal, onProgress: (sent, total) => setRunning({ key, sent, total }) })
      onDone()
    } catch (err) {
      if (!control.signal.aborted) setError(err instanceof Error ? err.message : String(err))
    }
    setRunning(null)
    setPending(pendingUploads())
  }

  const drop = async (upload: PendingUpload) => {
    setError('')
    try {
      await dropUpload(upload)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    setPending(pendingUploads())
  }

  return (
    <Card title={c.libraryUpload.title}>
      <input
        ref={input}
        type="file"
        hidden
        aria-label={c.libraryUpload.choose}
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void start(file)
        }}
      />
      {running ? (
        <div className="flex flex-col gap-2">
          <Meter label={running.key} value={`${formatSize(running.sent, locale)} / ${formatSize(running.total, locale)}`} fraction={running.sent / running.total} />
          <Caption>{c.libraryUpload.keepOpen}</Caption>
          <div>
            <Button onClick={() => stop.current?.abort()}>{c.libraryUpload.pause}</Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <SelectField label={c.libraryUpload.folder} value={folder} onChange={setFolder} options={FOLDERS.map((f) => ({ value: f, label: f || c.libraryUpload.noFolder }))} />
          <Button variant="primary" onClick={() => choose(null)}>
            {c.libraryUpload.choose}
          </Button>
        </div>
      )}
      {!running &&
        pending.map((upload) => (
          <div key={upload.key} className="flex flex-wrap items-center gap-2">
            <Caption className="min-w-0 flex-1">
              {c.libraryUpload.interrupted(upload.name, formatSize(sentOf(upload), locale), formatSize(upload.size, locale))}
            </Caption>
            <Button onClick={() => choose(upload)}>{c.libraryUpload.resume}</Button>
            <Button onClick={() => void drop(upload)}>{c.libraryUpload.drop}</Button>
          </div>
        ))}
      {error && (
        <p role="alert" className="text-[12px] text-[var(--kind-present)]">
          {error}
        </p>
      )}
    </Card>
  )
}
