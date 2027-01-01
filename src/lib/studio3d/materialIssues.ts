import { createStore } from 'zustand/vanilla'

/**
 * What the viewport could not compile of each material (28.16.12): the node
 * editor marks the node. Kept apart from the scene: it is about this
 * computer's shaders, not about the document.
 */

export interface CompileIssue {
  node: string
  code: 'image' | 'failed'
  detail?: string
}

export const materialIssues = createStore<{ byMaterial: Record<string, CompileIssue[]> }>(() => ({ byMaterial: {} }))

export function setMaterialIssues(materialId: string, issues: readonly CompileIssue[]): void {
  const { byMaterial } = materialIssues.getState()
  const before = byMaterial[materialId] ?? []
  if (JSON.stringify(before) === JSON.stringify(issues)) return
  const next = { ...byMaterial }
  if (issues.length) next[materialId] = [...issues]
  else delete next[materialId]
  materialIssues.setState({ byMaterial: next })
}
