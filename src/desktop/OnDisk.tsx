import { IcAlert, IcFolder } from '@/components/Icons'
import { useDesktopCopy } from './desktopMessages'
import { choose, diskKey, useDiskFiles } from './diskFiles'
import { showInExplorer } from './folders'

/** Over an open file that is one of a folder's: which, and whether what is written here is there too (47.8). */
export default function OnDisk({ kind, id }: { kind: 'note' | 'code'; id: string }) {
  const t = useDesktopCopy()
  const key = diskKey(kind, id)
  const link = useDiskFiles((s) => s.links[key])
  const saving = useDiskFiles((s) => s.saving.has(key))
  if (!link?.base) return null
  const { trouble } = link
  const Icon = trouble ? IcAlert : IcFolder
  const button = 'min-h-6 flex-none cursor-pointer font-medium text-accent hover:underline'

  return (
    <div className="flex flex-none flex-wrap items-center gap-x-2 border-b border-bord px-3 py-1 text-[11.5px] text-muted">
      <Icon size={12} className={trouble ? 'flex-none text-warn' : 'flex-none'} aria-hidden />
      <button
        className="min-h-6 min-w-0 cursor-pointer truncate hover:underline"
        title={`${link.root}\\${link.path.replaceAll('/', '\\')}`}
        aria-label={`${link.path}. ${t.folderShow}`}
        onClick={() => void showInExplorer(link.root, link.path).catch(console.error)}
      >
        {link.path}
      </button>
      <span className="flex-1" />
      <span role="status" className={trouble ? 'text-ink' : undefined}>
        {trouble ? t.troubleShort[trouble] : saving ? t.saving : t.saved}
      </span>
      {trouble === 'both' && (
        <>
          <button className={button} onClick={() => void choose(key, 'here')}>
            {t.keepHere.label}
          </button>
          <button className={button} onClick={() => void choose(key, 'disk')}>
            {t.keepDisk.label}
          </button>
        </>
      )}
    </div>
  )
}
