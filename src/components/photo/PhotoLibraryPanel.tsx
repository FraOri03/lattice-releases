import { useEffect, useMemo, useState } from 'react'
import { usePhotoStore } from '@/store/photoStore'
import { useLocale } from '@/lib/i18n'
import { photoIcon } from '@/lib/photo/icons'
import { PHOTO_CATEGORY_IDS, PHOTO_PRESETS, categoryIdOf, categoryName, type PhotoCategoryId, type PhotoPreset } from '@/lib/photo/library'
import { PHOTO_ASSET_NAMES_IT } from '@/lib/photo/assetNames'
import { insertCustomAsset, insertPreset } from '@/lib/photo/insert'
import { formatFootprint } from '@/lib/photo/room'
import { PP_GLYPHS } from '@/components/photo/photoGlyphs'
import { IcCommonCommandSearch } from '@/components/lattice-glyphs/common'
import { IcBoardPhotoScene } from '@/components/lattice-glyphs/board'
import { PpAssetTile, PpButton, PpControl, PpPanelHeader } from '@/components/photo/pp'
import { PhotoSceneObjects } from '@/components/photo/PhotoSceneObjects'
import { useStudioWords } from '@/components/photo/studioWords'

export const CATEGORY_GLYPH: Record<PhotoCategoryId, keyof typeof PP_GLYPHS> = {
  cameras: 'camera',
  lighting: 'light',
  grip: 'grip',
  subjects: 'subject',
  environment: 'environment',
  furniture: 'furniture',
  vehicles: 'vehicles',
  props: 'props',
}

/** The locale's name of a preset: the frames' Italian wording, or the English one. */
export function presetName(preset: Pick<PhotoPreset, 'id' | 'name'>, locale: 'en' | 'it') {
  return locale === 'it' ? (PHOTO_ASSET_NAMES_IT[preset.id] ?? preset.name) : preset.name
}

/**
 * The library panel of the frames: Library and Layers tabs, a search, the eight
 * categories, a two-column grid of tiles and a footer with the full library and
 * the SVG import. Following the selection: pick a light on the plan and the
 * library shows the lights.
 */
export function PhotoLibraryPanel({
  category,
  onCategory,
  onOpenBrowser,
  onOpenImport,
}: {
  category: PhotoCategoryId
  onCategory: (c: PhotoCategoryId) => void
  onOpenBrowser: () => void
  onOpenImport: () => void
}) {
  const w = useStudioWords()
  const locale = useLocale()
  const [tab, setTab] = useState<'library' | 'layers'>('library')
  const [query, setQuery] = useState('')
  const customAssets = usePhotoStore((s) => s.customAssets)
  const selectedKey = usePhotoStore((s) => {
    const shot = s.shots.find((sh) => sh.id === s.activeShotId) ?? s.shots[0]
    return shot?.elements.find((el) => el.id === s.selectedElementId)?.iconKey
  })
  const objectCount = usePhotoStore((s) => (s.shots.find((sh) => sh.id === s.activeShotId) ?? s.shots[0])?.elements.length ?? 0)

  // the library follows what is selected on the plan
  useEffect(() => {
    const id = selectedKey?.split('.')[0]
    if (id && (PHOTO_CATEGORY_IDS as readonly string[]).includes(id)) onCategory(id as PhotoCategoryId)
  }, [selectedKey, onCategory])

  const q = query.trim().toLowerCase()
  const presets = useMemo(
    () => PHOTO_PRESETS.filter((p) => (q ? presetName(p, locale).toLowerCase().includes(q) : categoryIdOf(p) === category)),
    [category, q, locale],
  )
  const customs = customAssets.filter((a) => (q ? a.name.toLowerCase().includes(q) : a.category === categoryName(category)))
  const total = PHOTO_PRESETS.length + customAssets.length

  return (
    <aside aria-label={w.libraryAndLayers} className="flex h-full w-[248px] flex-none flex-col border-r border-bord bg-panel">
      <PpPanelHeader icon={<IcBoardPhotoScene size={14} />} title={w.libraryAndLayers} />
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        <div className="flex gap-2" role="tablist" aria-label={w.libraryAndLayers}>
          {(['library', 'layers'] as const).map((t) => (
            <PpControl
              key={t}
              role="tab"
              aria-selected={tab === t}
              pressed={tab === t}
              label={t === 'library' ? w.tabLibrary : w.tabLayers}
              onClick={() => setTab(t)}
            />
          ))}
        </div>

        <label className="flex h-[35px] flex-none items-center gap-2 rounded-md border border-bord bg-panel2 px-2 text-muted focus-within:border-accent">
          <IcCommonCommandSearch size={16} aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tab === 'library' ? w.searchAssets : w.searchObjects}
            aria-label={tab === 'library' ? w.searchAssets : w.searchObjects}
            className="min-h-6 min-w-0 flex-1 bg-transparent text-xs text-ink outline-none placeholder:text-muted"
          />
        </label>

        {tab === 'library' ? (
          <>
            <div className="grid grid-cols-4 gap-x-1 gap-y-2" role="group" aria-label={w.libraryAndLayers}>
              {PHOTO_CATEGORY_IDS.map((id) => {
                const Glyph = PP_GLYPHS[CATEGORY_GLYPH[id]]
                const active = !q && category === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setQuery('')
                      onCategory(id)
                    }}
                    aria-pressed={active}
                    aria-label={w.catFull[id]}
                    className="flex cursor-pointer flex-col items-center gap-0.5 focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <span
                      className={`flex h-8 w-8 items-center justify-center rounded-md border text-ink hover:bg-panel2 ${
                        active ? 'border-accent bg-panel2' : 'border-transparent'
                      }`}
                    >
                      <Glyph size={16} />
                    </span>
                    <span className={`text-[10px] leading-[14px] font-medium ${active ? 'text-accent' : 'text-muted'}`}>
                      {w.catShort[id]}
                    </span>
                  </button>
                )
              })}
            </div>

            <div className="flex h-6 flex-none items-center justify-between">
              <h3 className="text-xs font-semibold text-ink">{q ? w.tabLibrary : w.catFull[category]}</h3>
              <span className="text-[10px] font-medium text-muted">{presets.length + customs.length}</span>
            </div>

            {presets.length + customs.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted">{w.noResults}</p>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                {presets.map((preset) => (
                  <PpAssetTile
                    key={preset.id}
                    url={photoIcon(preset.id)?.url}
                    name={presetName(preset, locale)}
                    size={formatFootprint(preset.width, preset.height, locale)}
                    title={w.addToSet(presetName(preset, locale))}
                    onClick={() => insertPreset(preset)}
                  />
                ))}
                {customs.map((asset) => (
                  <PpAssetTile
                    key={asset.id}
                    url={asset.url}
                    name={asset.name}
                    size={formatFootprint(asset.width, asset.height, locale)}
                    badge={w.customBadge}
                    title={w.addToSet(asset.name)}
                    onClick={() => insertCustomAsset(asset)}
                  />
                ))}
              </div>
            )}
          </>
        ) : (
          <PhotoSceneObjects query={query} />
        )}

        <div className="mt-auto flex flex-none flex-col gap-2 pt-2">
          <span className="text-[10px] leading-[14px] font-medium text-muted">
            {tab === 'library' ? w.assetsFooter(total, PHOTO_CATEGORY_IDS.length) : w.layersFooter(objectCount)}
          </span>
          <PpButton onClick={onOpenBrowser} className="w-full justify-start">
            {w.openFullLibrary}
          </PpButton>
          <PpButton onClick={onOpenImport} className="w-full justify-start">
            {w.importSvgShort}
          </PpButton>
        </div>
      </div>
    </aside>
  )
}
