import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { ReactFlowProvider } from '@xyflow/react'
import { useStore as useVanilla } from 'zustand'
import { useStore } from '@/store/useStore'
import { useLocale } from '@/lib/i18n'
import { ContextMenu, type MenuController, type MenuEntry } from '@/components/ui/ContextMenu'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { beginPreview, cancelPreview, commitPreview, setPreview, update } from '@/lib/studio3d/editor'
import * as A from '@/lib/studio3d/actions'
import { materialIssues } from '@/lib/studio3d/materialIssues'
import { firstMaterial, materialsOf, patchMaterial } from '@/lib/studio3d/model'
import {
  addNode,
  connect,
  disconnectNodes,
  dissolveNodes,
  duplicateNodes,
  frameNodes,
  linkInto,
  outputNode,
  removeNodes,
  setLabel,
  setParent,
  setValue,
  toggleFlag,
  checkEditorLink,
  compatibleNodes,
  suggestNodes,
  type Suggestion,
  type EditorLinkCheck,
  type MaterialGraph,
  type NodeType,
  type NodeValue,
  type SocketRef,
  type Vec2,
} from '@/lib/studio3d/material'
import { useStudio, useStudioShallow } from '../context'
import { useMaterialWords } from '../materialWords'
import { RenameDialog } from '../Dialogs'
import { AddNodeDialog } from './AddNodeDialog'
import { MaterialEditorContext, type MaterialEditorApi } from './editorContext'
import { useEditorWords } from './editorWords'
import { GraphCanvas, type CanvasController, type DropRequest } from './GraphCanvas'
import { Inspector } from './Inspector'
import { Library } from './LibraryPanel'
import { MaterialPreview } from './MaterialPreview'
import { TryLinkDialog } from './TryLinkDialog'
import { cardLayout, FAMILIES, FAMILY_COLORS, FAMILY_ICONS, familyOf, graphCounts, LIBRARY, MORE, nodeTitle, socketLabel, type Family } from './library'

/**
 * The 3D Studio's Materials screen (28.16.13, Figma "Forge — Materiali"):
 * a toolbar with the material being edited and who wears it, the node
 * library, the graph, and an inspector with the material's preview and the
 * selected node's properties; the status bar says whether the graph is whole.
 *
 * It edits the scene document of the studio's store, so every change is a
 * step of the studio's own undo history, saves with the scene, and shows in
 * the viewport, which compiles the graph (28.16.12), as it changes. A read-only project shows the graph and
 * changes nothing.
 */

type Menu = { entries: MenuEntry[]; anchor: HTMLElement | { x: number; y: number }; label: string } | null

/** A family's icon as a menu row's icon. */
const FAMILY_MENU_ICONS = Object.fromEntries(
  FAMILIES.map((family) => {
    const Icon = ({ size, className }: { size?: number; className?: string }) => (
      <span className={className} style={{ color: FAMILY_COLORS[family], display: 'inline-flex' }}>
        <CreativeIcon id={FAMILY_ICONS[family]} size={size ?? 16} />
      </span>
    )
    return [family, Icon]
  }),
) as Record<Family, ComponentType<{ size?: number; className?: string }>>

function isTyping(target: EventTarget | null): boolean {
  const element = target as HTMLElement | null
  return !!element && (element.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(element.tagName))
}

/** The middle of the screen: the graph, the graph under the 3D view, or the material's preview. */
type View = 'graph' | 'split' | 'preview'

const VIEW_KEY = 'lattice-material-editor-view'
const SPLIT_KEY = 'lattice-material-editor-split'

/** A viewer's convenience, kept in this browser: it may be missing or refused, and then the defaults stand. */
function readPref<T>(key: string, parse: (raw: string) => T | null, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key)
    return (raw !== null ? parse(raw) : null) ?? fallback
  } catch {
    return fallback
  }
}

function writePref(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // private mode, blocked storage: the choice lasts this visit
  }
}

const clampSplit = (ratio: number) => Math.min(0.8, Math.max(0.2, ratio))

export interface MaterialsWorkspaceProps {
  initialMaterialId?: string
  onBack(): void
  /** The 3D Studio's viewport, for the split view; without it the screen has no split. */
  renderViewport?(): ReactNode
  /** Where the studio looks for the pointer, so the viewport's keys act over the 3D view. */
  viewportBox?: RefObject<HTMLDivElement | null>
}

export default function MaterialsWorkspace(props: MaterialsWorkspaceProps) {
  return (
    <ReactFlowProvider>
      <Workspace {...props} />
    </ReactFlowProvider>
  )
}

function Workspace({ initialMaterialId, onBack, renderViewport, viewportBox }: MaterialsWorkspaceProps) {
  const studio = useStudio()
  const { store } = studio
  const locale = useLocale()
  const words = useMaterialWords()
  const editor = useEditorWords()
  const { materials, objects, readOnly, activeMaterialId, activeObjectId, canUndo, canRedo } = useStudioShallow((s) => {
    const active = s.selection.active ? s.doc.objects[s.selection.active] : undefined
    return {
      materials: s.doc.materials,
      objects: s.doc.objects,
      readOnly: s.readOnly,
      activeMaterialId: active ? firstMaterial(active) : null,
      activeObjectId: active && (active.type === 'mesh' || active.type === 'model') ? active.id : null,
      canUndo: s.past.length > 0,
      canRedo: s.future.length > 0,
    }
  })
  const [chosen, setChosen] = useState<string | null>(initialMaterialId ?? activeMaterialId ?? null)
  const materialId = chosen && materials[chosen] ? chosen : (activeMaterialId && materials[activeMaterialId] ? activeMaterialId : Object.keys(materials)[0]) ?? null
  const material = materialId ? materials[materialId] : undefined
  const graph = material?.graph

  const [selection, setSelectionState] = useState<string[]>([])
  const setSelection = useCallback((ids: string[]) => setSelectionState((current) => (current.length === ids.length && current.every((id, i) => id === ids[i]) ? current : ids)), [])
  const [storedView, setStoredView] = useState<View>(() => readPref<View>(VIEW_KEY, (raw) => (raw === 'graph' || raw === 'split' || raw === 'preview' ? raw : null), 'graph'))
  const view: View = storedView === 'split' && !renderViewport ? 'graph' : storedView
  const views: readonly View[] = renderViewport ? ['graph', 'split', 'preview'] : ['graph', 'preview']
  const [split, setSplit] = useState(() => readPref(SPLIT_KEY, (raw) => (raw.trim() !== '' && Number.isFinite(Number(raw)) ? clampSplit(Number(raw)) : null), 0.5))
  const splitBox = useRef<HTMLDivElement>(null)
  /** The 3D view beside a material editor shows materials: Solid would draw every surface grey. */
  const showMaterials = useCallback(() => {
    if (store.getState().shading === 'solid') update(store, { shading: 'material' })
  }, [store])
  const setView = useCallback(
    (next: View) => {
      setStoredView(next)
      writePref(VIEW_KEY, next)
      if (next === 'split') showMaterials()
    },
    [showMaterials],
  )
  const openedSplit = useRef(view === 'split')
  useEffect(() => {
    // opened straight into the split: the same switch, once
    if (openedSplit.current) showMaterials()
  }, [showMaterials])
  useEffect(() => {
    // the graph's pane changed size with the view: frame the graph in it again, once laid out
    if (view === 'preview') return
    const frame = requestAnimationFrame(() => controller.current?.fit())
    return () => cancelAnimationFrame(frame)
  }, [view])
  const resizeSplit = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.preventDefault()
    const handle = event.currentTarget
    handle.setPointerCapture(event.pointerId)
    let last = split
    const move = (e: PointerEvent) => {
      const box = splitBox.current?.getBoundingClientRect()
      if (!box || box.height <= 0) return
      last = clampSplit((e.clientY - box.top) / box.height)
      setSplit(last)
    }
    const up = () => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      writePref(SPLIT_KEY, last.toFixed(3))
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }
  const [geometry, setGeometry] = useState<'sphere' | 'cube'>('sphere')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const [adding, setAdding] = useState(false)
  const [trying, setTrying] = useState(false)
  const [renaming, setRenaming] = useState<{ kind: 'node' | 'material'; id: string } | null>(null)
  const [menu, setMenu] = useState<Menu>(null)
  const [notice, setNotice] = useState<{ title: string; text: string } | null>(null)
  const controller = useRef<CanvasController | null>(null)
  const search = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), 6000)
    return () => window.clearTimeout(timer)
  }, [notice])

  const assets = useStore((s) => s.assets)
  const images = useMemo(
    () =>
      Object.values(assets)
        .filter((asset) => asset.projectId === studio.projectId && asset.kind === 'image' && !asset.deletedAt)
        .map((asset) => ({ id: asset.id, name: asset.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [assets, studio.projectId],
  )

  const users = useMemo(
    () => (materialId ? Object.values(objects).filter((o) => materialsOf(o).includes(materialId)).map((o) => o.name) : []),
    [objects, materialId],
  )

  const toggleExpanded = useCallback((id: string) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const openNodeMenuRef = useRef<(id: string, anchor: HTMLElement) => void>(() => {})

  const api = useMemo<MaterialEditorApi | null>(() => {
    if (!materialId) return null
    const currentGraph = () => store.getState().doc.materials[materialId]?.graph ?? { version: 1 as const, nodes: {}, links: [] }
    const edit = (recipe: (graph: MaterialGraph) => MaterialGraph) => {
      const current = store.getState().doc.materials[materialId]
      if (!current || store.getState().readOnly) return false
      const next = recipe(current.graph)
      return next !== current.graph && A.setMaterialGraph(store, materialId, next)
    }
    return {
      materialId,
      readOnly,
      locale,
      words,
      editor,
      currentGraph,
      edit,
      setValue: (nodeId, key, value) => void edit((g) => setValue(g, nodeId, key, value)),
      preview: {
        start: () => void beginPreview(store),
        set: (nodeId: string, key: string, value: NodeValue) => {
          const base = store.getState().previewBase
          const m = base?.doc.materials[materialId]
          if (!base || !m) return
          const next = setValue(m.graph, nodeId, key, value)
          setPreview(store, { doc: { ...base.doc, materials: { ...base.doc.materials, [materialId]: patchMaterial(m, { graph: next }) } } })
        },
        end: (commit: boolean) => (commit ? commitPreview(store, 'material') : cancelPreview(store)),
      },
      expanded,
      toggleExpanded,
      openNodeMenu: (id, anchor) => openNodeMenuRef.current(id, anchor),
      rename: (id) => setRenaming({ kind: 'node', id }),
      select: (id) => {
        controller.current?.select([id])
        controller.current?.focus(id)
      },
      images,
    }
  }, [materialId, readOnly, locale, words, editor, store, expanded, toggleExpanded, images])

  /* ---------------- commands ---------------- */

  const addAt = useCallback(
    (type: NodeType, at?: Vec2) => {
      if (!api) return null
      const centre = at ?? controller.current?.center() ?? [0, 0]
      const width = cardLayout(type).width
      let id: string | null = null
      api.edit((g) => {
        const added = addNode(g, type, [Math.round(centre[0] - width / 2), Math.round(centre[1] - 60)])
        id = added.id
        return added.graph
      })
      if (id) controller.current?.select([id])
      return id
    },
    [api],
  )

  const duplicate = useCallback(
    (ids: readonly string[]) => {
      if (!api || !ids.length) return
      let copies: string[] = []
      api.edit((g) => {
        const result = duplicateNodes(g, ids)
        copies = result.ids
        return result.graph
      })
      if (copies.length) controller.current?.select(copies)
    },
    [api],
  )

  const frame = useCallback(
    (ids: readonly string[]) => {
      if (!api) return
      const rect = controller.current?.selectionBounds(ids)
      if (!rect) return
      let id: string | null = null
      api.edit((g) => {
        const result = frameNodes(g, ids, rect)
        id = result.id
        return result.graph
      })
      if (id) controller.current?.select([id])
    },
    [api],
  )

  openNodeMenuRef.current = (id, anchor) => {
    if (!api) return
    const g = api.currentGraph()
    const node = g.nodes[id]
    if (!node) return
    const targets = selection.includes(id) ? selection : [id]
    const off = readOnly
    const entries: MenuEntry[] = [
      { id: 'rename', label: editor.rename, disabled: off, shortcut: 'F2', onSelect: () => setRenaming({ kind: 'node', id }) },
      { id: 'duplicate', label: editor.duplicate, disabled: off, shortcut: 'Shift+D', onSelect: () => duplicate(targets) },
      { id: 'expand', label: expanded.has(id) ? editor.showEssential : editor.showAll, onSelect: () => toggleExpanded(id) },
      { id: 'collapse', label: node.collapsed ? editor.expand : editor.collapse, disabled: off || node.type === 'frame', shortcut: 'H', onSelect: () => api.edit((gr) => toggleFlag(gr, targets, 'collapsed')) },
      { id: 'mute', label: node.muted ? editor.unmute : editor.mute, disabled: off || node.type === 'frame' || node.type === 'materialOutput', shortcut: 'M', onSelect: () => api.edit((gr) => toggleFlag(gr, targets, 'muted')) },
      { id: 's1', separator: true },
      { id: 'frame', label: editor.frameSelection, disabled: off, shortcut: 'Ctrl+J', onSelect: () => frame(targets) },
      ...(node.parent ? [{ id: 'unframe', label: editor.leaveFrame, disabled: off, onSelect: () => api.edit((gr) => setParent(gr, id, null)) }] : []),
      { id: 'disconnect', label: editor.disconnect, disabled: off, onSelect: () => api.edit((gr) => disconnectNodes(gr, targets)) },
      { id: 's2', separator: true },
      { id: 'dissolve', label: editor.dissolve, disabled: off, shortcut: 'Ctrl+X', onSelect: () => api.edit((gr) => dissolveNodes(gr, targets)) },
      { id: 'delete', label: editor.remove, danger: true, disabled: off, shortcut: 'Del', onSelect: () => api.edit((gr) => removeNodes(gr, targets)) },
    ]
    setMenu({ entries, anchor, label: `${editor.nodeMenu}: ${nodeTitle(node, words)}` })
  }

  const onDropLink = useCallback(
    (request: DropRequest) => {
      if (!api || !request.kind) return
      const kind = request.kind
      const graph = api.currentGraph()
      // Lattice's picks first, each joined at the socket it suits; the rest in the library's order
      const suggested = suggestNodes(graph, request.from, request.side)
      const order = [...FAMILIES.flatMap((f) => LIBRARY[f]).filter((t): t is NodeType => t !== 'group'), ...MORE]
      const rank = (type: NodeType) => (order.indexOf(type) < 0 ? order.length : order.indexOf(type))
      const rest = compatibleNodes(graph, request.from, request.side)
        .filter((s) => !suggested.some((p) => p.type === s.type))
        .sort((a, b) => rank(a.type) - rank(b.type))
      const place = (s: Suggestion) => () => {
        const width = cardLayout(s.type).width
        let id: string | null = null
        api.edit((g) => {
          const x = request.side === 'output' ? request.at[0] : request.at[0] - width
          const added = addNode(g, s.type, [x, request.at[1] - 50])
          if (!added.id) return g
          id = added.id
          const from: SocketRef = request.side === 'output' ? request.from : { node: added.id, socket: s.socket }
          const to: SocketRef = request.side === 'output' ? { node: added.id, socket: s.socket } : request.from
          return checkEditorLink(added.graph, from, to).error ? added.graph : connect(added.graph, from, to).graph
        })
        if (id) controller.current?.select([id])
      }
      const item = (s: Suggestion, group: string): MenuEntry => ({ id: `${group}.${s.type}`, label: words.nodes[s.type], icon: FAMILY_MENU_ICONS[familyOf(s.type)], onSelect: place(s) })
      const entries: MenuEntry[] = suggested.length
        ? [
            ...suggested.map((s) => item(s, 'suggested')),
            ...(rest.length ? [{ id: 'more-separator', separator: true as const }, { id: 'more', label: editor.moreCompatible, submenu: rest.map((s) => item(s, 'more')) }] : []),
          ]
        : rest.map((s) => item(s, 'more'))
      setMenu({ entries, anchor: request.client, label: (suggested.length ? editor.suggested : editor.compatible)(editor.kinds[kind]) })
    },
    [api, words, editor],
  )

  const onRefused = useCallback(
    (check: EditorLinkCheck, to: SocketRef) => {
      if (!api) return
      const g = api.currentGraph()
      const target = g.nodes[to.node]
      const input = target ? socketLabel(target.type, to.socket, 'in', words, editor) : to.socket
      const text =
        check.error === 'kind' && check.to
          ? `${editor.refusedInput(input, check.to)}${check.convert && check.from ? ` ${editor.convertHint(check.from, check.to, words.nodes[check.convert])}` : ''}`
          : editor.linkErrors[check.error ?? 'kind']
      setNotice({ title: editor.refused, text })
    },
    [api, words, editor],
  )

  /* ---------------- keys ---------------- */

  const root = useRef<HTMLDivElement>(null)
  const onKeyDown = (event: globalThis.KeyboardEvent) => {
    if (isTyping(event.target) || !api || event.defaultPrevented) return
    // the editor's keys act while focus is in it, or nowhere (a click on the empty canvas leaves it on the page)
    const target = event.target
    if (target instanceof Node && target !== document.body && !root.current?.contains(target)) return
    const mod = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    const handled = () => {
      event.preventDefault()
      event.stopPropagation()
    }
    if (mod && key === 'z') {
      handled()
      studio.run(event.shiftKey ? 'edit.redo' : 'edit.undo')
    } else if (mod && key === 'y') {
      handled()
      studio.run('edit.redo')
    } else if (event.shiftKey && key === 'a' && !mod) {
      handled()
      setAdding(true)
    } else if (event.key === 'Tab' && !mod && !event.shiftKey && (target === document.body || (target instanceof Element && !!target.closest('.react-flow__pane, .react-flow__node')))) {
      // from the canvas only: on a control, Tab keeps moving focus
      handled()
      search.current?.focus()
    } else if ((event.shiftKey && key === 'd' && !mod) || (mod && key === 'd')) {
      handled()
      duplicate(selection)
    } else if ((key === 'm' || key === 'h') && !mod && !event.shiftKey && !event.altKey && selection.length) {
      handled()
      api.edit((g) => toggleFlag(g, selection, key === 'm' ? 'muted' : 'collapsed'))
    } else if (mod && key === 'j') {
      handled()
      frame(selection)
    } else if (mod && (key === 'x' || event.key === 'Delete')) {
      handled()
      if (selection.length) api.edit((g) => dissolveNodes(g, selection))
    } else if (event.key === 'F2' && selection.length === 1) {
      handled()
      setRenaming({ kind: 'node', id: selection[0] })
    } else if (event.key === 'Home' || (key === '.' && event.code === 'NumpadDecimal')) {
      handled()
      controller.current?.fit()
    }
  }

  const keys = useRef(onKeyDown)
  keys.current = onKeyDown
  useEffect(() => {
    const listener = (event: globalThis.KeyboardEvent) => keys.current(event)
    window.addEventListener('keydown', listener)
    return () => window.removeEventListener('keydown', listener)
  }, [])

  /* ---------------- the screen ---------------- */

  const issueCount = useVanilla(materialIssues, (s) => (materialId ? (s.byMaterial[materialId]?.length ?? 0) : 0))
  const counts = graph ? graphCounts(graph) : { nodes: 0, links: 0 }
  const output = graph ? outputNode(graph) : undefined
  const status = !graph ? null : !output ? editor.noOutput : !linkInto(graph, { node: output.id, socket: 'surface' }) ? editor.emptySurface : issueCount ? editor.issueCount(issueCount) : editor.valid
  const valid = status === editor.valid
  const selectedId = selection.length ? selection[selection.length - 1] : null
  const menuController: MenuController | null = menu
    ? { open: true, anchor: menu.anchor, triggerRef: { current: null }, onContextMenu: () => {}, toggle: () => {}, close: () => setMenu(null) }
    : null

  const materialMenu = (anchor: HTMLElement) => {
    if (!material) return
    setMenu({
      anchor,
      label: material.name,
      entries: [
        { id: 'rename', label: editor.rename, disabled: readOnly, onSelect: () => setRenaming({ kind: 'material', id: material.id }) },
        { id: 'duplicate', label: editor.duplicate, disabled: readOnly, onSelect: () => setChosen(A.newMaterial(store, material.name, undefined, material)) },
        { id: 'new', label: editor.newMaterial, disabled: readOnly, onSelect: () => setChosen(A.newMaterial(store, studio.words.names.material, activeObjectId ? [activeObjectId] : undefined)) },
      ],
    })
  }

  return (
    <div ref={root} className="flex min-h-0 min-w-0 flex-1 flex-col bg-panel text-ink">
      {/* "Strumenti / Grafo materiali" */}
      <div role="toolbar" aria-label={editor.title} className="flex h-[52px] flex-none items-center border-b border-bord bg-panel pr-[14px] pl-[14px]">
        <button type="button" className="flex h-[30px] items-center gap-[8px] rounded-[6px] pr-[6px] text-[12px] leading-[18px] font-medium text-muted hover:text-ink" aria-label={editor.backLabel} title={editor.backLabel} onClick={onBack}>
          <span className="text-muted">
            <CreativeIcon id="studio3d.mat.back" size={16} />
          </span>
          {editor.back}
        </button>
        <span aria-hidden className="mx-[14px] h-[25px] w-px bg-bord" />
        <span className="text-muted">
          <CreativeIcon id="studio3d.mat.materials" size={16} />
        </span>
        <h1 className="ml-[8px] text-[16px] leading-[24px] font-semibold">{editor.title}</h1>
        <span aria-hidden className="mx-[14px] h-[25px] w-px bg-bord" />
        {material ? (
          <label className="relative flex h-[30px] w-[190px] flex-none items-center rounded-[6px] border border-bord bg-panel2 pr-[9px] pl-[8px] focus-within:border-accent">
            <span aria-hidden className="size-[16px] flex-none rounded-[4px]" style={{ background: material.color }} />
            <span className="ml-[8px] min-w-0 flex-1 truncate text-[12px] leading-[18px] font-medium">{material.name}</span>
            <span className="text-muted">
              <CreativeIcon id="studio3d.mat.chevronDown" size={12} />
            </span>
            <select aria-label={editor.activeMaterial} className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0" value={material.id} onChange={(event) => setChosen(event.target.value)}>
              {Object.values(materials).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <span className="text-[12px] text-muted">{editor.noMaterial}</span>
        )}
        {material && <span className="ml-[14px] min-w-0 truncate text-[12px] leading-[18px] text-muted">{users.length ? editor.assignedTo(users) : editor.unassigned}</span>}
        {readOnly && <span className="ml-[10px] rounded border border-bord px-1.5 text-[10px] leading-[16px] text-muted">{editor.readOnly}</span>}
        <div className="min-w-4 flex-1" />
        <button type="button" aria-label={editor.undo} title={`${editor.undo} (Ctrl+Z)`} disabled={!canUndo || readOnly} className="grid size-[32px] place-items-center rounded-[6px] text-muted hover:bg-panel2 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent" onClick={() => studio.run('edit.undo')}>
          <CreativeIcon id="studio3d.mat.undo" size={16} />
        </button>
        <button type="button" aria-label={editor.redo} title={`${editor.redo} (Ctrl+Shift+Z)`} disabled={!canRedo || readOnly} className="ml-[6px] grid size-[32px] place-items-center rounded-[6px] text-muted hover:bg-panel2 hover:text-ink disabled:opacity-40 disabled:hover:bg-transparent" onClick={() => studio.run('edit.redo')}>
          <CreativeIcon id="studio3d.mat.redo" size={16} />
        </button>
        <span aria-hidden className="mx-[14px] h-[25px] w-px bg-bord" />
        <button
          type="button"
          disabled={!material || readOnly}
          title={`${editor.addNode} (Shift+A)`}
          className="ml-[30px] flex h-[30px] items-center gap-[6px] rounded-[6px] bg-[var(--tool-active)] pr-[14px] pl-[10px] text-[12px] leading-[18px] font-semibold text-[var(--on-tool-active)] hover:brightness-110 disabled:opacity-50"
          onClick={() => setAdding(true)}
        >
          <CreativeIcon id="studio3d.mat.plus" size={16} />
          {editor.addNode}
        </button>
      </div>

      {api && material && graph ? (
        <MaterialEditorContext.Provider value={api}>
          <div className="flex min-h-0 flex-1">
            <Library words={words} editor={editor} readOnly={readOnly} onAdd={(type) => void addAt(type)} searchRef={search} />
            <div ref={splitBox} className="flex min-w-0 flex-1 flex-col bg-bg">
              <div className="flex h-[76px] flex-none items-start justify-between border-b border-bord bg-bg px-[19px] pt-[13px]">
                <div className="min-w-0">
                  <h2 className="text-[22px] leading-[28px] font-semibold">{editor.graphTitle}</h2>
                  <p className="mt-[8px] truncate pl-px text-[12px] leading-[18px] text-muted">{material.name}</p>
                </div>
                <div role="tablist" aria-label={editor.graphTitle} className="mt-[5px] flex h-[30px] flex-none items-center rounded-[6px] border border-bord bg-panel2 px-[8px]">
                  {views.map((tab, index) => (
                    <span key={tab} className="flex items-center">
                      {index > 0 && <span aria-hidden className="mx-[4px] h-[20px] w-px bg-bord" />}
                      <button
                        type="button"
                        role="tab"
                        aria-selected={view === tab}
                        className={`flex h-[28px] items-center gap-[7px] pr-[2px] text-[12px] leading-[18px] ${view === tab ? 'font-semibold text-ink' : 'text-muted hover:text-ink'}`}
                        onClick={() => setView(tab)}
                      >
                        <span className={view === tab ? 'text-[#9dbcf6]' : 'text-muted'}>
                          <CreativeIcon id={tab === 'graph' ? 'studio3d.mat.graph' : tab === 'split' ? 'studio3d.mat.split' : 'studio3d.mat.preview'} size={16} />
                        </span>
                        {tab === 'graph' ? editor.graph : tab === 'split' ? editor.split : editor.preview}
                      </button>
                    </span>
                  ))}
                </div>
              </div>
              {view === 'split' && renderViewport && (
                <>
                  {/* the studio's own viewport over the graph: what the graph makes, on the object, as it changes */}
                  <div ref={viewportBox} className="relative flex min-h-[120px] flex-none" style={{ height: `${split * 100}%` }}>
                    {renderViewport()}
                  </div>
                  <div
                    role="separator"
                    aria-orientation="horizontal"
                    aria-label={editor.splitHandle}
                    aria-valuemin={20}
                    aria-valuemax={80}
                    aria-valuenow={Math.round(split * 100)}
                    tabIndex={0}
                    title={editor.splitHandle}
                    className="h-[5px] flex-none cursor-row-resize border-y border-bord bg-panel hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                    onPointerDown={resizeSplit}
                    onKeyDown={(event) => {
                      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
                      event.preventDefault()
                      event.stopPropagation()
                      const next = clampSplit(split + (event.key === 'ArrowDown' ? 0.05 : -0.05))
                      setSplit(next)
                      writePref(SPLIT_KEY, next.toFixed(3))
                    }}
                  />
                </>
              )}
              {view !== 'preview' ? (
                <div className="relative flex min-h-[160px] flex-1 flex-col">
                  <GraphCanvas graph={graph} controller={controller} onSelection={setSelection} onDropLink={onDropLink} onRefused={onRefused} onTryLink={() => setTrying(true)} />
                  {counts.nodes === 0 && <p className="pointer-events-none absolute inset-x-0 top-1/3 px-8 text-center text-[12px] leading-[18px] text-muted">{editor.emptyGraph}</p>}
                  {notice && (
                    <div role="status" className="absolute bottom-[20px] left-1/2 z-[6] flex max-w-[min(640px,calc(100%-420px))] -translate-x-1/2 items-center gap-[12px] rounded-[8px] border border-bord bg-panel px-[8px] py-[6px] shadow-[0_4px_14px_rgba(0,0,0,0.24)]">
                      <span className="flex h-[28px] flex-none items-center gap-[6px] rounded-[6px] bg-panel2 pr-[10px] pl-[8px] text-[12px] leading-[18px] font-medium text-danger">
                        <CreativeIcon id="studio3d.mat.info" size={15} />
                        {notice.title}
                      </span>
                      <span className="min-w-0 text-[12px] leading-[18px] text-muted">{notice.text}</span>
                      <button type="button" aria-label={editor.close} className="grid size-[24px] flex-none place-items-center rounded text-muted hover:text-ink" onClick={() => setNotice(null)}>
                        <CreativeIcon id="studio3d.mat.close" size={14} />
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex min-h-0 flex-1 p-[19px]">
                  <MaterialPreview material={material} geometry={geometry} onGeometry={setGeometry} words={editor} large />
                </div>
              )}
            </div>
            <Inspector material={material} graph={graph} selected={selectedId && graph.nodes[selectedId] ? selectedId : null} users={users} geometry={geometry} onGeometry={setGeometry} onMaterialMenu={materialMenu} />
          </div>
          {adding && <AddNodeDialog words={words} editor={editor} readOnly={readOnly} onAdd={(type) => void addAt(type)} onGuided={() => setTrying(true)} onClose={() => setAdding(false)} />}
          {trying && <TryLinkDialog api={api} onClose={() => setTrying(false)} />}
        </MaterialEditorContext.Provider>
      ) : (
        <div className="grid min-h-0 flex-1 place-items-center bg-bg">
          <div className="space-y-3 text-center">
            <p className="text-[12px] text-muted">{editor.noMaterials}</p>
            {!readOnly && (
              <button type="button" className="btn" onClick={() => setChosen(A.newMaterial(store, studio.words.names.material, activeObjectId ? [activeObjectId] : undefined))}>
                {editor.newMaterial}
              </button>
            )}
          </div>
        </div>
      )}

      {/* "Stato materiale" */}
      <footer className="flex h-[28px] flex-none items-center border-t border-bord bg-panel pr-[14px] pl-[12px] text-[12px] leading-[18px]">
        {status && (
          <>
            <span className={valid ? 'text-ok' : 'text-warn'}>
              <CreativeIcon id={valid ? 'studio3d.mat.check' : 'studio3d.mat.info'} size={16} />
            </span>
            <span className="ml-[7px] text-ink">{status}</span>
            <span aria-hidden className="mx-[12px] h-[16px] w-px bg-bord" />
            <span className="text-muted">{editor.counts(counts.nodes, counts.links)}</span>
          </>
        )}
        <span className="ml-auto truncate text-muted">{editor.breadcrumb}</span>
      </footer>

      {menu && menuController && <ContextMenu menu={menuController} label={menu.label} entries={menu.entries} />}
      {renaming && renaming.kind === 'node' && api && graph?.nodes[renaming.id] && (
        <RenameDialog name={nodeTitle(graph.nodes[renaming.id], words)} onRename={(name) => api.edit((g) => setLabel(g, renaming.id, name === words.nodes[g.nodes[renaming.id]?.type as NodeType] ? '' : name))} onClose={() => setRenaming(null)} />
      )}
      {renaming && renaming.kind === 'material' && materials[renaming.id] && (
        <RenameDialog name={materials[renaming.id].name} onRename={(name) => A.updateMaterial(store, renaming.id, { name: name.trim() || materials[renaming.id].name })} onClose={() => setRenaming(null)} />
      )}
    </div>
  )
}
