import slides from '../../../comfy/html-slides/workflow.json'
import { objectInfo } from '@/lib/ai/comfy/objectInfo'
import { runWorkflow, WorkflowRunError } from '@/lib/ai/comfy/runWorkflow'
import { comfyHistoryStatus, comfyQueuePlace } from '@/lib/ai/comfy/transport'
import type { OptimizeProfile, OptimizeStage } from './optimize.js'

/**
 * The Comfy engine for lighter HTML slides (43.16): the user's own ComfyUI,
 * at the address set in their profile (local or remote), running the
 * "HTML Slides / Lightweight" workflow Lattice ships in `comfy/html-slides/`.
 *
 * Like every ComfyUI address in Lattice, it is fetched by this browser only,
 * never by a server (see `localSettings.ts`). Node names stay in `comfy/`:
 * this file reads them from the workflow file, so the required-node check and
 * the graph cannot drift apart.
 */

interface SlidesNode {
  class_type: string
  inputs: Record<string, unknown>
}

const workflow = slides as unknown as {
  name: string
  version: number
  inputs: Record<'package' | 'profile' | 'instructions', [string, string]>
  stages: Record<string, OptimizeStage>
  output: { node: string; key: string }
  graph: Record<string, SlidesNode>
}

export const SLIDES_WORKFLOW = { name: workflow.name, version: workflow.version }

/** The node classes the workflow needs, as the workflow file names them. */
export function requiredNodes(): string[] {
  return [...new Set(Object.values(workflow.graph).map((n) => n.class_type))]
}

export type WorkflowCheck = { state: 'absent' } | { state: 'missing'; missing: string[] } | { state: 'ready' }

/** Whether ComfyUI answers at `endpoint` and has every node the workflow needs. */
export async function checkWorkflow(endpoint: string): Promise<WorkflowCheck> {
  const catalogue = await objectInfo(endpoint, true).catch(() => null)
  if (!catalogue) return { state: 'absent' }
  const missing = requiredNodes().filter((n) => !catalogue.has(n))
  return missing.length ? { state: 'missing', missing } : { state: 'ready' }
}

/** The workflow's graph with this run's inputs. */
export function slidesPrompt(packageName: string, profile: OptimizeProfile, instructions: string): Record<string, SlidesNode> {
  const graph = structuredClone(workflow.graph)
  const set = ([node, input]: [string, string], value: unknown) => {
    graph[node].inputs[input] = value
  }
  set(workflow.inputs.package, packageName)
  set(workflow.inputs.profile, profile)
  set(workflow.inputs.instructions, instructions.slice(0, 2000))
  return graph
}

export function stageOfNode(node: string | null): OptimizeStage | null {
  return node ? workflow.stages[node] ?? null : null
}

/** Put the package in ComfyUI's input folder; the first node reads it from there and deletes it. */
export async function uploadPackage(endpoint: string, blob: Blob): Promise<string> {
  const form = new FormData()
  form.append('image', new File([blob], `lattice-slides-${crypto.randomUUID().slice(0, 12)}.zip`, { type: 'application/zip' }))
  form.append('type', 'input')
  form.append('overwrite', 'true')
  const res = await fetch(`${endpoint}/upload/image`, { method: 'POST', body: form })
  if (!res.ok) throw new WorkflowRunError(`ComfyUI refused the package (${res.status}).`)
  const answer = (await res.json()) as { name?: unknown; subfolder?: unknown }
  if (typeof answer.name !== 'string' || answer.subfolder) throw new WorkflowRunError('ComfyUI stored the package somewhere the workflow cannot read.')
  return answer.name
}

/** The workflow's answer ZIP for a finished prompt, or null when it wrote none. */
export async function fetchOutput(endpoint: string, promptId: string): Promise<Blob | null> {
  const res = await fetch(`${endpoint}/history/${encodeURIComponent(promptId)}`, { cache: 'no-store' })
  if (!res.ok) return null
  const history = (await res.json()) as Record<string, { outputs?: Record<string, Record<string, unknown>> }>
  const files = history[promptId]?.outputs?.[workflow.output.node]?.[workflow.output.key]
  const file = Array.isArray(files) ? (files[0] as { filename?: string; subfolder?: string; type?: string }) : null
  if (!file?.filename) return null
  const query = new URLSearchParams({ filename: file.filename, subfolder: file.subfolder ?? '', type: file.type ?? 'output' })
  const out = await fetch(`${endpoint}/view?${query.toString()}`, { cache: 'no-store' })
  return out.ok ? out.blob() : null
}

export interface ComfyRun {
  onQueued?: (promptId: string) => void
  onStage?: (stage: OptimizeStage, progress: number | null) => void
  signal?: AbortSignal
}

/** Upload, queue and follow the workflow to its answer. A dropped connection rejects with the prompt id kept by `onQueued`. */
export async function runSlides(endpoint: string, pkg: Blob, profile: OptimizeProfile, instructions: string, run: ComfyRun = {}): Promise<Blob> {
  const name = await uploadPackage(endpoint, pkg)
  let current: OptimizeStage = 'analyse'
  const result = await runWorkflow(endpoint, slidesPrompt(name, profile, instructions), {
    signal: run.signal,
    onQueued: run.onQueued,
    onProgress: (p) => {
      const stage = stageOfNode(p.node)
      if (stage) current = stage
      if (p.state === 'queued' || p.state === 'running') run.onStage?.(current, p.progress)
    },
  })
  const answer = await fetchOutput(endpoint, result.promptId)
  if (!answer) throw new WorkflowRunError('The workflow finished without writing its package.')
  return answer
}

export type JobStatus = 'done' | 'failed' | 'running' | 'pending' | 'unknown'

/** After a dropped connection: what ComfyUI says about the prompt now. */
export async function jobStatus(endpoint: string, promptId: string): Promise<{ status: JobStatus; message?: string }> {
  const history = await comfyHistoryStatus(endpoint, promptId)
  if (history) return history.failed ? { status: 'failed', message: history.message } : { status: 'done' }
  const place = await comfyQueuePlace(endpoint, promptId)
  return { status: place === 'none' ? 'unknown' : place }
}
