import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useStore } from '@/store/useStore'
import { useLinkPart } from '@/lib/nav/linkPart'
import { downloadBlob } from '@/lib/download'
import { detached } from '@/lib/async/detached'
import { toast } from '@/components/ui/Toaster'
import { ContextMenu, menuTriggerProps, useMenu } from '@/components/ui/ContextMenu'
import { IcChevronDown } from '@/components/Icons'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { productType, surfacesOf, type SurfaceRole } from '@/lib/product3d/catalogue'
import { FOLIO_PUBLICATION, goToFolio, goToForge, goToFolioProduct } from '@/lib/product3d/handoff'
import type { LiveProduct, ProductState } from '@/lib/product3d/live'
import { DEFAULT_VIEWS, healthOf, linksOf, relink, VIEW_IDS, type CameraPose, type ViewId } from '@/lib/product3d/model'
import { askSource } from '@/lib/product3d/sources'
import { AgentStrip } from './AgentStrip'
import { AssignDialog, RelinkDialog } from './dialogs'
import { FlatView } from './FlatView'
import { FOCUS, Held, Panel, RowAction } from './kit'
import { BuildPanel, ChangesPanel, ExportPanel, linkWords, MaterialsPanel, ProductPanel, SourcePanel, sourceTitle, StudioPanel, SurfacesPanel, TransformPanel, ViewsPanel, type ExportChoice } from './panels'
import { portOf } from './port'
import { StageView, visible } from './StageView'
import { useProductWords, type PanelId, type ToolId } from './words'

/**
 * A product being worked on (28.18): the same desk in both environments. In
 * Folio it starts from the pages that are on the product, in Forge from the
 * product in space; what is on either is the same document.
 */

export type Side = 'folio' | 'forge'
type Shown = ViewId | 'multi' | 'flat'

const TOOLS: readonly ToolId[] = ['select', 'leaf', 'rotate', 'move', 'surface', 'mask', 'pan', 'zoom']
const BAR = `flex h-8 flex-none cursor-pointer items-center gap-2 rounded-md border px-2 text-[12px] font-medium whitespace-nowrap text-ink hover:bg-panel2 disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`

function BarButton({ icon, label, on, onClick, disabled, quiet }: { icon: string; label: string; on?: boolean; onClick: () => void; disabled?: boolean; quiet?: boolean }) {
  return (
    <button type="button" aria-pressed={on} title={label} disabled={disabled} onClick={onClick} className={`${BAR} ${on ? 'border-accent bg-panel2' : 'border-transparent'}`}>
      <CreativeIcon id={icon} size={15} className={`flex-none ${on ? 'text-accent' : 'text-muted'}`} />
      {/* on a narrow window the icon speaks, and the name stays for who listens */}
      <span className={quiet ? '@max-[1180px]:sr-only' : '@max-[860px]:sr-only'}>{label}</span>
    </button>
  )
}

export function ProductDesk({ projectId, live, state, side, onNew }: { projectId: string; live: LiveProduct; state: ProductState; side: Side; onNew: ((from: string | null) => void) | null }) {
  const w = useProductWords()
  const port = useMemo(() => portOf(live, state), [live, state])
  const { doc, answers } = state
  const { readOnly } = port
  const type = productType(doc.type)
  const health = healthOf(doc, answers)
  const seen = useMemo(() => visible(doc, answers), [doc, answers])

  const [shown, setShown] = useState<Shown>(side === 'folio' ? 'flat' : 'perspective')
  const [cameras, setCameras] = useState(doc.views)
  // a view somebody else kept, or an undone one, is looked from: one just turned to by hand and not kept stays
  const kept = useRef(doc.views)
  useEffect(() => {
    const was = kept.current
    kept.current = doc.views
    const moved = VIEW_IDS.filter((id) => JSON.stringify(was[id]) !== JSON.stringify(doc.views[id]))
    if (moved.length) setCameras((c) => ({ ...c, ...Object.fromEntries(moved.map((id) => [id, doc.views[id]])) }))
  }, [doc.views])
  const [tool, setTool] = useState<ToolId>('select')
  const [open, setOpen] = useState<readonly PanelId[]>(side === 'folio' ? ['product', 'surfaces'] : ['source', 'build'])
  const [chosen, setChosen] = useState<SurfaceRole | null>(null)
  const [item, setItem] = useState<string>('product')
  const [assign, setAssign] = useState<SurfaceRole | null>(null)
  const [relinking, setRelinking] = useState(false)
  const [busy, setBusy] = useState(false)
  // the view worked on: from the pages or from all four, the first is
  const view: ViewId = shown === 'flat' || shown === 'multi' ? 'perspective' : shown
  const setCamera = (id: ViewId, camera: CameraPose) => setCameras((c) => ({ ...c, [id]: camera }))
  const show = (...ids: PanelId[]) => setOpen(ids)
  const bring = (id: PanelId) => setOpen((o) => [id, ...o.filter((x) => x !== id)].slice(0, 3))

  // what a source became is told where the eye is: its panel comes up once, when it changes
  const waiting = health.changed.length > 0 && state.asked && !doc.live
  const told = useRef(false)
  useEffect(() => {
    if (waiting && !told.current) setOpen((o) => (['changes', ...o.filter((x) => x !== 'changes')] as PanelId[]).slice(0, 3))
    if (!waiting && state.asked) setOpen((o) => (o.includes('changes') ? o.filter((x) => x !== 'changes') : o))
    told.current = waiting
  }, [waiting, state.asked])

  useLinkPart(live.id, () => ({ items: [] }), () => {})

  const lead = chosen === 'mask' ? doc.surfaces.mask : chosen && chosen !== 'inside' ? doc.surfaces[chosen] : (doc.surfaces.front ?? linksOf(doc)[0]?.link)
  const answerFor = doc.source ? answers.get(doc.source.documentId) : undefined
  const source = answerFor?.state === 'here' ? answerFor.source : null
  const away = health.state === 'missing' || health.state === 'forbidden'

  const editInFolio = (link = lead) => {
    const documentId = link?.documentId ?? doc.source?.documentId
    if (!documentId) return
    if (answers.get(documentId)?.state !== 'here') return void toast.warning(w.notices.sourceGone)
    goToFolio(projectId, { type: 'show', documentId, page: link?.page ?? '', item: link && link.view !== link.page ? link.view : undefined })
  }
  const update = async () => {
    if (!health.changed.length) return void toast.info(w.notices.upToDate)
    const failed = await live.update()
    if (failed) toast.warning(w.notices.notUpdated(failed))
    else toast.success(w.notices.updated)
  }
  const saveViews = (ids: readonly ViewId[]) => live.edit((d) => (ids.every((id) => d.views[id] === cameras[id]) ? d : { ...d, views: { ...d.views, ...Object.fromEntries(ids.map((id) => [id, cameras[id]])) } }))

  const put = async (files: File[], to: ExportChoice['to']) => {
    if (to === 'computer') for (const f of files) downloadBlob(f.name, f)
    else {
      const kept = await (await import('@/lib/import/ImportService')).importFiles(files)
      if (kept.some((o) => o.kind === 'error')) throw new Error('the project did not take the pictures')
    }
    toast.success(w.notices.exported(files.length, to === 'computer' ? w.fields.toComputer : w.fields.toProject))
  }
  const making = async (work: () => Promise<void>) => {
    setBusy(true)
    try {
      await work()
    } catch {
      toast.error(w.notices.exportFailed)
    } finally {
      setBusy(false)
    }
  }
  const safe = (s: string) => s.replace(/[\\/:*?"<>|]+/g, ' ').trim()
  const exportViews = (c: ExportChoice, sheet: boolean) =>
    making(async () => {
      saveViews(c.views)
      const revision = await live.revise()
      const { takeShot, takeSheet, blobOf } = await import('@/lib/product3d/stage/shots')
      const now = visible(live.state.doc, live.state.answers)
      const drawn = { ...now, views: cameras }
      const background = c.background ? (now.studio.background ?? '#ffffff') : null
      const file = async (canvas: OffscreenCanvas | HTMLCanvasElement, name: string) => new File([await blobOf(canvas)], safe(name), { type: 'image/png' })
      const files: File[] = []
      if (sheet) files.push(await file(await takeSheet(drawn, c.views, c.longest, background), w.sheetName(state.title, revision)))
      else for (const id of c.views) files.push(await file(await takeShot(drawn, id, c.longest, background), w.fileName(state.title, w.viewNames[id], revision)))
      await put(files, c.to)
    })
  const snapshot = () =>
    making(async () => {
      const documentId = doc.source?.documentId
      if (!documentId || answers.get(documentId)?.state !== 'here') return void toast.warning(w.notices.snapshotNoSource)
      saveViews([view])
      const revision = await live.revise()
      goToFolio(projectId, { type: 'snapshot', documentId, productId: live.id, productTitle: state.title, view, revision })
    })

  const pick = (role: SurfaceRole | 'support' | null) => {
    if (tool === 'mask') {
      bring('materials')
      if (!readOnly && role) setAssign('mask')
      return
    }
    if (!role || role === 'support') {
      setChosen(null)
      if (role) bring('build')
      return
    }
    setChosen(role)
    if (tool === 'surface' && !readOnly) setAssign(role)
    else bring('surfaces')
  }

  const key = (e: KeyboardEvent) => {
    const typing = (e.target as HTMLElement).closest('input, select, textarea, [contenteditable]')
    if (typing || !(e.ctrlKey || e.metaKey) || e.altKey) return
    const k = e.key.toLowerCase()
    if (k !== 'z' && k !== 'y') return
    e.preventDefault()
    e.stopPropagation()
    if (k === 'y' || e.shiftKey) live.redo()
    else live.undo()
  }

  const actions = (
    <div className="flex flex-col gap-1">
      {side === 'folio' ? <RowAction icon="mode.forge" label={w.fields.openInForge} onClick={() => goToForge(projectId, live.id)} /> : <RowAction icon="mode.folio" label={w.fields.editPages} disabled={away} onClick={() => editInFolio()} />}
      <RowAction icon="product.mockup" label={w.fields.typeBuild} onClick={() => show('build', 'materials')} />
    </div>
  )
  const body: Record<PanelId, () => ReactNode> = {
    product: () => <ProductPanel port={port} title={state.title} actions={actions} />,
    surfaces: () => <SurfacesPanel port={port} chosen={chosen} onAssign={(role) => (setChosen(role), setAssign(role))} />,
    build: () => <BuildPanel port={port} />,
    source: () => <SourcePanel port={port} onEdit={() => editInFolio()} onUpdate={() => void update()} onManage={() => bring('surfaces')} />,
    materials: () => <MaterialsPanel port={port} onAssign={setAssign} onEditMask={() => editInFolio(doc.surfaces.mask)} />,
    views: () => (
      <ViewsPanel
        port={port}
        view={view}
        onView={setShown}
        onSave={() => {
          saveViews([view])
          toast.success(w.notices.viewSaved)
        }}
        onReset={() => setCamera(view, DEFAULT_VIEWS[view])}
      />
    ),
    export: () => <ExportPanel busy={busy} readOnly={readOnly} onSheet={(c) => void exportViews(c, true)} onViews={(c) => void exportViews(c, false)} onSnapshot={readOnly ? undefined : () => void snapshot()} />,
    changes: () => <ChangesPanel port={port} onUpdate={() => void update()} onEdit={() => editInFolio(health.changed[0]?.link)} />,
    transform: () => <TransformPanel port={port} />,
    studio: () => <StudioPanel port={port} />,
  }
  /** Those whose every control changes the product: held as a whole where nothing may be changed. */
  const changesOnly = new Set<PanelId>(['build', 'transform', 'studio'])

  const stage = (id: ViewId, className: string) => (
    <StageView
      key={id}
      doc={seen}
      view={id}
      camera={cameras[id]}
      onCamera={(c) => setCamera(id, c)}
      tool={(readOnly && !['pan', 'zoom', 'leaf'].includes(tool)) || (tool === 'leaf' && type.form !== 'book') ? 'select' : tool}
      answers={answers}
      onLeave={readOnly ? undefined : (openAt, opening) => void live.leave(openAt, opening).catch(detached('product pages'))}
      bar={shown !== 'multi'}
      onPick={pick}
      onPose={readOnly ? undefined : live.preview.bind(live)}
      onSettle={() => live.settle()}
      className={className}
    />
  )

  return (
    <section aria-label={w.title} onKeyDown={key} className="@container flex min-h-0 min-w-0 flex-1 flex-col bg-bg">
      <div className="flex h-10 flex-none items-center gap-1 border-b border-bord bg-panel px-2">
        <ProductMenu projectId={projectId} id={live.id} title={state.title} side={side} publicationId={doc.source?.documentId ?? null} />
        {side === 'folio' ? <BarButton icon="mode.forge" label={w.bar.mockup} onClick={() => goToForge(projectId, live.id)} /> : <BarButton icon="mode.folio" label={w.bar.source} disabled={!doc.source || away} onClick={() => doc.source && goToFolioProduct(projectId, doc.source.documentId)} />}
        <span className="mx-1 h-5 w-px flex-none bg-bord" aria-hidden />
        <IconButton icon="product.undo" label={w.bar.undo} disabled={readOnly || !state.canUndo} onClick={() => live.undo()} />
        <IconButton icon="product.redo" label={w.bar.redo} disabled={readOnly || !state.canRedo} onClick={() => live.redo()} />
        <span className="flex-1" />
        {onNew && !readOnly && <BarButton icon="product.mockup" label={w.bar.newProduct} onClick={() => onNew(doc.source?.documentId ?? null)} />}
        <BarButton icon="product.export" label={w.bar.exportViews} on={open.includes('export')} onClick={() => bring('export')} />
      </div>
      <div className="flex h-10 flex-none items-center gap-1 border-b border-bord bg-panel px-2">
        <BarButton icon="product.surface" label={side === 'folio' ? w.bar.pagesSurfaces : w.bar.model} on={open.includes('surfaces')} onClick={() => bring('surfaces')} quiet />
        <BarButton icon="product.mockup" label={w.bar.build} on={open.includes('build')} onClick={() => bring('build')} quiet />
        <BarButton icon="product.finish" label={w.bar.materials} on={open.includes('materials')} onClick={() => bring('materials')} quiet />
        <BarButton icon="product.refresh" label={w.bar.refresh} disabled={readOnly || away || state.taking} onClick={() => void update()} quiet />
        <span className="flex-1" />
        {side === 'folio' && <BarButton icon="product.surface" label={w.bar.flat} on={shown === 'flat'} onClick={() => setShown('flat')} />}
        {VIEW_IDS.map((id) => (
          <BarButton key={id} icon={`product.view.${id}`} label={w.views[id]} on={shown === id} onClick={() => setShown(id)} />
        ))}
        <BarButton icon="product.multi" label={w.bar.multi} on={shown === 'multi'} onClick={() => setShown('multi')} />
      </div>
      <AgentStrip live={live} work={state.work} readOnly={readOnly} />
      {(health.state === 'changed' && !doc.live && state.asked) || away ? (
        <div role="status" className={`flex h-9 flex-none items-center gap-2 border-b px-3 text-[12px] text-ink ${away ? 'border-danger/50 bg-danger/10' : 'border-[#f0a23a]/50 bg-[#f0a23a]/15'}`}>
          <CreativeIcon id={health.state === 'forbidden' ? 'product.lock' : health.state === 'missing' ? 'product.link' : 'product.refresh'} size={14} className={away ? 'text-danger' : 'text-[#f0a23a]'} />
          <span className="min-w-0 flex-1 truncate">{health.state === 'changed' ? w.banner.changed(health.changed.length) : health.state === 'missing' ? w.banner.missing : w.banner.forbidden}</span>
          {!readOnly && (
            <button type="button" disabled={state.taking} onClick={() => (away ? setRelinking(true) : void update())} className={`${BAR} h-7 border-bord bg-panel`}>
              {away ? w.banner.relink : w.banner.update}
            </button>
          )}
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <div role="toolbar" aria-orientation="vertical" aria-label={w.toolHint[tool]} className="flex w-11 flex-none flex-col items-center gap-1.5 border-r border-bord bg-panel py-2">
          {TOOLS.filter((id) => id !== 'leaf' || type.form === 'book').map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={tool === id}
              aria-label={w.tools[id]}
              title={`${w.tools[id]}. ${w.toolHint[id]}`}
              disabled={readOnly && (id === 'rotate' || id === 'move' || id === 'surface' || id === 'mask')}
              onClick={() => {
                setTool(id)
                if (id === 'rotate' || id === 'move') bring('transform')
                if (id === 'surface') bring('surfaces')
                if (id === 'mask') bring('materials')
                // the pages are chosen in space too: a tool for it shows it
                if (shown === 'flat' && id !== 'select' && id !== 'surface') setShown('perspective')
              }}
              className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-md border hover:bg-panel2 disabled:cursor-not-allowed disabled:opacity-40 ${tool === id ? 'border-accent bg-panel2 text-accent' : 'border-transparent text-muted'} ${FOCUS}`}
            >
              <CreativeIcon id={`product.${id === 'mask' ? 'finish' : id}`} size={16} />
            </button>
          ))}
        </div>
        <nav aria-label={side === 'folio' ? w.dock.pages : w.dock.scene} className="flex w-[212px] flex-none flex-col gap-1 overflow-y-auto border-r border-bord bg-panel p-2 @max-[960px]:hidden">
          <h2 className="px-1 pt-0.5 pb-1 text-[12px] font-medium text-ink">{side === 'folio' ? w.dock.pages : w.dock.scene}</h2>
          {side === 'folio'
            ? surfacesOf(type).flatMap((role) => {
                const { inside } = doc
                const link = role === 'inside' ? null : doc.surfaces[role]
                const what = role === 'inside' ? inside && w.pageRange(inside.pages[0].label, inside.pages[inside.pages.length - 1].label) : link && linkWords(w, link)
                if (!what) return []
                const low = what.charAt(0).toLowerCase() + what.slice(1)
                const label = type.form === 'book' ? (role === 'front' ? w.dock.cover(low) : role === 'inside' ? w.dock.inside(low) : w.dock.back(low)) : what
                return [<DockItem key={role} icon="product.surface" label={label} on={chosen === role} onClick={() => (setChosen(role), bring('surfaces'))} />]
              })
            : (
                [
                  ['product', 'product.mockup', w.dock.items.product, () => show('source', 'build')],
                  ['surfaces', 'product.surface', w.dock.items.surfaces, () => show('surfaces')],
                  ['structure', 'product.structure', w.dock.items.structure, () => show('build', 'transform')],
                  ['finishes', 'product.finish', w.dock.items.finishes, () => show('materials')],
                  ['camera', 'product.camera', w.dock.items.camera, () => show('views', 'export')],
                  ['light', 'product.light', w.dock.items.light, () => show('studio')],
                  ['ground', 'product.ground', w.dock.items.ground, () => show('studio', 'transform')],
                ] as const
              ).map(([id, icon, label, onClick]) => <DockItem key={id} icon={icon} label={label} on={item === id} onClick={() => (setItem(id), onClick())} />)}
          <div className="mx-1 my-2 h-px bg-bord" />
          <h3 className="px-1 text-[10px] font-semibold tracking-widest text-muted uppercase">{w.dock.link}</h3>
          <div className="flex items-center gap-2.5 px-1 py-1 text-muted">
            <CreativeIcon id="mode.folio" size={14} />
            <CreativeIcon id="product.link" size={14} className={health.state === 'linked' ? 'text-accent' : ''} />
            <CreativeIcon id="mode.forge" size={14} />
          </div>
          <p className="px-1 text-[11px] text-ink">{w.revision(doc.revision)}</p>
          <DockItem icon="product.surface" label={w.dock.surfaces} onClick={() => bring('surfaces')} />
          <DockItem icon="mode.folio" label={w.dock.editInFolio} disabled={away} onClick={() => editInFolio()} />
        </nav>
        <div className="relative flex min-w-0 flex-1 flex-col bg-panel2">
          {shown === 'flat' ? (
            <FlatView doc={seen} chosen={chosen} onChoose={(role) => pick(role)} onOpen={() => goToForge(projectId, live.id)} />
          ) : shown === 'multi' ? (
            <div className="grid min-h-0 flex-1 grid-cols-2 grid-rows-2 gap-2 p-2">
              {VIEW_IDS.map((id) => (
                <figure key={id} className="relative flex min-h-0 min-w-0 flex-col rounded-lg border border-bord bg-panel">
                  <figcaption className="flex-none px-3 pt-2 text-[11px] text-muted">{w.viewNames[id]}</figcaption>
                  {stage(id, 'flex-1')}
                </figure>
              ))}
            </div>
          ) : (
            stage(shown, 'flex-1')
          )}
          {shown !== 'flat' && shown !== 'multi' && doc.source && (
            <p className="pointer-events-none absolute top-3 left-3 flex max-w-[60%] items-center gap-2 rounded-md bg-panel/90 px-2.5 py-1.5 text-[11px] text-ink">
              <CreativeIcon id="mode.folio" size={13} className="flex-none text-muted" />
              <span className="truncate">{sourceTitle(doc, answers)}</span>
              <CreativeIcon id="product.link" size={12} className="flex-none text-muted" />
              <span className="flex-none text-muted">{w.revision(doc.revision)}</span>
            </p>
          )}
          {health.state === 'forbidden' && shown !== 'flat' && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-panel/70 text-center">
              <CreativeIcon id="product.lock" size={28} className="text-ink" />
              <p className="text-[13px] font-medium text-ink">{w.status.forbidden[0]}</p>
              <p className="text-[11px] text-muted">{w.status.forbidden[1]}</p>
            </div>
          )}
        </div>
        <aside className="flex w-[308px] flex-none flex-col gap-3 overflow-y-auto border-l border-bord bg-bg p-2.5">
          {open.map((id) => (
            <Panel key={id} id={id} onClose={() => setOpen((o) => o.filter((x) => x !== id))}>
              <Held on={readOnly && changesOnly.has(id)}>{body[id]()}</Held>
            </Panel>
          ))}
        </aside>
      </div>
      <footer className="flex h-7 flex-none items-center gap-2 border-t border-bord bg-panel px-3 text-[11px] text-muted">
        <span className="text-ink">{w.families[type.family]}</span>
        <span aria-hidden>·</span>
        <span className="text-ink">{w.size(String(doc.width), String(doc.height))}</span>
        <span className="min-w-0 flex-1 truncate pl-3 @max-[960px]:hidden">{w.toolHint[tool]}</span>
        <span role="status" className={state.save === 'failed' ? 'text-danger' : ''}>
          {w.save[state.save]}
        </span>
        <span className={health.state === 'linked' ? '' : health.state === 'changed' ? 'text-[#f0a23a]' : 'text-danger'}>{w.short[health.state]}</span>
        <span className="text-ink">{w.revision(doc.revision)}</span>
      </footer>
      {assign && (
        <AssignDialog
          doc={doc}
          role={assign}
          source={source}
          onChange={(change) => {
            port.edit(change)
            void live.ask()
          }}
          onClose={() => setAssign(null)}
        />
      )}
      {relinking && (
        <RelinkDialog
          projectId={projectId}
          not={doc.source?.documentId ?? null}
          onClose={() => setRelinking(false)}
          onChoose={(id) => {
            setRelinking(false)
            const from = [...health.forbidden, ...health.missing][0]?.link.documentId ?? doc.source?.documentId
            if (!from) return
            void askSource(projectId, id, FOLIO_PUBLICATION)
              .then(async (answer) => {
                if (answer.state !== 'here') return void toast.warning(w.notices.sourceGone)
                live.edit((d) => relink(d, from, answer.source))
                await live.ask()
                await live.update()
              })
              .catch(detached('product relink'))
          }}
        />
      )}
    </section>
  )
}

function IconButton({ icon, label, disabled, onClick }: { icon: string; label: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick} className={`flex h-8 w-8 flex-none cursor-pointer items-center justify-center rounded-md text-muted hover:bg-panel2 hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 ${FOCUS}`}>
      <CreativeIcon id={icon} size={15} />
    </button>
  )
}

function DockItem({ icon, label, on, disabled, onClick }: { icon: string; label: string; on?: boolean; disabled?: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={on} disabled={disabled} title={label} onClick={onClick} className={`flex h-8 flex-none cursor-pointer items-center gap-2.5 rounded-md border px-2 text-left text-[12px] text-ink hover:bg-panel2 disabled:cursor-not-allowed disabled:opacity-40 ${on ? 'border-accent bg-panel2' : 'border-transparent'} ${FOCUS}`}>
      <CreativeIcon id={icon} size={15} className={`flex-none ${on ? 'text-accent' : 'text-muted'}`} />
      <span className="truncate">{label}</span>
    </button>
  )
}

/** Which product is shown, and the others: of this publication in Folio, of the project in Forge. */
function ProductMenu({ projectId, id, title, side, publicationId }: { projectId: string; id: string; title: string; side: Side; publicationId: string | null }) {
  const w = useProductWords()
  const menu = useMenu()
  const drawings = useStore((s) => s.drawings)
  const all = Object.entries(drawings).filter(([, d]) => d.projectId === projectId && d.kind === 'product')
  const others = side === 'folio' ? all.filter(([other]) => other === id || productsOfPublication(publicationId).includes(other)) : all
  return (
    <>
      <button type="button" {...menuTriggerProps(menu)} title={w.bar.open} className={`${BAR} max-w-[280px] min-w-0 flex-shrink border-transparent`}>
        <CreativeIcon id="product.mockup" size={15} className="flex-none text-accent" />
        <span className="truncate font-semibold">{title}</span>
        <IcChevronDown size={11} className="flex-none text-muted" />
      </button>
      <ContextMenu menu={menu} label={w.bar.open} entries={others.map(([other, d]) => ({ id: other, label: d.title, checked: other === id, onSelect: () => (side === 'folio' ? chooseProduct(publicationId, other) : goToForge(projectId, other)) }))} />
    </>
  )
}

/* ------------------------------ which product a publication shows ------------------------------ */

const known = new Map<string, readonly string[]>()
const picked = new Map<string, string>()
const watchers = new Set<() => void>()
const productsOfPublication = (publicationId: string | null): readonly string[] => (publicationId ? (known.get(publicationId) ?? []) : [])

export function knowProducts(publicationId: string, ids: readonly string[]): void {
  known.set(publicationId, ids)
}
export const pickedProduct = (publicationId: string): string | undefined => picked.get(publicationId)
export function chooseProduct(publicationId: string | null, id: string): void {
  if (!publicationId) return
  picked.set(publicationId, id)
  for (const fn of [...watchers]) fn()
}
export function onChosen(fn: () => void): () => void {
  watchers.add(fn)
  return () => void watchers.delete(fn)
}

