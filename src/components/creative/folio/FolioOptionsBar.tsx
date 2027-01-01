import type { ReactNode } from 'react'
import { ContextMenu, menuTriggerProps, useMenu, type MenuEntry } from '@/components/ui/ContextMenu'
import { useI18n } from '@/lib/i18n'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { formatInUnit } from '@/lib/creative/services/measure'
import type { FolioEditor } from '@/lib/creative/modes/folio/editor/editor'
import { convertFrames, readFrame, setFrames } from '@/lib/creative/modes/folio/editor/frames'
import { runFolioCommand } from '@/lib/creative/modes/folio/editor/commands'
import { gridOf } from '@/lib/creative/modes/folio/editor/snap'
import { putMaster, targetPages } from '@/lib/creative/modes/folio/editor/pages'
import { masterName } from '@/lib/creative/modes/folio/model/masters'
import { mastersOf } from '@/lib/creative/modes/folio/model/spreads'
import type { FrameContent, WrapMode } from '@/lib/creative/modes/folio/model/types'
import { BAR_CONTROL, BAR_CONTROL_SQUARE, BAR_ICON } from '../barControls'
import { FolioMenu } from './folioMenus'
import { FolioPeople } from './FolioReviewPanels'
import { useFolio, useFolioText } from './useFolioText'

/** The bar above the pages, as the frames draw it: the frame selected — or the page, with none — read out in controls that change it. */
export function FolioOptionsBar({ editor, readOnly }: { editor: FolioEditor; readOnly: boolean }) {
  useFolio(editor)
  const t = useI18n()
  const text = useFolioText()
  const b = text.bar
  if (editor.phase.kind !== 'ready') return null
  const p = editor.payload!
  const { unit } = editor
  const n = (v: number) => formatInUnit(v, unit, 1)
  const menus = new FolioMenu(editor, text, readOnly)
  const chosen = editor.selection()
  const one = chosen.length === 1 ? chosen[0].frame : null
  const read = one && readFrame(one)
  const page = editor.currentPage
  const open = (panel: 'Frame' | 'Margins' | 'Document' | 'Masters') => () => void runFolioCommand(editor, `folio.open${panel}`, !readOnly)
  const grid = page && gridOf(editor, page)
  const frameText = one?.domain.text
  const master = page?.page.domain.masterId ?? null
  const contents = (Object.keys(text.frame.contents) as FrameContent[]).map((c): MenuEntry => ({ id: c, label: text.frame.contents[c], checked: chosen.every((l) => l.frame.domain.content === c), disabled: readOnly, onSelect: () => void convertFrames(editor, [...editor.selected], c) }))
  const wraps = (Object.keys(text.frame.wraps) as WrapMode[]).map((mode): MenuEntry => ({ id: mode, label: text.frame.wraps[mode], checked: chosen.every((l) => l.frame.domain.wrap.mode === mode), disabled: readOnly, onSelect: () => void setFrames(editor, (d) => ({ wrap: { ...d.wrap, mode } }), editor.text.wrap) }))
  const setColumns = (columns: number) => void setFrames(editor, (d) => (d.text ? { text: { ...d.text, columns } } : {}), editor.text.text)
  return (
    <div role="toolbar" aria-label={t.creative.shell.contextBar} className="flex h-[42px] flex-none items-center gap-2 border border-bord bg-panel px-1.5 text-[11px] whitespace-nowrap text-muted">
      <div className="scroll-edges flex min-w-0 flex-1 items-center gap-2 overflow-x-auto">
        {chosen.length > 0 ? (
          <>
            <Menu icon={`folio.content.${one?.domain.content ?? 'graphic'}`} label={one ? frameKind(text, one.domain.content) : text.frame.many(chosen.length)} entries={() => [...contents, { id: 's', separator: true }, menus.fitting(), menus.item('lock'), menus.item('openFrame')]} />
            {read && (
              <>
                <Button icon="folio.position" label={b.at(n(read.x), n(read.y), unit)} onClick={open('Frame')} />
                <Button icon="folio.size" label={b.size(n(read.width), n(read.height), unit)} onClick={open('Frame')} />
              </>
            )}
            {frameText && (
              <Menu
                icon="folio.panel.margins"
                label={b.columns(frameText.columns, n(frameText.gutter), unit)}
                entries={() => [...[1, 2, 3, 4, 5, 6].map((c): MenuEntry => ({ id: String(c), label: String(c), checked: frameText.columns === c, disabled: readOnly, onSelect: () => setColumns(c) })), { id: 's', separator: true }, menus.item('openFrame')]}
              />
            )}
            <Menu icon="folio.wrap" label={b.wrap} entries={() => wraps} />
            <Menu icon="tool.align" label={b.align} entries={() => [menus.align(), { id: 'arrange', label: b.arrange, disabled: readOnly, submenu: [menus.item('front'), menus.item('forward'), menus.item('backward'), menus.item('back')] }]} />
          </>
        ) : (
          page && (
            <>
              <Menu icon="folio.panel.document" label={editor.scope.kind === 'master' ? text.canvas.masterTitle(masterName(p.tree, editor.scope.masterId)) : text.common.page(page.label)} entries={() => [menus.item('addPage', { disabled: editor.scope.kind === 'master' }), menus.item('duplicatePages', { disabled: editor.scope.kind === 'master' }), menus.item('deletePages', { disabled: editor.scope.kind === 'master' }), { id: 's', separator: true }, menus.item('openSections'), menus.item('openDocument')]} />
              <Button icon="folio.size" label={b.size(n(page.width), n(page.height), unit)} onClick={open('Document')} />
              <Menu icon="ui.add" label={b.insert} entries={() => menus.insert()} />
              {grid && <Button icon="folio.panel.margins" label={b.columns(grid.columns.count, n(grid.columns.gutter), unit)} onClick={open('Margins')} />}
            </>
          )
        )}
        <Menu icon="folio.panel.guides" label={b.guides} entries={() => menus.guides()} />
        {editor.scope.kind === 'document' && (
          <Menu
            icon="folio.panel.masters"
            label={master ? b.master(masterName(p.tree, master)) : b.noMaster}
            entries={() => [
              ...mastersOf(p.tree).map((m): MenuEntry => ({ id: m.id, label: masterName(p.tree, m.id), checked: m.id === master, disabled: readOnly, onSelect: () => void putMaster(editor, m.id, targetPages(editor)) })),
              { id: 'none', label: b.noMaster, checked: !master, disabled: readOnly, onSelect: () => void putMaster(editor, null, targetPages(editor)) },
              { id: 's', separator: true },
              { id: 'edit', label: text.masters.edit, disabled: !master, onSelect: () => editor.editMaster(master) },
              menus.item('openMasters'),
            ]}
          />
        )}
      </div>
      <FolioPeople editor={editor} />
      <Menu icon="folio.comments" label={text.review.comments.menu(editor.company.threads.filter((t) => !t.resolved).length)} entries={() => menus.comments()} />
      <Menu icon="folio.checkpoint" label={editor.company.versions.length ? `${text.review.versions.checkpoint} · ${editor.company.versions.length}` : text.review.versions.checkpoint} entries={() => menus.checkpoints()} />
      <Square icon="folio.undo" label={t.creative.history.undo} disabled={readOnly || !editor.canUndo} onClick={() => void editor.undo()} />
      <Square icon="folio.redo" label={t.creative.history.redo} disabled={readOnly || !editor.canRedo} onClick={() => void editor.redo()} />
    </div>
  )
}

const frameKind = (text: ReturnType<typeof useFolioText>, content: FrameContent): string => (content === 'text' ? text.steps.textFrame : content === 'image' ? text.steps.imageFrame : text.panel.frame)

function Face({ icon, children }: { icon: string; children: ReactNode }) {
  return (
    <>
      <CreativeIcon id={icon} size={14} className={BAR_ICON} />
      <span>{children}</span>
    </>
  )
}

function Button({ icon, label, onClick }: { icon: string; label: string; onClick: () => void }) {
  return (
    <button type="button" className={BAR_CONTROL} onClick={onClick}>
      <Face icon={icon}>{label}</Face>
    </button>
  )
}

function Menu({ icon, label, entries }: { icon: string; label: string; entries: () => MenuEntry[] }) {
  const menu = useMenu()
  return (
    <>
      <button type="button" className={BAR_CONTROL} {...menuTriggerProps(menu)}>
        <Face icon={icon}>{label}</Face>
        <CreativeIcon id="folio.chevron" size={12} className={BAR_ICON} />
      </button>
      <ContextMenu menu={menu} entries={menu.open ? entries() : []} label={label} />
    </>
  )
}

function Square({ icon, label, disabled, onClick }: { icon: string; label: string; disabled: boolean; onClick: () => void }) {
  return (
    <button type="button" className={`${BAR_CONTROL} ${BAR_CONTROL_SQUARE}`} aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      <CreativeIcon id={icon} size={14} className={BAR_ICON} />
    </button>
  )
}
