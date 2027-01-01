import { useMemo, useState } from 'react'
import { useStore } from '@/store/useStore'
import { getAssetUrl, useAssetUrl } from '@/lib/assets/AssetRegistry'
import type { AssetDoc, Folder } from '@/types/model'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { ImportSource } from '@/lib/creative/modes/forge/editor/importing'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import { useForgeText } from './useForgeText'
import { Divider, PanelBody, SectionTitle } from './forgeControls'

/**
 * Photo develop's photographs: the project's images, by folder, beside the
 * image being developed — what a library module is to a photographer's
 * developer, kept inside the workspace instead of in another window.
 *
 * It reads the project's own library: the images of the vault that belong to
 * this project, filed in the folders the sidebar already keeps (a folder is a
 * category's: the assets one). Nothing is copied or moved; a photo is opened by
 * reading its bytes, the way a file picked from disk is.
 *
 * **Open** makes a new image of it and shows it, as Open does; **Add as layer**
 * places it into the image that is open, as Place does. A double-click is Open.
 */

/** Where a photo is not filed: the folders list keeps a row for them. */
const UNFILED = '__unfiled'
const ALL = '__all'

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

export interface PhotoActions {
  /** Make a new image of each source and show the last. */
  openSources?(sources: ImportSource[]): void
  /** Place each source into the open image, as layers. */
  placeSources?(sources: ImportSource[]): void
}

/** The project's live images, by name. */
export function projectPhotos(assets: Readonly<Record<string, AssetDoc>>, projectId: string): AssetDoc[] {
  return Object.values(assets)
    .filter((a) => a.kind === 'image' && a.projectId === projectId && !a.deletedAt)
    .sort((a, b) => collator.compare(a.name, b.name) || a.importedAt - b.importedAt)
}

/** The project's asset folders, in the order the sidebar shows them. */
export function projectFolders(folders: Readonly<Record<string, Folder>>, projectId: string): Folder[] {
  return Object.values(folders)
    .filter((f) => f.category === 'assets' && f.projectId === projectId)
    .sort((a, b) => a.order - b.order || collator.compare(a.name, b.name))
}

/** A photo's file as something the importer reads — undefined where its bytes are not on this device. */
export async function photoSource(asset: AssetDoc): Promise<ImportSource | undefined> {
  const url = await getAssetUrl(asset.id)
  if (!url) return undefined
  return { name: asset.originalName || `${asset.name}.${asset.ext}`, bytes: async () => (await fetch(url)).arrayBuffer() }
}

export function ForgePhotosPanel({ editor, readOnly, actions }: { editor: ForgeEditor; readOnly: boolean; actions: PhotoActions }) {
  const text = useForgeText()
  const ph = text.photos
  const assets = useStore((s) => s.assets)
  const folderRecords = useStore((s) => s.folders)
  const photos = useMemo(() => projectPhotos(assets, editor.projectId), [assets, editor.projectId])
  const folders = useMemo(() => projectFolders(folderRecords, editor.projectId), [folderRecords, editor.projectId])
  const [folder, setFolder] = useState<string>(ALL)
  const [picked, setPicked] = useState<string | null>(null)
  const [said, setSaid] = useState('')

  // a photo whose folder is gone is not lost: it is unfiled
  const known = useMemo(() => new Set(folders.map((f) => f.id)), [folders])
  const folderOf = useMemo(() => (a: AssetDoc) => (a.folderId && known.has(a.folderId) ? a.folderId : UNFILED), [known])
  const counts = useMemo(() => {
    const out = new Map<string, number>()
    for (const a of photos) out.set(folderOf(a), (out.get(folderOf(a)) ?? 0) + 1)
    return out
  }, [photos, folderOf])

  const rows = [
    { id: ALL, name: ph.all, count: photos.length },
    ...folders.map((f) => ({ id: f.id, name: f.name, count: counts.get(f.id) ?? 0 })),
    ...((counts.get(UNFILED) ?? 0) > 0 && folders.length > 0 ? [{ id: UNFILED, name: ph.unfiled, count: counts.get(UNFILED) ?? 0 }] : []),
  ]
  // the folder shown is one that still exists: a deleted one falls back to all
  const current = rows.find((r) => r.id === folder) ?? rows[0]
  const shown = current.id === ALL ? photos : photos.filter((a) => folderOf(a) === current.id)
  const selected = shown.find((a) => a.id === picked) ?? null

  const open = async (asset: AssetDoc, how: 'open' | 'place') => {
    const send = how === 'open' ? actions.openSources : actions.placeSources
    if (!send || readOnly) return
    // a file this device cannot read — not here, storage refused — is said, not left as a click that did nothing
    const source = await photoSource(asset).catch(() => undefined)
    if (!source) {
      setSaid(ph.unavailable(asset.name))
      return
    }
    setSaid(ph.opening(asset.name))
    send([source])
  }

  const imageOpen = editor.phase.kind === 'ready'
  const button =
    'flex h-8 flex-1 cursor-pointer items-center justify-center gap-2 rounded-md border border-bord bg-panel2 px-2 text-[12px] font-medium text-ink hover:border-accent focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40'

  return (
    <PanelBody label={ph.title}>
      <SectionTitle>{ph.folders}</SectionTitle>
      <ul aria-label={ph.folders} className="flex max-h-32 flex-col gap-0.5 overflow-y-auto">
        {rows.map((row) => (
          <li key={row.id}>
            <button
              type="button"
              aria-pressed={row.id === current.id}
              onClick={() => {
                setFolder(row.id)
                setPicked(null)
              }}
              className={`flex h-7 w-full cursor-pointer items-center gap-2 rounded-md border px-2 text-left text-[12px] text-ink hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${row.id === current.id ? 'border-accent bg-panel2' : 'border-transparent'}`}
            >
              <CreativeIcon id={row.id === ALL ? 'forge.panel.photos' : 'forge.layers.group'} size={14} className="flex-none text-muted" />
              <span className="min-w-0 flex-1 truncate">{row.name}</span>
              <span className="flex-none text-[10px] text-muted" aria-label={ph.count(row.count)}>
                {row.count}
              </span>
            </button>
          </li>
        ))}
      </ul>
      <Divider />
      {photos.length === 0 ? (
        <p className="text-[11px] leading-snug text-muted">{ph.empty}</p>
      ) : shown.length === 0 ? (
        <p className="text-[11px] leading-snug text-muted">{ph.emptyFolder}</p>
      ) : (
        <ul aria-label={ph.list(current.name)} className="grid grid-cols-3 gap-1.5">
          {shown.map((asset) => (
            <li key={asset.id}>
              <Thumb
                asset={asset}
                pressed={asset.id === selected?.id}
                onPick={() => setPicked(asset.id)}
                onOpen={() => void open(asset, 'open')}
                onEnter={() => (asset.id === selected?.id ? void open(asset, 'open') : setPicked(asset.id))}
              />
            </li>
          ))}
        </ul>
      )}
      <p className="min-h-4 text-[10px] leading-snug text-muted" role="status">
        {said || (selected ? ph.selected(selected.name) : photos.length ? ph.nothingSelected : '')}
      </p>
      <div className="flex gap-1.5">
        <button type="button" title={ph.openHint} disabled={readOnly || !selected || !actions.openSources} onClick={() => selected && void open(selected, 'open')} className={button}>
          {ph.open}
        </button>
        <button type="button" title={ph.placeHint} disabled={readOnly || !selected || !imageOpen || !actions.placeSources} onClick={() => selected && void open(selected, 'place')} className={button}>
          {ph.place}
        </button>
      </div>
    </PanelBody>
  )
}

/** One photo: its picture, its name for a screen reader, and what a click, a double-click and Enter do. */
function Thumb({ asset, pressed, onPick, onOpen, onEnter }: { asset: AssetDoc; pressed: boolean; onPick: () => void; onOpen: () => void; onEnter: () => void }) {
  const url = useAssetUrl(asset.id)
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={asset.name}
      title={asset.name}
      onClick={onPick}
      onDoubleClick={onOpen}
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return
        e.preventDefault()
        onEnter()
      }}
      className={`group relative flex aspect-square w-full cursor-pointer items-center justify-center overflow-hidden rounded-md border bg-panel2 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${pressed ? 'border-accent' : 'border-bord hover:border-muted'}`}
    >
      {url ? (
        <img src={url} alt="" loading="lazy" draggable={false} className="h-full w-full object-cover" />
      ) : (
        <CreativeIcon id="forge.panel.photos" size={18} className="text-muted" />
      )}
    </button>
  )
}
