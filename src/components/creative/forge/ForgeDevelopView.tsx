import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useStore } from '@/store/useStore'
import { useAssetUrl } from '@/lib/assets/AssetRegistry'
import type { AssetDoc } from '@/types/model'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import type { ForgeEditor } from '@/lib/creative/modes/forge/editor/editor'
import type { ImportSource } from '@/lib/creative/modes/forge/editor/importing'
import { FORGE_MODE_ID } from '@/lib/creative/modes/forge/model/types'
import { photoSource, projectPhotos } from './ForgePhotoPanel'
import { BeforeButton } from './ForgeAdjustPanels'
import { useForgeText } from './useForgeText'

/**
 * Photo develop as a photo developer is laid out (owner, 2026-11-21: "più
 * simile ad un adobe lightroom quindi senza la tavola di disegno"): the
 * photograph alone, fitted, on a neutral grey — no artboard, no tool rail, no
 * tool options (the workspace is `panelsOnly`) — the sliders in the panels
 * beside it, a strip of the project's photographs under it, and between the
 * two the few controls a developer has there: fit, 1:1, before.
 *
 * A photograph is developed in an image of its own, as it is everywhere else
 * in Forge: picking one in the strip shows the image it was opened as, or
 * opens it, in its own tab. With no image open the whole area is the
 * project's photographs, to pick one from.
 */

const STRIP_HEIGHT = 92

/** The name a photo's image gets when it is opened: its file's, without the extension. */
function stem(name: string): string {
  return name.replace(/\.[a-z0-9]{2,5}$/i, '')
}

/** The image a photo was already opened as in this project, if any. */
function imageOf(asset: AssetDoc, projectId: string): string | null {
  const names = new Set([asset.name, stem(asset.originalName || ''), stem(`${asset.name}.${asset.ext}`)].filter(Boolean))
  const drawings = useStore.getState().drawings
  const found = Object.entries(drawings)
    .filter(([, d]) => d.projectId === projectId && d.kind === 'image' && names.has(d.title))
    .sort((a, b) => b[1].modifiedAt - a[1].modifiedAt)[0]
  return found ? found[0] : null
}

/** Open a photo for developing: its image if it has one, a new image of it if not. */
async function develop(asset: AssetDoc, projectId: string, openSources: (sources: ImportSource[]) => void): Promise<'shown' | 'opening' | 'unavailable'> {
  const existing = imageOf(asset, projectId)
  if (existing) {
    useStore.getState().openCreativeDocument(FORGE_MODE_ID, existing)
    return 'shown'
  }
  const source = await photoSource(asset).catch(() => undefined)
  if (!source) return 'unavailable'
  openSources([source])
  return 'opening'
}

export function DevelopView({ editor, readOnly, canvas, openSources }: { editor: ForgeEditor; readOnly: boolean; canvas: ReactNode; openSources: (sources: ImportSource[]) => void }) {
  const text = useForgeText()
  const d = text.developView
  // fitted on arrival, and again when another photograph comes in: a developer shows the whole picture first
  const documentId = editor.documentId
  useEffect(() => {
    const id = window.setTimeout(() => editor.fitView(), 60)
    return () => window.clearTimeout(id)
  }, [editor, documentId])
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1
  const button =
    'flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-white/15 px-2 text-[11px] text-white/75 hover:border-white/35 hover:text-white focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none'
  return (
    <section aria-label={d.title} className="flex min-h-0 flex-1 flex-col" style={{ background: 'var(--develop-surround)' }}>
      <div className="relative flex min-h-0 flex-1 flex-col">{canvas}</div>
      <div role="toolbar" aria-label={d.toolbar} className="flex h-10 flex-none items-center gap-2 border-t border-white/10 px-3" style={{ background: 'var(--develop-surround)' }}>
        <button type="button" className={button} title={d.fitHint} onClick={() => editor.fitView()}>
          <CreativeIcon id="ui.frame" size={12} />
          {d.fit}
        </button>
        <button type="button" className={button} title={d.actualHint} onClick={() => editor.actualPixels(dpr)}>
          1:1
        </button>
        <span className="ml-1 text-[11px] text-white/50 tabular-nums" aria-live="polite">
          {Math.round(editor.viewport.scale * dpr * 100)}%
        </span>
        <span className="flex-1" />
        <span className="max-w-72 truncate text-[11px] text-white/70">{editor.title}</span>
        <span className="flex-1" />
        <BeforeButton editor={editor} />
      </div>
      <Filmstrip projectId={editor.projectId} current={editor.title} readOnly={readOnly} openSources={openSources} />
    </section>
  )
}

/** The project's photographs in one row under the picture, the one being developed marked. */
function Filmstrip({ projectId, current, readOnly, openSources }: { projectId: string; current: string; readOnly: boolean; openSources: (sources: ImportSource[]) => void }) {
  const text = useForgeText()
  const d = text.developView
  const assets = useStore((s) => s.assets)
  const photos = useMemo(() => projectPhotos(assets, projectId), [assets, projectId])
  const [said, setSaid] = useState('')
  const pick = async (asset: AssetDoc) => {
    if (readOnly) return
    const result = await develop(asset, projectId, openSources)
    setSaid(result === 'unavailable' ? text.photos.unavailable(asset.name) : result === 'opening' ? text.photos.opening(asset.name) : '')
  }
  return (
    <div className="flex flex-none flex-col border-t border-white/10" style={{ height: STRIP_HEIGHT, background: 'var(--develop-surround)' }}>
      {photos.length === 0 ? (
        <p className="m-auto px-4 text-center text-[11px] text-white/55">{text.photos.empty}</p>
      ) : (
        <ul aria-label={d.filmstrip} className="flex min-h-0 flex-1 items-center gap-1.5 overflow-x-auto px-3 py-2">
          {photos.map((asset) => (
            <li key={asset.id} className="h-full flex-none">
              <Frame asset={asset} current={asset.name === current || stem(asset.originalName || '') === current} onPick={() => void pick(asset)} />
            </li>
          ))}
        </ul>
      )}
      {said && (
        <p role="status" className="sr-only">
          {said}
        </p>
      )}
    </div>
  )
}

function Frame({ asset, current, onPick, size = 'strip' }: { asset: AssetDoc; current: boolean; onPick: () => void; size?: 'strip' | 'grid' }) {
  const url = useAssetUrl(asset.id)
  return (
    <button
      type="button"
      aria-pressed={current}
      aria-label={asset.name}
      title={asset.name}
      onClick={onPick}
      className={`flex cursor-pointer items-center justify-center overflow-hidden rounded-sm border-2 bg-black/30 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none ${
        size === 'strip' ? 'h-full aspect-[3/2]' : 'aspect-[3/2] w-full'
      } ${current ? 'border-white' : 'border-transparent hover:border-white/40'}`}
    >
      {url ? <img src={url} alt="" loading="lazy" draggable={false} className="h-full w-full object-contain" /> : <CreativeIcon id="forge.panel.photos" size={18} className="text-white/50" />}
    </button>
  )
}

/** Photo develop with no image open: the project's photographs, to pick one to develop. */
export function DevelopLibrary({ projectId, readOnly, openSources, onOpenFile }: { projectId: string; readOnly: boolean; openSources: (sources: ImportSource[]) => void; onOpenFile: () => void }) {
  const text = useForgeText()
  const d = text.developView
  const assets = useStore((s) => s.assets)
  const photos = useMemo(() => projectPhotos(assets, projectId), [assets, projectId])
  const [said, setSaid] = useState('')
  const first = useRef<HTMLDivElement>(null)
  const pick = async (asset: AssetDoc) => {
    if (readOnly) return
    const result = await develop(asset, projectId, openSources)
    setSaid(result === 'unavailable' ? text.photos.unavailable(asset.name) : text.photos.opening(asset.name))
  }
  return (
    <section aria-label={d.library} className="flex min-h-0 flex-1 flex-col overflow-y-auto" style={{ background: 'var(--develop-surround)' }}>
      <div className="flex flex-none items-center gap-3 px-5 pt-5 pb-3">
        <h2 className="text-[13px] font-semibold text-white/90">{d.library}</h2>
        <span className="text-[11px] text-white/50">{text.photos.count(photos.length)}</span>
        <span className="flex-1" />
        {!readOnly && (
          <button
            type="button"
            onClick={onOpenFile}
            className="flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-white/20 px-2.5 text-[11px] text-white/80 hover:border-white/40 hover:text-white focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <CreativeIcon id="ui.add" size={12} />
            {d.openFile}
          </button>
        )}
      </div>
      {photos.length === 0 ? (
        <p className="m-auto max-w-sm px-6 text-center text-[12px] leading-relaxed text-white/60">{text.photos.empty}</p>
      ) : (
        <div ref={first} className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3 px-5 pb-6">
          {photos.map((asset) => (
            <figure key={asset.id} className="m-0 flex flex-col gap-1">
              <Frame asset={asset} current={false} size="grid" onPick={() => void pick(asset)} />
              <figcaption className="truncate text-[10px] text-white/55">{asset.name}</figcaption>
            </figure>
          ))}
        </div>
      )}
      <p role="status" className="sr-only">
        {said || d.libraryHint}
      </p>
    </section>
  )
}
