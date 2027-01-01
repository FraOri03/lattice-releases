import subsetWasmUrl from 'harfbuzzjs/dist/harfbuzz-subset.wasm?url'

/**
 * HarfBuzz's subsetter, as the browser fetches it (26.12): an asset loaded
 * the first time an export embeds a font, never part of the first load. A
 * test hands its own loader to the exporter instead.
 */
let loader: () => Promise<ArrayBuffer> = async () => (await fetch(subsetWasmUrl)).arrayBuffer()

export function subsetWasm(): Promise<ArrayBuffer> {
  return loader()
}

/** Replace how the subsetter's bytes are found — a test reads the file. */
export function setSubsetWasmLoader(next: () => Promise<ArrayBuffer>): void {
  loader = next
}
