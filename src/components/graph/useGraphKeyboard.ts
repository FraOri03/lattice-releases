import { useCallback, useMemo, useState } from 'react'
import type { LatticeGraphEdge, LatticeGraphNode } from '@/lib/graph/graphTypes'
import { useGraphFormCopy } from '@/lib/i18n/graphFormMessages'
import { useNodeCaption } from './nodeCaption'

/** The keys every drawing of the graph answers, map and 3D forms alike. */
export function useGraphKeyboard({
  nodes,
  edges,
  onOpen,
  onSelect,
  onKeyboardFocus,
  reveal,
  zoomBy,
  fit,
}: {
  nodes: LatticeGraphNode[]
  edges: LatticeGraphEdge[]
  onOpen: (node: LatticeGraphNode, opts: { split: boolean }) => void
  onSelect: (id: string | null) => void
  onKeyboardFocus: (node: LatticeGraphNode | null) => void
  /** Bring a node the keyboard reached into view. */
  reveal: (id: string) => void
  zoomBy: (factor: number) => void
  fit: () => void
}) {
  const [kbdFocusId, setKbdFocusId] = useState<string | null>(null)
  const [announce, setAnnounce] = useState('')
  const t = useGraphFormCopy()
  const captionOf = useNodeCaption()
  const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])

  // undirected adjacency for neighbourhood highlight + keyboard traversal
  const adjacency = useMemo(() => {
    const adj = new Map<string, Set<string>>()
    for (const n of nodes) adj.set(n.id, new Set())
    for (const e of edges) {
      adj.get(e.source)?.add(e.target)
      adj.get(e.target)?.add(e.source)
    }
    return adj
  }, [nodes, edges])

  // stable ordered list for Up/Down traversal
  const ordered = useMemo(() => [...nodes].sort((a, b) => a.label.localeCompare(b.label)), [nodes])

  const focusNode = useCallback(
    (id: string | null) => {
      setKbdFocusId(id)
      const node = id ? (nodeById.get(id) ?? null) : null
      onKeyboardFocus(node)
      if (!id) return
      reveal(id)
      if (node) setAnnounce(`${node.label}, ${captionOf(node)}, ${t.links(node.degree ?? 0)}`)
    },
    [nodeById, onKeyboardFocus, reveal, captionOf, t],
  )

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!ordered.length) return
    const currentIndex = kbdFocusId ? ordered.findIndex((n) => n.id === kbdFocusId) : -1
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const delta = e.key === 'ArrowDown' ? 1 : -1
      const next = ordered[(currentIndex + delta + ordered.length) % ordered.length]
      focusNode(next.id)
    } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      if (!kbdFocusId) {
        focusNode(ordered[0].id)
        return
      }
      const neighbors = [...(adjacency.get(kbdFocusId) ?? [])].sort()
      if (!neighbors.length) return
      const cur = neighbors.indexOf(kbdFocusId)
      const delta = e.key === 'ArrowRight' ? 1 : -1
      const idx = cur === -1 ? (e.key === 'ArrowRight' ? 0 : neighbors.length - 1) : cur + delta
      const nb = neighbors[(idx + neighbors.length) % neighbors.length]
      focusNode(nb)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const node = kbdFocusId ? nodeById.get(kbdFocusId) : null
      if (node) onOpen(node, { split: e.ctrlKey || e.metaKey })
    } else if (e.key === ' ') {
      e.preventDefault()
      if (kbdFocusId) onSelect(kbdFocusId)
    } else if (e.key === 'Escape') {
      onSelect(null)
      focusNode(null)
    } else if (e.key === '+' || e.key === '=') {
      zoomBy(1.2)
    } else if (e.key === '-') {
      zoomBy(1 / 1.2)
    } else if (e.key === 'f') {
      fit()
    }
  }

  const onFocus = () => {
    if (!kbdFocusId && ordered.length) focusNode(ordered[0].id)
  }

  return { kbdFocusId, setKbdFocusId, announce, adjacency, onKeyDown, onFocus }
}
