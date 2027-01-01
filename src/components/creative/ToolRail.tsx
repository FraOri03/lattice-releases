import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { CreativeIcon } from '@/lib/creative/tools/icons'
import { creativeTools, type CreativeTool } from '@/lib/creative/tools/toolRegistry'
import { creativeShortcuts } from '@/lib/creative/tools/shortcuts'
import { cursorCss, cursorFor } from '@/lib/creative/tools/cursors'
import { divergenceFor } from '@/lib/creative/tools/divergence'
import { useI18n } from '@/lib/i18n'
import { creativeText } from '@/lib/creative/tools/terminology'

/**
 * The tool rail (25.2, 25.3; families 26.18).
 *
 * A vertical palette of the tools an environment implements, with per-tool
 * cursors, the shortcut in the name and in the tooltip, and — since 26.18 —
 * **families**, as every vector editor groups them: one button for the
 * rectangle, the ellipse, the polygon, the star and the line, showing the one
 * last used, with a small corner mark; a long press, a right click or → opens
 * the family as a menu, and Alt + click cycles through it. A tool picked by its
 * key becomes its family's face, as it does in Illustrator. The family each
 * button last showed is remembered, per environment.
 *
 * Everything it renders comes from the registry: the icon by id, the name and
 * the hint by i18n key, the shortcut from the shortcut map, the families from
 * the environment's declaration (`creativeTools.setFamilies`). Below the tools
 * an environment may put its own controls (`footer`) — Trace's fill and stroke.
 *
 * ## The active tool is not marked by colour
 *
 * `aria-pressed` plus a filled background plus a left edge marker. A tint on
 * an icon is invisible to a tenth of the people looking at it, and
 * `docs/accessibility.md` already records colour-only state as a debt this
 * suite must not add to.
 */

const FACES_KEY = 'lattice.creative.toolFaces'

function readFaces(): Record<string, string> {
  try {
    const raw = localStorage.getItem(FACES_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : {}
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {}
  } catch {
    return {}
  }
}

/** The tool each family's button shows, per environment: the one last used. */
const useFaces = create<{ faces: Record<string, string>; setFace: (key: string, id: string) => void }>((set, get) => ({
  faces: readFaces(),
  setFace: (key, id) => {
    if (get().faces[key] === id) return
    const faces = { ...get().faces, [key]: id }
    set({ faces })
    try {
      localStorage.setItem(FACES_KEY, JSON.stringify(faces))
    } catch {
      // a private window: the face is remembered for the session only
    }
  },
}))

/** Forget every family's face — what a test starts from. */
export function resetToolFaces(): void {
  useFaces.setState({ faces: readFaces() })
}

/** The delay before a tooltip says more than the name, as a vector editor's does. */
const TOOLTIP_MS = 550
/** A press this long opens a family. */
const LONG_PRESS_MS = 380

export function ToolRail({
  modeId,
  activeTool,
  onSelect,
  disabledIds,
  footer,
}: {
  modeId: string
  activeTool: string
  onSelect: (toolId: string) => void
  /** Tools the current work mode does not allow (25.9). */
  disabledIds?: ReadonlySet<string>
  /** What the environment puts below the tools (26.18): Trace's fill and stroke. */
  footer?: ReactNode
}) {
  const t = useI18n()
  const slots = creativeTools.railFor(modeId)
  const { faces, setFace } = useFaces()
  const [open, setOpen] = useState<{ key: string; x: number; y: number; focus: 'active' | 'none' } | null>(null)
  const [tip, setTip] = useState<{ id: string; x: number; y: number } | null>(null)
  const pressTimer = useRef<number | null>(null)
  const tipTimer = useRef<number | null>(null)
  const longPressed = useRef(false)
  const buttons = useRef(new Map<string, HTMLButtonElement>())

  const familyKey = (family: readonly CreativeTool[]) => `${modeId}:${family[0].id}`
  const faceOf = (family: readonly CreativeTool[]): CreativeTool => {
    const active = family.find((tool) => tool.id === activeTool)
    if (active) return active
    const remembered = faces[familyKey(family)]
    return family.find((tool) => tool.id === remembered) ?? family[0]
  }

  // a tool picked any way — its key, a menu, the rail — becomes its family's face
  useEffect(() => {
    for (const family of slots) if (family.length > 1 && family.some((tool) => tool.id === activeTool)) setFace(familyKey(family), activeTool)
  })

  useEffect(
    () => () => {
      if (pressTimer.current !== null) window.clearTimeout(pressTimer.current)
      if (tipTimer.current !== null) window.clearTimeout(tipTimer.current)
    },
    [],
  )

  const shortcutOf = (tool: CreativeTool) =>
    // a shared tool carries its reserved key; an environment's own tool has
    // its key in the shortcut registry, under the environment's scope
    (tool.defaultShortcut ?? creativeShortcuts.listFor(modeId).find((b) => b.commandId === tool.id)?.combo)?.toUpperCase()

  const openFamily = (key: string, focus: 'active' | 'none') => {
    const button = buttons.current.get(key)
    if (!button) return
    const r = button.getBoundingClientRect()
    setTip(null)
    setOpen({ key, x: r.right + 4, y: r.top, focus })
  }
  const closeFamily = (refocus: boolean) => {
    const key = open?.key
    setOpen(null)
    if (refocus && key) buttons.current.get(key)?.focus()
  }

  const showTip = (id: string, button: HTMLButtonElement) => {
    if (tipTimer.current !== null) window.clearTimeout(tipTimer.current)
    tipTimer.current = window.setTimeout(() => {
      const r = button.getBoundingClientRect()
      setTip({ id, x: r.right + 8, y: r.top })
    }, TOOLTIP_MS)
  }
  const hideTip = () => {
    if (tipTimer.current !== null) window.clearTimeout(tipTimer.current)
    tipTimer.current = null
    setTip(null)
  }

  const pick = (family: readonly CreativeTool[], tool: CreativeTool) => {
    if (family.length > 1) setFace(familyKey(family), tool.id)
    onSelect(tool.id)
  }

  const openSlot = open ? slots.find((family) => familyKey(family) === open.key) : undefined
  const tipTool = tip ? slots.flat().find((tool) => tool.id === tip.id) : undefined

  return (
    <div data-tool-rail className="flex w-11 flex-none flex-col border-r border-bord bg-panel2">
    {/* the tools scroll when the window is short; what the environment puts below them stays in view */}
    <div className="flex min-h-0 flex-1 flex-col items-center gap-0.5 overflow-y-auto py-2" role="toolbar" aria-orientation="vertical" aria-label={t.creative.shell.toolRail}>
      {slots.map((family) => {
        const key = familyKey(family)
        const tool = faceOf(family)
        const grouped = family.length > 1
        const active = family.some((f) => f.id === activeTool)
        const disabled = disabledIds?.has(tool.id) ?? false
        const shortcut = shortcutOf(tool)
        const name = creativeText(t, tool.labelKey)
        return (
          <button
            key={key}
            ref={(el) => {
              if (el) buttons.current.set(key, el)
              else buttons.current.delete(key)
            }}
            type="button"
            aria-pressed={active}
            aria-label={shortcut ? `${name} (${shortcut})` : name}
            aria-haspopup={grouped ? 'menu' : undefined}
            aria-expanded={grouped ? open?.key === key : undefined}
            aria-description={grouped ? t.creative.shell.toolGroupHint : undefined}
            disabled={disabled}
            onPointerDown={(e) => {
              hideTip()
              longPressed.current = false
              if (!grouped || e.button !== 0) return
              if (pressTimer.current !== null) window.clearTimeout(pressTimer.current)
              // a long press opens the family; a plain click never does, so the face is one click away
              pressTimer.current = window.setTimeout(() => {
                longPressed.current = true
                openFamily(key, 'active')
              }, LONG_PRESS_MS)
            }}
            onPointerUp={() => {
              if (pressTimer.current !== null) window.clearTimeout(pressTimer.current)
              pressTimer.current = null
            }}
            onPointerEnter={(e) => showTip(tool.id, e.currentTarget)}
            onPointerLeave={() => {
              if (pressTimer.current !== null) window.clearTimeout(pressTimer.current)
              pressTimer.current = null
              hideTip()
            }}
            onContextMenu={(e) => {
              if (!grouped) return
              e.preventDefault()
              e.stopPropagation()
              openFamily(key, 'active')
            }}
            onKeyDown={(e) => {
              if (grouped && (e.key === 'ArrowRight' || (e.key === 'Enter' && e.altKey))) {
                e.preventDefault()
                openFamily(key, 'active')
              }
            }}
            onClick={(e) => {
              hideTip()
              if (longPressed.current) {
                longPressed.current = false
                return
              }
              if (grouped && e.altKey) {
                // Alt + click: the next tool of the family, as in Illustrator
                const next = family[(family.indexOf(tool) + 1) % family.length]
                pick(family, next)
                return
              }
              setOpen(null)
              pick(family, tool)
            }}
            style={
              active
                ? { cursor: cursorCss(cursorFor(tool.id) ?? { id: '', svg: '', hotspot: { x: 0, y: 0 }, fallback: 'default' }) }
                : undefined
            }
            className={`relative flex h-8 w-8 flex-none cursor-pointer items-center justify-center rounded-md focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-35 ${
              active ? 'bg-panel text-ink shadow-sm' : 'text-muted hover:text-ink'
            }`}
          >
            {/* a shape, not a tint: the marker is what says "active" without colour */}
            {active && <span aria-hidden className="absolute top-1.5 bottom-1.5 -left-1.5 w-0.5 rounded-full bg-accent" />}
            <CreativeIcon id={tool.iconId} size={15} />
            {/* the corner mark a grouped tool carries in every vector editor */}
            {grouped && <span aria-hidden className="absolute right-[3px] bottom-[3px] h-0 w-0 opacity-70" style={{ borderLeft: '4px solid transparent', borderBottom: '4px solid currentColor' }} />}
          </button>
        )
      })}

    </div>

      {footer ? <div className="flex w-full flex-none flex-col items-center gap-1 border-t border-bord py-2">{footer}</div> : null}

      {openSlot && open ? (
        <FamilyMenu
          family={openSlot}
          activeTool={activeTool}
          face={faceOf(openSlot).id}
          x={open.x}
          y={open.y}
          label={t.creative.shell.toolGroup(creativeText(t, faceOf(openSlot).labelKey))}
          nameOf={(tool) => creativeText(t, tool.labelKey)}
          shortcutOf={shortcutOf}
          disabledIds={disabledIds}
          onPick={(tool) => {
            closeFamily(true)
            pick(openSlot, tool)
          }}
          onClose={closeFamily}
        />
      ) : null}

      {tipTool && tip ? (
        <ToolTip
          x={tip.x}
          y={tip.y}
          name={creativeText(t, tipTool.labelKey)}
          shortcut={shortcutOf(tipTool)}
          hint={creativeText(t, tipTool.hintKey)}
          more={[divergenceFor(tipTool.id, modeId)?.behaviour, slots.some((f) => f.length > 1 && f.includes(tipTool)) ? t.creative.shell.toolGroupHint : undefined]}
        />
      ) : null}
    </div>
  )
}

/** A family's tools, as a menu beside the rail: icon, name, key; the active one checked. */
function FamilyMenu({
  family,
  activeTool,
  face,
  x,
  y,
  label,
  nameOf,
  shortcutOf,
  disabledIds,
  onPick,
  onClose,
}: {
  family: readonly CreativeTool[]
  activeTool: string
  /** The tool the family's button shows: in focus when the tool in use is of another family. */
  face: string
  x: number
  y: number
  label: string
  nameOf: (tool: CreativeTool) => string
  shortcutOf: (tool: CreativeTool) => string | undefined
  disabledIds?: ReadonlySet<string>
  onPick: (tool: CreativeTool) => void
  onClose: (refocus: boolean) => void
}) {
  const menu = useRef<HTMLDivElement | null>(null)
  const items = useRef<(HTMLButtonElement | null)[]>([])
  const [top, setTop] = useState(y)

  // kept inside the window, and the active tool focused, as a menu opens —
  // and only then. The rail renders again whenever the shell does, each time
  // with a new list of the same tools; focus stays where the arrows took it.
  const members = family.map((tool) => tool.id).join(' ')
  useLayoutEffect(() => {
    const el = menu.current
    if (!el) return
    const h = el.getBoundingClientRect().height
    setTop(Math.max(4, Math.min(y, window.innerHeight - h - 4)))
    // the tool in use, if it is one of these — else the one the button shows, as the menu came from it
    const inUse = family.findIndex((tool) => tool.id === activeTool)
    const i = inUse >= 0 ? inUse : Math.max(0, family.findIndex((tool) => tool.id === face))
    items.current[i]?.focus()
    // the family and the tool are this opening's: read once, by design
  }, [members, y])

  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (menu.current && !menu.current.contains(e.target as Node)) onClose(false)
    }
    window.addEventListener('pointerdown', away, true)
    return () => window.removeEventListener('pointerdown', away, true)
  }, [onClose])

  const move = (from: number, by: number) => {
    const n = family.length
    for (let k = 1; k <= n; k++) {
      const i = (from + by * k + n * 2) % n
      if (!disabledIds?.has(family[i].id)) {
        items.current[i]?.focus()
        return
      }
    }
  }

  return (
    <div
      ref={menu}
      role="menu"
      aria-label={label}
      aria-orientation="vertical"
      className="fixed z-[60] flex min-w-56 flex-col rounded-md border border-bord bg-panel p-1 shadow-xl"
      style={{ left: x, top }}
      onKeyDown={(e) => {
        const i = items.current.findIndex((el) => el === document.activeElement)
        if (e.key === 'ArrowDown') {
          e.preventDefault()
          move(i, 1)
        } else if (e.key === 'ArrowUp') {
          e.preventDefault()
          move(i, -1)
        } else if (e.key === 'Home') {
          e.preventDefault()
          move(-1, 1)
        } else if (e.key === 'End') {
          e.preventDefault()
          move(family.length, -1)
        } else if (e.key === 'Escape' || e.key === 'ArrowLeft') {
          e.preventDefault()
          onClose(true)
        } else if (e.key === 'Tab') {
          onClose(false)
        }
      }}
    >
      {family.map((tool, i) => {
        const shortcut = shortcutOf(tool)
        const checked = tool.id === activeTool
        return (
          <button
            key={tool.id}
            ref={(el) => {
              items.current[i] = el
            }}
            type="button"
            role="menuitemradio"
            aria-checked={checked}
            tabIndex={-1}
            disabled={disabledIds?.has(tool.id)}
            className={`flex h-7 cursor-pointer items-center gap-2 rounded px-2 text-left text-[12px] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
              checked ? 'bg-accent/10 text-ink' : 'text-ink hover:bg-panel2 focus:bg-panel2'
            }`}
            onClick={() => onPick(tool)}
          >
            {/* checked is a mark, not a tint */}
            <span aria-hidden className={`h-1.5 w-1.5 flex-none rounded-sm ${checked ? 'bg-ink' : 'bg-transparent'}`} />
            <CreativeIcon id={tool.iconId} size={15} />
            <span className="flex-1">{nameOf(tool)}</span>
            {shortcut ? <span className="text-[11px] text-muted tabular-nums">{shortcut}</span> : null}
          </button>
        )
      })}
    </div>
  )
}

/** The tooltip a vector editor gives a tool: its name, its key, what it does. */
function ToolTip({ x, y, name, shortcut, hint, more }: { x: number; y: number; name: string; shortcut?: string; hint: string; more: (string | undefined)[] }) {
  const id = useId()
  return (
    <div id={id} role="tooltip" className="pointer-events-none fixed z-[60] w-64 rounded-lg border border-bord bg-panel p-3 shadow-xl" style={{ left: x, top: y }}>
      <div className="flex items-center gap-2">
        <span className="text-[13px] font-semibold text-ink">{name}</span>
        {shortcut ? <span className="rounded border border-bord px-1.5 text-[11px] text-muted tabular-nums">{shortcut}</span> : null}
      </div>
      <p className="mt-1 text-[11px] leading-snug text-muted">{hint}</p>
      {more
        .filter((m): m is string => !!m)
        .map((m, i) => (
          <p key={i} className="mt-1 text-[11px] leading-snug text-muted">
            {m}
          </p>
        ))}
    </div>
  )
}
