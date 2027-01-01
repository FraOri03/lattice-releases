/**
 * `harfbuzzjs`, as a chunk with a name of ours.
 *
 * `harfbuzz.ts` imports this dynamically, and a chunk is named after the file
 * it starts at. The package starts at `index.mjs`, and the bundle budget
 * reads every `index-*.js` as the first load.
 *
 * ## Why not `manualChunks`, which is what named it before
 *
 * Because that made it the first load in fact. Emscripten's loader holds an
 * `import("module")` for Node, Vite wraps every dynamic import in its preload
 * helper, and a manual chunk takes the static dependencies of what is put in
 * it: the helper went into the `harfbuzz` chunk. The entry needs that helper
 * for every lazy surface it has, so the entry imported the `harfbuzz` chunk
 * statically, and this module awaits its WASM at the top level. Every visit
 * fetched and instantiated 434 kB of shaper before the app's own entry could
 * finish evaluating, whether or not anybody set type.
 *
 * Left to Rollup, the helper stays in the entry, which is already loaded when
 * this chunk is asked for, and this chunk is fetched when `loadHarfBuzz` runs.
 */
export * from 'harfbuzzjs'
