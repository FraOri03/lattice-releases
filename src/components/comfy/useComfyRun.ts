import { useCallback, useEffect, useRef } from 'react'
import { localEndpoint } from '@/lib/ai/localSettings'
import { runWorkflow, WorkflowRunError } from '@/lib/ai/comfy/runWorkflow'
import { useComfyStore } from '@/store/comfyStore'

/**
 * Running the graph that is on screen.
 *
 * The hook exists so the button, the progress bar, the node highlight and the
 * results panel are all reading one run rather than four — and so that
 * "stop" is a real interrupt on the machine rather than a UI state change
 * that leaves a GPU sampling an image nobody wants.
 *
 * ## Why the abort controller outlives the render
 *
 * A run is not a render. It survives re-renders, selection changes and
 * inspector edits, so the controller lives in a ref and the only thing state
 * carries is what the surface draws. Unmounting the section — switching away
 * to the board mid-run — aborts it: the socket would close with the component
 * anyway, and leaving the engine working on a graph whose window is gone is
 * the one outcome nobody asked for.
 */
export function useComfyRun(): {
  start: () => void
  stop: () => void
  running: boolean
} {
  const running = useComfyStore((s) => s.running)
  const abort = useRef<AbortController | null>(null)

  useEffect(() => () => abort.current?.abort(), [])

  const stop = useCallback(() => {
    abort.current?.abort()
    abort.current = null
  }, [])

  const start = useCallback(() => {
    const store = useComfyStore.getState()
    const doc = store.doc
    if (!doc || store.running) return

    const controller = new AbortController()
    abort.current = controller
    store.setRunning(true)
    store.setResults([])
    store.setRun({ state: 'queued', progress: null, node: null, previewUrl: null })

    void runWorkflow(localEndpoint(), doc.prompt, {
      signal: controller.signal,
      onProgress: (progress) => {
        const current = useComfyStore.getState().run
        useComfyStore.getState().setRun({
          state: progress.state,
          // A preview frame carries no percentage and a progress frame no
          // image, so each keeps whatever the other last said rather than
          // blanking the bar every time a frame arrives.
          progress: progress.progress ?? current.progress,
          node: progress.node ?? current.node,
          previewUrl: progress.previewUrl ?? current.previewUrl,
        })
      },
    })
      .then((result) => {
        const store = useComfyStore.getState()
        store.setResults(result.images)
        store.setRun({
          state: 'done',
          progress: 1,
          node: null,
          previewUrl: null,
          error: null,
          errorNode: null,
        })
      })
      .catch((err: unknown) => {
        const stopped = controller.signal.aborted
        useComfyStore.getState().setRun({
          state: stopped ? 'cancelled' : 'failed',
          progress: null,
          node: null,
          previewUrl: null,
          error: stopped ? null : messageOf(err),
          errorNode: err instanceof WorkflowRunError ? err.nodeId : null,
        })
      })
      .finally(() => {
        useComfyStore.getState().setRunning(false)
        if (abort.current === controller) abort.current = null
      })
  }, [])

  return { start, stop, running }
}

function messageOf(err: unknown): string {
  if (err instanceof Error && err.message) return err.message
  return 'ComfyUI did not say what went wrong.'
}
