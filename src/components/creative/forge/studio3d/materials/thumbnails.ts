import { useEffect, useState } from 'react'
import { getAssetUrl } from '@/lib/assets/AssetRegistry'
import { graphStructure, imageAssetIds, type MaterialGraph } from '@/lib/studio3d/material'
import type { ThumbnailRequest, ThumbnailResponse } from './thumbnail.worker'

/**
 * Material thumbnails for the interface (28.16.14): asked for once a graph
 * has stopped changing and the browser is idle, drawn one at a time by the
 * worker, and kept by what the graph looks like — two materials alike share
 * one, and one changed back needs no new one. Where there is no worker or no
 * GPU for it there is no thumbnail, and the caller shows the colour.
 */

/** What a graph looks like, as a string: its structure and the values that reach its output. */
const keys = new WeakMap<MaterialGraph, string>()
export function thumbnailKey(graph: MaterialGraph, doubleSided = false): string {
  let key = keys.get(graph)
  if (key === undefined) {
    const { key: structure, order } = graphStructure(graph)
    key = `${structure}#${JSON.stringify(order.map((id) => graph.nodes[id]?.values))}`
    keys.set(graph, key)
  }
  return doubleSided ? `2|${key}` : key
}

const KEPT = 240
/** How long the worker, and its GPU device, outlive the last thumbnail. */
const REST = 60_000
const PATIENCE = 20_000
/** A graph is drawn once it has been still this long. */
const STILL = 350

const urls = new Map<string, Promise<string | null>>()
const ready = new Map<string, string>()
let worker: Worker | null = null
let failed = false
let serial = 0
let resting: ReturnType<typeof setTimeout> | undefined
const pending = new Map<number, (blob: Blob | null) => void>()
let queue: Promise<unknown> = Promise.resolve()

function stop(): void {
  worker?.terminate()
  worker = null
  for (const done of pending.values()) done(null)
  pending.clear()
}

function start(): Worker | null {
  if (worker || failed) return worker
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined' || typeof createImageBitmap === 'undefined') {
    failed = true
    return null
  }
  try {
    worker = new Worker(new URL('./thumbnail.worker.ts', import.meta.url), { type: 'module' })
    worker.onmessage = (event: MessageEvent<ThumbnailResponse>) => {
      const done = pending.get(event.data.id)
      pending.delete(event.data.id)
      done?.(event.data.blob)
    }
    worker.onerror = () => {
      failed = true
      stop()
    }
  } catch {
    failed = true
  }
  return worker
}

async function images(graph: MaterialGraph): Promise<Record<string, ImageBitmap>> {
  const out: Record<string, ImageBitmap> = {}
  for (const id of imageAssetIds(graph)) {
    try {
      const url = await getAssetUrl(id)
      if (url) out[id] = await createImageBitmap(await (await fetch(url)).blob(), { resizeWidth: 256, resizeHeight: 256, imageOrientation: 'flipY' })
    } catch {
      // drawn without it
    }
  }
  return out
}

const idle = () => new Promise<void>((resolve) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => resolve(), { timeout: 3000 }) : setTimeout(resolve, 50)))

async function drawOne(graph: MaterialGraph, doubleSided: boolean): Promise<string | null> {
  await idle()
  const bitmaps = await images(graph)
  const target = start()
  if (!target) return null
  clearTimeout(resting)
  const id = ++serial
  const blob = await new Promise<Blob | null>((resolve) => {
    const late = setTimeout(() => {
      pending.delete(id)
      resolve(null)
    }, PATIENCE)
    pending.set(id, (result) => {
      clearTimeout(late)
      resolve(result)
    })
    target.postMessage({ id, graph, doubleSided, images: bitmaps } satisfies ThumbnailRequest, Object.values(bitmaps))
  })
  clearTimeout(resting)
  resting = setTimeout(stop, REST)
  return blob ? URL.createObjectURL(blob) : null
}

export function thumbnail(graph: MaterialGraph, doubleSided = false): Promise<string | null> {
  const key = thumbnailKey(graph, doubleSided)
  let made = urls.get(key)
  if (!made) {
    made = (queue = queue.then(() => drawOne(graph, doubleSided))) as Promise<string | null>
    urls.set(key, made)
    void made.then((url) => {
      if (url) ready.set(key, url)
      else urls.delete(key)
      // the oldest gives way; whoever still shows it keeps its picture
      for (const [old, oldUrl] of ready) {
        if (ready.size <= KEPT) break
        ready.delete(old)
        urls.delete(old)
        URL.revokeObjectURL(oldUrl)
      }
    })
  }
  return made
}

/** A material's thumbnail; null until there is one. The one before stays while the next is drawn. */
export function useThumbnail(graph: MaterialGraph, doubleSided = false): string | null {
  const key = thumbnailKey(graph, doubleSided)
  const [url, setUrl] = useState<string | null>(() => ready.get(key) ?? null)
  useEffect(() => {
    const known = ready.get(key)
    if (known) {
      setUrl(known)
      return
    }
    let gone = false
    const timer = setTimeout(() => {
      void thumbnail(graph, doubleSided).then((made) => {
        if (!gone && made) setUrl(made)
      })
    }, STILL)
    return () => {
      gone = true
      clearTimeout(timer)
    }
    // the graph is followed through what it looks like
  }, [key])
  return url
}
