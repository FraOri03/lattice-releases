import { useMemo, useState } from 'react'
import { useI18n } from '@/lib/i18n'
import { useComfyStore } from '@/store/comfyStore'
import {
  catalogueByCategory,
  nodeFromSpec,
  type ComfyCatalogue,
  type ComfyNodeSpec,
} from '@/lib/ai/comfy/objectInfo'
import { isLink, type ComfyPrompt } from '@/lib/ai/comfy/workflowDoc'
import { IcPlus, IcSearch, IcX } from '@/components/Icons'

/**
 * A new node of a class the graph already has (#793): its settings copied,
 * its links left open for wiring. What can be added with no engine to ask —
 * the graph itself is the only catalogue there is.
 */
export function copyOfClass(prompt: ComfyPrompt, classType: string): ComfyPrompt[string] | null {
  const source = Object.values(prompt).find((node) => node.class_type === classType)
  if (!source) return null
  const inputs: Record<string, unknown> = {}
  for (const [name, value] of Object.entries(source.inputs)) {
    inputs[name] = isLink(value) ? null : value
  }
  return { class_type: classType, inputs }
}

/**
 * Adding a node — from the classes *this* ComfyUI actually has.
 *
 * ## Why there is no built-in list
 *
 * The obvious shortcut is a curated palette of common nodes. It would be
 * wrong twice: it would offer nodes the user has not installed (a graph that
 * fails on run rather than on insert), and it would omit every custom node
 * they added last week — which for a lot of ComfyUI users is most of the ones
 * they want. So the palette is the engine's own answer to `/object_info`, and
 * it lists nothing when nothing has answered.
 *
 * That is also why this is the one part of the section that *does* need the
 * engine, and it says so rather than showing an empty search box.
 *
 * ## Ids
 *
 * ComfyUI keys nodes by a string that is numeric in practice, so a new node
 * takes the next free number rather than a UUID. Not cosmetic: the ids are
 * what a traceback names, and "the graph failed at node a3f9-…" is a worse
 * sentence than "at node 12" for somebody reading it against their own
 * ComfyUI, which numbers the same way.
 */
export function ComfyNodePalette({
  catalogue,
  endpoint,
}: {
  catalogue: ComfyCatalogue | null
  endpoint: string
}) {
  const t = useI18n()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const doc = useComfyStore((s) => s.doc)
  const addNode = useComfyStore((s) => s.addNode)
  const select = useComfyStore((s) => s.select)

  const groups = useMemo(
    () => (catalogue ? catalogueByCategory(catalogue) : []),
    [catalogue],
  )

  const matches = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const found: ComfyNodeSpec[] = []
    for (const group of groups) {
      for (const spec of group.nodes) {
        if (
          !needle ||
          spec.displayName.toLowerCase().includes(needle) ||
          spec.classType.toLowerCase().includes(needle) ||
          group.category.toLowerCase().includes(needle)
        ) {
          found.push(spec)
        }
        if (found.length >= 60) break
      }
      if (found.length >= 60) break
    }
    return found
  }, [groups, query])

  /*
   * Always clickable (#793). It used to be disabled with the reason in a
   * tooltip, which reads as a button that does nothing; now it opens, and
   * with no engine it says why and offers what can be added without one.
   */
  if (!open) {
    return (
      <button
        type="button"
        className="btn"
        title={catalogue ? t.comfy.addNode : t.comfy.addNodeNeedsEngine}
        onClick={() => setOpen(true)}
      >
        <IcPlus size={12} /> {t.comfy.addNode}
      </button>
    )
  }

  if (!catalogue) {
    const classes = doc
      ? [...new Set(Object.values(doc.prompt).map((node) => node.class_type))].sort()
      : []
    const addCopy = (classType: string) => {
      if (!doc) return
      const node = copyOfClass(doc.prompt, classType)
      if (!node) return
      const id = nextId(Object.keys(doc.prompt))
      const right = Math.max(0, ...Object.values(doc.positions).map((p) => p.x))
      addNode(id, node, { x: right + 340, y: 0 })
      select(id)
      setOpen(false)
    }
    return (
      <div
        role="dialog"
        aria-label={t.comfy.addNode}
        className="flex min-w-0 flex-1 items-start gap-2"
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false)
        }}
      >
        <div className="min-w-0 flex-1 rounded-lg border border-bord bg-panel p-2">
          <p className="text-[10.5px] leading-relaxed text-muted">
            {t.comfy.addNodeOffline(endpoint)}
          </p>
          {classes.length === 0 ? (
            <p className="mt-1 text-[10.5px] text-muted">{t.comfy.addNodeOfflineEmpty}</p>
          ) : (
            <ul className="mt-1 max-h-48 overflow-y-auto">
              {classes.map((classType) => (
                <li key={classType}>
                  <button
                    type="button"
                    className="w-full cursor-pointer rounded px-2 py-1 text-left font-mono text-[11px] hover:bg-panel2"
                    onClick={() => addCopy(classType)}
                  >
                    {classType}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <button
          type="button"
          autoFocus
          className="icon-btn flex-none"
          aria-label={t.comfy.addNodeClose}
          onClick={() => setOpen(false)}
        >
          <IcX size={12} />
        </button>
      </div>
    )
  }

  const add = (spec: ComfyNodeSpec) => {
    if (!doc) return
    const id = nextId(Object.keys(doc.prompt))
    // Dropped clear of the graph rather than on top of it: a new node landing
    // under an existing one reads as nothing having happened.
    const right = Math.max(0, ...Object.values(doc.positions).map((p) => p.x))
    addNode(id, nodeFromSpec(spec), { x: right + 340, y: 0 })
    select(id)
    setOpen(false)
    setQuery('')
  }

  return (
    <div className="flex min-w-0 flex-1 items-start gap-2">
      <div className="relative min-w-0 flex-1">
        <span className="pointer-events-none absolute top-1.5 left-2 text-muted">
          <IcSearch size={11} />
        </span>
        <input
          autoFocus
          className="field pl-7"
          placeholder={t.comfy.addNodeSearch}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') setOpen(false)
            if (e.key === 'Enter' && matches[0]) add(matches[0])
          }}
        />
        {matches.length > 0 && (
          <ul className="absolute z-10 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-bord bg-panel shadow-lg">
            {matches.map((spec) => (
              <li key={spec.classType}>
                <button
                  type="button"
                  className="flex w-full cursor-pointer items-baseline gap-2 px-2.5 py-1.5 text-left hover:bg-panel2"
                  onClick={() => add(spec)}
                >
                  <span className="min-w-0 flex-1 truncate text-[11.5px]">
                    {spec.displayName}
                  </span>
                  <span className="flex-none font-mono text-[9.5px] text-muted">
                    {spec.category}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <button
        type="button"
        className="icon-btn flex-none"
        aria-label={t.comfy.addNodeClose}
        onClick={() => setOpen(false)}
      >
        <IcX size={12} />
      </button>
    </div>
  )
}

/**
 * The next free numeric id.
 *
 * Non-numeric ids in an imported graph are simply not candidates for the
 * maximum — they keep the names they came with, and the new node gets a
 * number that cannot collide with either.
 */
export function nextId(existing: readonly string[]): string {
  let highest = 0
  for (const id of existing) {
    const n = Number(id)
    if (Number.isInteger(n) && n > highest) highest = n
  }
  return String(highest + 1)
}
