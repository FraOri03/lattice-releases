import { createContext, useContext } from 'react'
import type { MaterialGraph, NodeValue } from '@/lib/studio3d/material'
import type { MaterialWords } from '../materialWords'
import type { EditorWords } from './editorWords'

/**
 * What every part of the material editor shares (28.16.13): which material it
 * edits, its words, and the one way to change the graph — each change one step
 * of the studio's undo history, a drag one step for its whole length.
 */
export interface MaterialEditorApi {
  materialId: string
  readOnly: boolean
  locale: 'en' | 'it'
  words: MaterialWords
  editor: EditorWords
  /** The graph as it is now, read without subscribing (a card re-renders on its own node, not on every edit). */
  currentGraph(): MaterialGraph
  /** Change the graph in one undo step; false when nothing changed or the scene is read-only. */
  edit(recipe: (graph: MaterialGraph) => MaterialGraph): boolean
  setValue(nodeId: string, key: string, value: NodeValue): void
  /** A value moved by a drag: shown live, recorded once when the drag ends. */
  preview: {
    start(): void
    set(nodeId: string, key: string, value: NodeValue): void
    end(commit: boolean): void
  }
  /** Cards showing every port rather than the frames' rows. */
  expanded: ReadonlySet<string>
  toggleExpanded(nodeId: string): void
  openNodeMenu(nodeId: string, anchor: HTMLElement): void
  rename(nodeId: string): void
  select(nodeId: string): void
  /** The project's images, for an image texture's File. */
  images: readonly { id: string; name: string }[]
}

export const MaterialEditorContext = createContext<MaterialEditorApi | null>(null)

export function useMaterialEditor(): MaterialEditorApi {
  const api = useContext(MaterialEditorContext)
  if (!api) throw new Error('useMaterialEditor outside the material editor')
  return api
}
